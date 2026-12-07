import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFormData } from "../helpers";

// ─── Hoisted mocks (must be declared before any imports) ─────────────────────

const { mockEnforceSignupRateLimits, mockHeaders } = vi.hoisted(() => ({
  mockEnforceSignupRateLimits: vi.fn().mockResolvedValue({ allowed: true }),
  mockHeaders: vi.fn().mockResolvedValue(new Headers({ "x-forwarded-for": "203.0.113.1" })),
}));

vi.mock("@/lib/signup-rate-limit", () => ({
  enforceSignupRateLimits: mockEnforceSignupRateLimits,
}));

vi.mock("next/headers", () => ({
  headers: mockHeaders,
}));

// ─── Other mocks ─────────────────────────────────────────────────────────────

const mockCreateClient = vi.fn();
const mockCreateAdminClient = vi.fn();
const mockRedirect = vi.fn().mockImplementation((url: string) => {
  throw new Error(`REDIRECT:${url}`);
});

vi.mock("@/lib/supabase/server", () => ({
  createClient: () => mockCreateClient(),
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => mockCreateAdminClient(),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => mockRedirect(url),
}));

import { createSchoolAndAdmin } from "@/app/signup/actions";

describe("createSchoolAndAdmin", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: rate limit allows
    mockEnforceSignupRateLimits.mockResolvedValue({ allowed: true });
  });

  it("creates the school through the admin client and redirects on success", async () => {
    const signInWithPassword = vi.fn().mockResolvedValue({ error: null });
    const schoolInsertSingle = vi.fn().mockResolvedValue({ data: { id: "school-123" }, error: null });
    const profileInsert = vi.fn().mockResolvedValue({ error: null });
    const updateUserById = vi.fn().mockResolvedValue({ error: null });

    mockCreateClient.mockReturnValue({
      auth: { signInWithPassword },
    });

    mockCreateAdminClient.mockReturnValue({
      auth: {
        admin: {
          createUser: vi.fn().mockResolvedValue({
            data: { user: { id: "user-123" } },
            error: null,
          }),
          updateUserById,
          deleteUser: vi.fn().mockResolvedValue({ error: null }),
        },
      },
      from: vi.fn((table: string) => {
        if (table === "schools") {
          return {
            insert: vi.fn().mockReturnValue({
              select: vi.fn().mockReturnValue({
                single: schoolInsertSingle,
              }),
            }),
            delete: vi.fn().mockReturnValue({
              eq: vi.fn().mockResolvedValue({ error: null }),
            }),
          };
        }

        if (table === "profiles") {
          return {
            insert: profileInsert,
          };
        }

        throw new Error(`Unexpected table: ${table}`);
      }),
    });

    const formData = buildFormData({
      school_name: "Copilot School",
      school_type: "Secondary School",
      board_affiliation: "CBSE",
      address: "12 Test Street",
      city: "Hyderabad",
      state: "Telangana",
      pincode: "500081",
      contact_email: "school@test.com",
      contact_phone: "9700675560",
      student_count: "120",
      plan: "starter",
      admin_name: "Copilot Admin",
      admin_email: "admin@test.com",
      admin_password: "ReviewTest2026!",
    });

    await expect(createSchoolAndAdmin({}, formData)).rejects.toThrow("REDIRECT:/dashboard");

    expect(schoolInsertSingle).toHaveBeenCalledTimes(1);
    const adminClient = mockCreateAdminClient.mock.results[0]?.value;
    expect(adminClient.auth.admin.createUser).toHaveBeenCalledWith({
      email: "admin@test.com",
      password: "ReviewTest2026!",
      email_confirm: true,
      role: "authenticated",
      app_metadata: { role: "school_admin" },
    });
    expect(signInWithPassword).toHaveBeenCalledWith({
      email: "admin@test.com",
      password: "ReviewTest2026!",
    });
    expect(updateUserById).toHaveBeenCalledWith("user-123", {
      role: "authenticated",
      app_metadata: { role: "school_admin", tenant_id: "school-123" },
    });
  });

  // ── Rate-limit integration tests ────────────────────────────────────────────

  const validFormData = () =>
    buildFormData({
      school_name: "Test School",
      school_type: "Secondary School",
      board_affiliation: "CBSE",
      address: "12 Test Street",
      city: "Hyderabad",
      state: "Telangana",
      pincode: "500081",
      contact_email: "school@test.com",
      contact_phone: "9700675560",
      student_count: "120",
      plan: "starter",
      admin_name: "Test Admin",
      admin_email: "admin@ratelimit.test",
      admin_password: "RateLimit2026!",
    });

  it("returns an IP rate-limit error when enforceSignupRateLimits returns allowed=false (reason=ip)", async () => {
    mockEnforceSignupRateLimits.mockResolvedValue({
      allowed: false,
      reason: "ip",
      retryAfterSeconds: 300,
    });

    const state = await createSchoolAndAdmin({}, validFormData());

    expect(state.error).toMatch(/too many signup attempts from your location/i);
    expect(state.error).toMatch(/5 minutes/i);
    // Should not have reached DB
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
  });

  it("returns an email rate-limit error when enforceSignupRateLimits returns allowed=false (reason=email)", async () => {
    mockEnforceSignupRateLimits.mockResolvedValue({
      allowed: false,
      reason: "email",
      retryAfterSeconds: 3600,
    });

    const state = await createSchoolAndAdmin({}, validFormData());

    expect(state.error).toMatch(/too many signup attempts for this email/i);
    expect(state.error).toMatch(/60 minutes/i);
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
  });

  it("passes IP and admin_email to enforceSignupRateLimits", async () => {
    // Allow the call through to avoid needing full DB mocks; just check the invocation
    mockEnforceSignupRateLimits.mockResolvedValue({
      allowed: false,
      reason: "ip",
      retryAfterSeconds: 60,
    });

    await createSchoolAndAdmin({}, validFormData());

    expect(mockEnforceSignupRateLimits).toHaveBeenCalledWith({
      ip: "203.0.113.1",
      email: "admin@ratelimit.test",
    });
  });

  it("does not call rate limiting when form data fails Zod validation", async () => {
    const badFormData = buildFormData({ school_name: "X" }); // too short, missing required fields

    const state = await createSchoolAndAdmin({}, badFormData);

    expect(state.fieldErrors).toBeDefined();
    expect(mockEnforceSignupRateLimits).not.toHaveBeenCalled();
  });
});
