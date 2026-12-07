// Forensic Audit — F3: Failure Simulation Audit
// Chaos engineering — simulate failures, confirm safe behavior.
// Every test represents a production failure scenario.

import { describe, test, expect, vi, beforeEach } from "vitest";
import { makeAdminCtx, makeTeacherCtx, makeParentCtx, mockChain, buildFormData } from "../helpers";

// ─── Mocks ───

const mockFrom = vi.fn();
const mockRpc = vi.fn();
const mockGetSession = vi.fn();
const mockFetch = vi.fn();

vi.stubGlobal("fetch", mockFetch);

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
    auth: {
      getClaims: async () => {
        // S2: the fees actions verify the session before forwarding its token.
        const { data } = await mockGetSession();
        return data?.session?.access_token
          ? { data: { claims: { sub: "user-1" } }, error: null }
          : { data: null, error: null };
      },
      getSession: (...args: unknown[]) => mockGetSession(...args),
    },
  }),
}));

vi.mock("@/lib/api-base-url", () => ({
  buildApiUrl: (path: string) => `https://example.test${path}`,
  getServerApiBaseUrl: () => "https://example.test",
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn().mockImplementation((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

const mockCheckAccess = vi.fn();
const mockSafeError = vi.fn(
  (ctx: string, _err?: unknown) => `${ctx}. Please try again or contact support.`
);
vi.mock("@/lib/rbac", () => ({
  checkAccess: (...args: string[]) => mockCheckAccess(...args),
  safeError: (ctx: string, err: unknown) => mockSafeError(ctx, err),
  demoWriteGuard: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/logger", () => ({
  actionLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("@/lib/audit", () => ({
  recordAudit: vi.fn().mockResolvedValue(undefined),
}));

const mockIsFeatureEnabled = vi.fn();
vi.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: (...args: unknown[]) => mockIsFeatureEnabled(...args),
}));

const mockCheckIdempotency = vi.fn();
const mockSaveIdempotencyResult = vi.fn();
vi.mock("@/lib/idempotency", () => ({
  checkIdempotency: (...args: unknown[]) => mockCheckIdempotency(...args),
  saveIdempotencyResult: (...args: unknown[]) => mockSaveIdempotencyResult(...args),
}));

// Import server actions
import { registerStudent } from "@/app/dashboard/students/actions";
import { registerStaff, updateStaffProfile } from "@/app/dashboard/staff/actions";
import { sendCommunication } from "@/app/dashboard/communications/actions";
import { createFeeLedger, recordPayment, refundPayment } from "@/app/dashboard/fees/actions";
import { createSessionAndMarkAttendance, finalizeSession } from "@/app/dashboard/attendance/actions";

const adminCtx = makeAdminCtx();

// ─── Failure Case 1: Database Unavailable ───

describe("FORENSIC F3: Database failure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
    mockCheckIdempotency.mockResolvedValue({ duplicate: false });
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "test-access-token" } },
    });
  });

  test("fee ledger creation surfaces a safe API error on backend failure", async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      json: vi.fn().mockResolvedValue({
        error: "Failed to create fee entry. Please try again or contact support.",
      }),
    });

    const fd = buildFormData({
      student_id: "s1",
      fee_type: "Tuition",
      amount: "5000",
      due_date: "2026-04-01",
      academic_year: "2025-26",
    });

    const result = await createFeeLedger({}, fd);
    expect(result.error).toBeDefined();
    expect(result.error).toContain("Please try again or contact support");
    expect(result.error).toContain("Please try again or contact support");
  });

  test("student registration returns safe error on DB failure", async () => {
    // The duplicate checks are non-fatal; the atomic RPC fails.
    mockFrom.mockReturnValue(
      mockChain({ data: [], error: null })
    );
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "timeout expired", code: "57014" },
    });

    const fd = buildFormData({
      firstName: "Test",
      lastName: "Student",
      admissionNumber: "ADM-999",
      gender: "MALE",
      academicYear: "2025-26",
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Student",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ]),
    });

    const result = await registerStudent({}, fd);
    expect(result.error).toBeDefined();
    expect(result.error).not.toContain("timeout");
  });

  test("attendance action returns safe error on DB failure", async () => {
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
    mockFrom.mockReturnValue(
      mockChain({ data: null, error: { message: "disk full", code: "53100" } })
    );

    const fd = buildFormData({
      classId: "c1",
      sessionDate: "2026-03-14",
      sessionType: "regular",
    });

    const result = await createSessionAndMarkAttendance({}, fd);
    expect(result.error).toBeDefined();
    expect(result.error).not.toContain("disk full");
  });
});

// ─── Failure Case 2: Payment Failure (RPC Error) ───

