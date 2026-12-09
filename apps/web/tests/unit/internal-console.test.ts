// Unit tests for internal console server actions
// Verifies: auth enforcement, role enforcement, Zod validation
// Does NOT test live Supabase queries

import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildFormData } from "../helpers";
import type { AuthContext } from "@/lib/rbac";

// ─── Hoisted control variables ───────────────────────────────────────────────

const { mockFrom, mockInsert, mockSingle, authResult } = vi.hoisted(() => {
  const mockSingle = vi.fn();
  const mockInsert = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({ single: mockSingle }),
  });
  const mockFrom = vi.fn().mockReturnValue({
    select: vi.fn().mockReturnValue({
      data: [],
      error: null,
      count: 0,
      eq: vi.fn().mockReturnValue({ data: [], error: null, count: 0 }),
      neq: vi.fn().mockReturnThis(),
      single: mockSingle,
    }),
    insert: mockInsert,
  });

  // Mutable auth result — tests set this to control checkAccess outcome
  const authResult: { value: { ctx: AuthContext } | { error: string } } = {
    value: { error: "Not authenticated." },
  };

  return { mockFrom, mockInsert, mockSingle, authResult };
});

// ─── Top-level mocks ─────────────────────────────────────────────────────────

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ from: mockFrom }),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    from: mockFrom,
  }),
}));

vi.mock("@/lib/rbac", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/rbac")>();
  return {
    ...original,
    checkAccess: vi.fn().mockImplementation(() =>
      Promise.resolve(authResult.value)
    ),
  };
});

vi.mock("@/lib/audit", () => ({
  recordAudit: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/demo", () => ({
  isDemoMode: vi.fn().mockResolvedValue(false),
  DEMO_AUTH_CONTEXT: null,
}));

vi.mock("@/lib/error-monitoring", () => ({
  recordMonitoringError: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
}));

// ─── Helpers ─────────────────────────────────────────────────────────────────

const PLATFORM_CTX: AuthContext = {
  userId: "u-platform",
  profileId: "p-platform",
  tenantId: "platform",
  role: "platform_admin",
  fullName: "Platform Admin",
};

function asAdmin() {
  authResult.value = { ctx: PLATFORM_CTX };
}
function asUnauthorized() {
  authResult.value = { error: "You do not have permission to perform this action." };
}
function asUnauthenticated() {
  authResult.value = { error: "Not authenticated." };
}

// ─── Analytics action ────────────────────────────────────────────────────────

describe("getPlatformAnalytics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFrom.mockReturnValue({
      select: vi.fn().mockReturnValue({ data: [], error: null, count: 0 }),
      insert: mockInsert,
    });
  });

  it("returns error when not platform_admin", async () => {
    asUnauthorized();
    const { getPlatformAnalytics } = await import("@/app/internal/analytics/actions");
    const result = await getPlatformAnalytics();
    expect("error" in result).toBe(true);
  });

  it("returns data shape on success", async () => {
    asAdmin();
    const schoolData = [
      {
        id: "s1",
        name: "School A",
        created_at: new Date().toISOString(),
        subscription_status: "active",
      },
    ];
    // selectAll resolves to the school data; count queries resolve to counts
    let callCount = 0;
    mockFrom.mockImplementation((table: string) => ({
      select: vi.fn().mockReturnValue({
        data: table === "schools" ? schoolData : [],
        error: null,
        count: ++callCount <= 4 ? 5 : 0,
        eq: vi.fn().mockReturnValue({ data: [], error: null, count: 5 }),
        neq: vi.fn().mockReturnThis(),
      }),
      insert: mockInsert,
    }));

    const { getPlatformAnalytics } = await import("@/app/internal/analytics/actions");
    const result = await getPlatformAnalytics();
    expect("data" in result).toBe(true);
    if ("data" in result) {
      expect(typeof result.data.totalSchools).toBe("number");
      expect(Array.isArray(result.data.recentSignups)).toBe(true);
    }
  });
});

// ─── Onboarding action ───────────────────────────────────────────────────────

