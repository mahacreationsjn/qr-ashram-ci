/**
 * Integration tests — Signup rate-limit abuse simulation
 *
 * Exercises the full createSchoolAndAdmin server action with the REAL in-memory
 * rate-limiter wired in (no rate-limit mock).  Supabase clients are mocked so
 * no live DB is required.
 *
 * To run standalone:
 *   cd apps/web && npx vitest run tests/integration/signup-abuse.test.ts
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildFormData } from "../helpers";
import { _resetStoreForTesting, SIGNUP_IP_MAX, SIGNUP_EMAIL_MAX } from "@/lib/signup-rate-limit";

// ─── Shared header mock — controls the apparent client IP ────────────────────

const { mockHeaders } = vi.hoisted(() => ({
  mockHeaders: vi.fn().mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.50" })),
}));

vi.mock("next/headers", () => ({ headers: mockHeaders }));

// ─── Supabase mocks — DB fails after rate-limit check so we stop short ───────
//  The action enforces rate limits BEFORE touching the DB, so DB failures on
//  requests 1–(limit) do not invalidate the rate-limit assertions.

const mockCreateAdminClient = vi.fn();
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => mockCreateAdminClient() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: () => ({ auth: { signInWithPassword: vi.fn().mockResolvedValue({ error: null }) } }),
}));
vi.mock("next/navigation", () => ({
  redirect: vi.fn().mockImplementation((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

import { createSchoolAndAdmin } from "@/app/signup/actions";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makeFormData(overrides: Record<string, string> = {}) {
  return buildFormData({
    school_name: "Abuse Test School",
    school_type: "Secondary School",
    board_affiliation: "CBSE",
    address: "99 Attacker Lane",
    city: "TestCity",
    state: "TestState",
    pincode: "500001",
    contact_email: "school@abuse.test",
    contact_phone: "9000000000",
    student_count: "50",
    plan: "starter",
    admin_name: "Abuse Tester",
    admin_email: "admin@abuse.test",
    admin_password: "AbuseTest2026!",
    ...overrides,
  });
}

/**
 * Mock the admin client so createUser returns an error — this means requests
 * that pass the rate-limit check will return a DB error instead of redirecting,
 * which keeps the test loop clean (no need to catch redirect throws).
 */
function mockAdminClientDbFail() {
  mockCreateAdminClient.mockReturnValue({
    auth: {
      admin: {
        createUser: vi.fn().mockResolvedValue({
          data: null,
          error: { message: "abuse-test-sentinel-db-error" },
        }),
        deleteUser: vi.fn().mockResolvedValue({ error: null }),
        updateUserById: vi.fn().mockResolvedValue({ error: null }),
      },
    },
    from: vi.fn().mockReturnValue({
      insert: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({ data: { id: "school-test" }, error: null }),
        }),
      }),
      delete: vi.fn().mockReturnValue({ eq: vi.fn().mockResolvedValue({ error: null }) }),
    }),
  });
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("Signup rate-limit abuse simulation (integration)", () => {
  beforeEach(() => {
    _resetStoreForTesting();
    vi.clearAllMocks();
    mockAdminClientDbFail();
    // Default IP
    mockHeaders.mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.50" }));
  });

  afterEach(() => {
    _resetStoreForTesting();
  });

  it(`IP abuse: exactly ${SIGNUP_IP_MAX} requests pass before the limit trips`, async () => {
    const results: Awaited<ReturnType<typeof createSchoolAndAdmin>>[] = [];

    for (let i = 0; i < SIGNUP_IP_MAX + 3; i++) {
      const r = await createSchoolAndAdmin(
        {},
        makeFormData({ admin_email: `victim${i}@abuse.test` }),
      );
      results.push(r);
    }

    const rateLimitedByIp = results.filter(
      (r) => r.error?.includes("Too many signup attempts from your location"),
    );

    expect(rateLimitedByIp).toHaveLength(3);
    // First SIGNUP_IP_MAX results had DB errors (not rate limit errors)
    for (let i = 0; i < SIGNUP_IP_MAX; i++) {
      expect(results[i].error).not.toMatch(/too many signup attempts/i);
    }
  });

  it(`Email abuse: exactly ${SIGNUP_EMAIL_MAX} requests pass before the limit trips`, async () => {
    const sharedEmail = "victim@abuse.test";
    const results: Awaited<ReturnType<typeof createSchoolAndAdmin>>[] = [];

    for (let i = 0; i < SIGNUP_EMAIL_MAX + 2; i++) {
      // Different IPs to avoid the IP counter being the limiter
      mockHeaders.mockResolvedValue(
        new Headers({ "x-forwarded-for": `10.0.${i}.1` }),
      );
      const r = await createSchoolAndAdmin(
        {},
        makeFormData({ admin_email: sharedEmail }),
      );
      results.push(r);
    }

    const rateLimitedByEmail = results.filter(
      (r) => r.error?.includes("Too many signup attempts for this email"),
    );

    expect(rateLimitedByEmail).toHaveLength(2);
  });

  it("burst of 15 requests from the same IP: only first 10 pass the rate-limit gate", async () => {
    const BURST = 15;
    const results = await Promise.all(
      Array.from({ length: BURST }, (_, i) =>
        createSchoolAndAdmin({}, makeFormData({ admin_email: `burst${i}@evil.test` })),
      ),
    );

    const blocked = results.filter((r) =>
      r.error?.toLowerCase().includes("too many signup attempts"),
    );

    expect(blocked).toHaveLength(BURST - SIGNUP_IP_MAX);
  });

  it("invalid form data (Zod failure) never reaches the rate limiter", async () => {
    // Submit garbage data that fails Zod
    const bad = buildFormData({ school_name: "" });
    const r1 = await createSchoolAndAdmin({}, bad);
    expect(r1.fieldErrors).toBeDefined();

    // Verify the store is untouched — should still allow SIGNUP_IP_MAX clean requests
    let blocked = 0;
    for (let i = 0; i < SIGNUP_IP_MAX + 1; i++) {
      const r = await createSchoolAndAdmin(
        {},
        makeFormData({ admin_email: `clean${i}@test.com` }),
      );
      if (r.error?.toLowerCase().includes("too many")) blocked++;
    }
    // Only the last request (11th) should be blocked
    expect(blocked).toBe(1);
  });
});