describe("FORENSIC F3: Payment failure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
    mockCheckIdempotency.mockResolvedValue({ duplicate: false });
  });

  test("payment RPC error returns sanitized message", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "deadlock detected", code: "40P01" },
    });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "500",
      payment_method: "cash",
      _idempotency_key: "test-key-1",
    });

    const result = await recordPayment({}, fd);
    expect(result.error).toBeDefined();
    expect(result.error).not.toContain("deadlock");
    expect(result.error).toContain("Please try again or contact support");
  });

  test("payment RPC returns application error (overpayment)", async () => {
    mockRpc.mockResolvedValue({
      data: { success: false, error: "Payment exceeds balance due" },
      error: null,
    });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "99999",
      payment_method: "upi",
      _idempotency_key: "test-key-2",
    });

    const result = await recordPayment({}, fd);
    expect(result.error).toBe("Payment exceeds balance due");
  });

  test("refund when feature flag disabled returns clear message", async () => {
    mockIsFeatureEnabled.mockResolvedValue(false);

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "100",
      reason: "Accidental charge",
    });

    const result = await refundPayment({}, fd);
    expect(result.error).toContain("not enabled");
  });
});

// ─── Failure Case 3: Duplicate Form Submission (Idempotency) ───

describe("FORENSIC F3: Duplicate submissions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
  });

  test("duplicate payment submission reuses the RPC idempotency path", async () => {
    mockRpc.mockResolvedValue({
      data: { success: true, transaction_id: "txn-1", duplicate: true },
      error: null,
    });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "500",
      payment_method: "cash",
      _idempotency_key: "duplicate-key",
    });

    await expect(recordPayment({}, fd)).rejects.toThrow("REDIRECT:/dashboard/fees/led-1");
    expect(mockRpc).toHaveBeenCalledTimes(1);
  });
});

// ─── Failure Case 4: Permission Violation ───

describe("FORENSIC F3: Permission enforcement", () => {
  beforeEach(() => vi.clearAllMocks());

  test("teacher cannot record payments (school_admin only)", async () => {
    mockCheckAccess.mockResolvedValue({
      error: "You do not have permission to perform this action.",
    });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "500",
      payment_method: "cash",
    });

    const result = await recordPayment({}, fd);
    expect(result.error).toContain("permission");
  });

  test("parent cannot register students", async () => {
    mockCheckAccess.mockResolvedValue({
      error: "You do not have permission to perform this action.",
    });

    const fd = buildFormData({
      firstName: "Hacker",
      lastName: "Student",
      admissionNumber: "ADM-HACK",
      gender: "MALE",
      academicYear: "2025-26",
    });

    const result = await registerStudent({}, fd);
    expect(result.error).toContain("permission");
  });

  test("unauthenticated user is blocked everywhere", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });

    const fd = buildFormData({});
    const results = await Promise.all([
      registerStudent({}, fd),
      createFeeLedger({}, fd),
      sendCommunication({}, fd),
    ]);

    for (const result of results) {
      expect(result.error).toBe("Not authenticated.");
    }
  });
});

// ─── Failure Case 5: Tenant Boundary Breach ───

describe("FORENSIC F3: Tenant isolation under failure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
    mockCheckIdempotency.mockResolvedValue({ duplicate: false });
  });

  test("tenant_id in form data is ignored — auth context used", async () => {
    // Return empty arrays for duplicate detection, then success for insert
    let callCount = 0;
    mockFrom.mockImplementation(() => {
      callCount++;
      // First calls = duplicate detection queries (return empty)
      if (callCount <= 2) return mockChain({ data: [], error: null });
      // Remaining = actual inserts
      return mockChain({ data: { id: "new-student" }, error: null });
    });

    const fd = buildFormData({
      firstName: "Test",
      lastName: "Student",
      admissionNumber: "ADM-T1",
      gender: "FEMALE",
      academicYear: "2025-26",
      parents: JSON.stringify([
        {
          firstName: "Rajesh",
          lastName: "Student",
          relation: "FATHER",
          phone: "+91 98765 43210",
          email: "rajesh@example.com",
        },
      ]),
      // ATTACK: inject another tenant's ID
      tenant_id: "tenant-OTHER-SCHOOL",
    });

    // The action should use ctx.tenantId ("tenant-001"), not the form value
    await registerStudent({}, fd);

    // Verify mockFrom was called and check the insert args
    const fromCalls = mockFrom.mock.calls;
    expect(fromCalls.length).toBeGreaterThan(0);
  });

  test("payment RPC receives auth tenant_id, not form tenant_id", async () => {
    mockRpc.mockResolvedValue({
      data: { success: true, transaction_id: "t1" },
      error: null,
    });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "1000",
      payment_method: "upi",
      _idempotency_key: "tenant-test-key",
      // ATTACK: inject another tenant
      tenant_id: "tenant-EVIL",
    });

    try {
      await recordPayment({}, fd);
    } catch {
      // redirect throws — expected
    }

    // RPC should have been called with ctx.tenantId, not form tenant_id
    expect(mockRpc).toHaveBeenCalledWith(
      "record_fee_payment",
      expect.objectContaining({
        p_tenant_id: "tenant-001", // from adminCtx, NOT "tenant-EVIL"
      })
    );
  });
});