describe("onboardSchool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated callers", async () => {
    asUnauthenticated();
    const { onboardSchool } = await import("@/app/internal/onboarding/actions");
    const fd = buildFormData({
      school_name: "Test School",
      admin_email: "a@test.com",
      admin_full_name: "Admin",
      plan: "trial",
    });
    const result = await onboardSchool({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("rejects non-platform_admin callers", async () => {
    asUnauthorized();
    const { onboardSchool } = await import("@/app/internal/onboarding/actions");
    const fd = buildFormData({
      school_name: "Test School",
      admin_email: "a@test.com",
      admin_full_name: "Admin",
      plan: "trial",
    });
    const result = await onboardSchool({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("fails Zod validation on empty school_name", async () => {
    asAdmin();
    const { onboardSchool } = await import("@/app/internal/onboarding/actions");
    const fd = buildFormData({
      school_name: "",
      admin_email: "a@test.com",
      admin_full_name: "Admin",
      plan: "trial",
    });
    const result = await onboardSchool({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("fails Zod validation on invalid email", async () => {
    asAdmin();
    const { onboardSchool } = await import("@/app/internal/onboarding/actions");
    const fd = buildFormData({
      school_name: "Valid School",
      admin_email: "not-an-email",
      admin_full_name: "Admin",
      plan: "trial",
    });
    const result = await onboardSchool({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("succeeds with valid data", async () => {
    asAdmin();
    const schoolId = "00000000-0000-0000-0000-000000000001";
    mockSingle.mockResolvedValue({
      data: { id: schoolId, name: "Test School" },
      error: null,
    });
    mockFrom.mockReturnValue({ insert: mockInsert });

    const { onboardSchool } = await import("@/app/internal/onboarding/actions");
    const fd = buildFormData({
      school_name: "Test School",
      admin_email: "admin@test.com",
      admin_full_name: "Test Admin",
      plan: "trial",
    });
    const result = await onboardSchool({ status: "idle" }, fd);
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.schoolId).toBe(schoolId);
    }
  });
});

// ─── Support ticket action ────────────────────────────────────────────────────

describe("submitSupportTicket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects unauthenticated callers", async () => {
    asUnauthenticated();
    const { submitSupportTicket } = await import("@/app/internal/support/actions");
    const fd = buildFormData({
      subject: "Test subject here",
      category: "billing",
      priority: "medium",
      description: "This is a detailed description of the issue for testing.",
    });
    const result = await submitSupportTicket({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("fails Zod validation on short description", async () => {
    asAdmin();
    const { submitSupportTicket } = await import("@/app/internal/support/actions");
    const fd = buildFormData({
      subject: "Valid subject",
      category: "billing",
      priority: "medium",
      description: "Too short",
    });
    const result = await submitSupportTicket({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("fails Zod validation on invalid category", async () => {
    asAdmin();
    const { submitSupportTicket } = await import("@/app/internal/support/actions");
    const fd = buildFormData({
      subject: "Valid subject",
      category: "unknown_category",
      priority: "medium",
      description: "This is a sufficiently detailed description for the test case.",
    });
    const result = await submitSupportTicket({ status: "idle" }, fd);
    expect(result.status).toBe("error");
  });

  it("succeeds with valid data", async () => {
    asAdmin();
    const alertId = "00000000-0000-0000-0000-000000000002";
    mockSingle.mockResolvedValue({ data: { id: alertId }, error: null });
    mockFrom.mockReturnValue({ insert: mockInsert });

    const { submitSupportTicket } = await import("@/app/internal/support/actions");
    const fd = buildFormData({
      subject: "Billing discrepancy on school X",
      category: "billing",
      priority: "high",
      description:
        "School X has been charged twice for the same invoice. Transaction IDs: pay_001 and pay_002.",
    });
    const result = await submitSupportTicket({ status: "idle" }, fd);
    expect(result.status).toBe("success");
    if (result.status === "success") {
      expect(result.ticketRef).toMatch(/^SUP-/);
    }
  });
});