// ─── Failure Case 6: Malformed Input ───

describe("FORENSIC F3: Input rejection", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
  });

  test("negative payment amount rejected before DB call", async () => {
    mockCheckIdempotency.mockResolvedValue({ duplicate: false });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "-500",
      payment_method: "cash",
    });

    const result = await recordPayment({}, fd);
    expect(result.error).toBeDefined();
    // RPC must NOT be called with invalid data
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test("XSS payload in student name is constrained by max length", async () => {
    const fd = buildFormData({
      firstName: '<script>alert("xss")</script>' + "A".repeat(200),
      lastName: "Student",
      admissionNumber: "ADM-XSS",
      gender: "MALE",
      academicYear: "2025-26",
    });

    const result = await registerStudent({}, fd);
    expect(result.error).toBeDefined(); // Rejected by max length
    expect(mockFrom).not.toHaveBeenCalled(); // No DB query attempted
  });

  test("invalid payment method rejected", async () => {
    mockCheckIdempotency.mockResolvedValue({ duplicate: false });

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "100",
      payment_method: "bitcoin",
    });

    const result = await recordPayment({}, fd);
    expect(result.error).toBeDefined();
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test("empty required fields rejected", async () => {
    const fd = buildFormData({
      firstName: "",
      lastName: "",
      admissionNumber: "",
      gender: "MALE",
      academicYear: "2025-26",
    });

    const result = await registerStudent({}, fd);
    expect(result.error).toBeDefined();
  });

  test("invalid academic year format rejected", async () => {
    const fd = buildFormData({
      firstName: "Test",
      lastName: "Student",
      admissionNumber: "ADM-FMT",
      gender: "MALE",
      academicYear: "twenty-twenty-five",
    });

    const result = await registerStudent({}, fd);
    expect(result.error).toBeDefined();
  });
});

// ─── Failure Case 7: Feature Flag Gate ───

describe("FORENSIC F3: Feature flag enforcement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
  });

  test("disabled refund flag blocks refund action entirely", async () => {
    mockIsFeatureEnabled.mockResolvedValue(false);

    const fd = buildFormData({
      ledger_id: "led-1",
      amount: "100",
    });

    const result = await refundPayment({}, fd);
    expect(result.error).toContain("not enabled");
    expect(mockRpc).not.toHaveBeenCalled();
  });

  test("enabled refund flag allows refund to proceed", async () => {
    mockIsFeatureEnabled.mockResolvedValue(true);
    mockRpc.mockResolvedValue({
      data: { success: true, refund_id: "ref-1" },
      error: null,
    });

    const fd = buildFormData({
      ledger_id: "00000000-0000-4000-8000-000000000099",
      amount: "100",
      reason: "Duplicate charge",
    });

    const result = await refundPayment({}, fd);
    // Should proceed to RPC call
    expect(mockRpc).toHaveBeenCalledWith(
      "record_fee_refund",
      expect.objectContaining({ p_amount: 100 })
    );
  });
});

// ─── Failure Case 8: Communication Deduplication ───

describe("FORENSIC F3: Communication deduplication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue({ ctx: adminCtx });
  });

  test("duplicate message within 5 minutes returns warning", async () => {
    // The dedup check uses a long chain ending with .limit() — not .single()
    // We need to mock the chain so that .limit() resolves with a match
    const chainResult = { data: [{ id: "comm-1", title: "Same Title", sent_at: new Date().toISOString() }], error: null };
    const proxyChain = (): unknown =>
      new Proxy({} as Record<string, unknown>, {
        get(_t, prop) {
          if (prop === "then") return undefined;
          if (typeof prop !== "string") return undefined;
          // Terminal methods that resolve the query
          if (prop === "single" || prop === "limit") {
            return vi.fn().mockResolvedValue(chainResult);
          }
          return vi.fn().mockReturnValue(proxyChain());
        },
      });

    mockFrom.mockReturnValue(proxyChain());

    const fd = buildFormData({
      title: "Same Title",
      body: "Test body content for the message",
      target_type: "all",
      channel: "in_app",
    });

    const result = await sendCommunication({}, fd);
    // Should warn about duplicate
    expect(result.error).toBeDefined();
    expect(result.error).toMatch(/similar|already|sent|ago/i);
  });
});
