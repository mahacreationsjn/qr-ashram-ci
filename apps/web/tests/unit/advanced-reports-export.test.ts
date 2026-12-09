// Unit tests for /api/reports/export  route (advanced report types)
//
// Coverage:
//   - summary / daily-collection / installments blocked when feature_disabled → 404
//   - unauthorized access → 403
//   - invalid report type → 400
//   - summary export → 200 CSV
//   - daily-collection export → 200 CSV
//   - installments export → 200 CSV  (with optional studentId filter)
//   - tenant isolation: queries always include tenant_id eq

import { beforeEach, describe, expect, it, vi } from "vitest";

// ─── Hoisted mocks ─────────────────────────────────────────────────────────

const mockCheckAccess = vi.hoisted(() => vi.fn());
const mockIsFeatureEnabled = vi.hoisted(() => vi.fn());
const mockSupabaseFrom = vi.hoisted(() => vi.fn());
// record_audit() succeeds by default; the export is fail-closed on the audit (M1-1c).
const mockRpc = vi.hoisted(() => vi.fn());
const mockCreateClient = vi.hoisted(() =>
  vi.fn().mockResolvedValue({ from: mockSupabaseFrom, rpc: mockRpc })
);

vi.mock("@/lib/rbac", () => ({ checkAccess: mockCheckAccess }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: mockIsFeatureEnabled }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));

import { GET } from "@/app/api/reports/export/route";

// ─── Helpers ───────────────────────────────────────────────────────────────

const TENANT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const STUDENT_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

const adminCtx = {
  ctx: {
    userId: "user-admin",
    profileId: "profile-admin",
    tenantId: TENANT_ID,
    role: "school_admin" as const,
    fullName: "Admin",
  },
};

function makeRequest(params: Record<string, string> = {}): Request {
  const url = new URL("http://localhost:3000/api/reports/export");
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  return new Request(url.toString());
}

/** Build a chain mock that resolves at `.single()` */
function singleChain(data: unknown, error: unknown = null) {
  const c: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ["select", "eq", "gte", "lte", "order", "single"]) {
    c[m] = vi.fn().mockReturnValue(c);
  }
  c["single"] = vi.fn().mockResolvedValue({ data, error });
  return c;
}

/** Build a chain mock that resolves at `.order()` (no .single) */
function orderChain(data: unknown, error: unknown = null) {
  const c: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const m of ["select", "eq", "gte", "lte", "order"]) {
    c[m] = vi.fn().mockReturnValue(c);
  }
  c["order"] = vi.fn().mockResolvedValue({ data, error });
  return c;
}

// ─── Tests ─────────────────────────────────────────────────────────────────

describe("GET /api/reports/export", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRpc.mockResolvedValue({ error: null });
    mockCreateClient.mockResolvedValue({ from: mockSupabaseFrom, rpc: mockRpc });
  });

  // ── Auth gate ─────────────────────────────────────────────────────────────

  it("returns 403 when not authenticated", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    const res = await GET(makeRequest({ type: "fees" }));
    expect(res.status).toBe(403);
  });

  it("returns 403 when role is insufficient", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Insufficient role." });
    const res = await GET(makeRequest({ type: "fees" }));
    expect(res.status).toBe(403);
  });

  // ── Type validation ───────────────────────────────────────────────────────

  it("returns 400 when type param is missing", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    const res = await GET(makeRequest());
    expect(res.status).toBe(400);
  });

  it("returns 400 when type param is unknown", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    const res = await GET(makeRequest({ type: "unknown_report" }));
    expect(res.status).toBe(400);
  });

  // ── Feature flag gate for advanced types ─────────────────────────────────

  it("returns 404 for summary when advanced_reports flag is disabled", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(false);
    const res = await GET(makeRequest({ type: "summary" }));
    expect(res.status).toBe(404);
  });

  it("returns 404 for daily-collection when advanced_reports flag is disabled", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(false);
    const res = await GET(makeRequest({ type: "daily-collection" }));
    expect(res.status).toBe(404);
  });

  it("returns 404 for installments when advanced_reports flag is disabled", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(false);
    const res = await GET(makeRequest({ type: "installments" }));
    expect(res.status).toBe(404);
  });

  it("does NOT check feature flag for standard report types", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    const c = orderChain([{ ledger_id: "l1", student_id: "s1", fee_type: "tuition", amount: 100, status: "paid", paid_amount: 100, due_date: "2026-01-01", academic_year: "2025-26" }]);
    mockSupabaseFrom.mockReturnValue(c);

    const res = await GET(makeRequest({ type: "fees" }));
    expect(res.status).toBe(200);
    expect(mockIsFeatureEnabled).not.toHaveBeenCalled();
  });

  // ── Summary export ────────────────────────────────────────────────────────

  it("returns CSV for summary export (whole-tenant)", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const summaryData = {
      tenant_id: TENANT_ID,
      total_fees: 10,
      total_base_amount: 5000,
      total_collected: 3000,
      total_outstanding: 2000,
      total_fixed_discounts: 100,
      total_percentage_discounts: 50,
    };
    mockSupabaseFrom.mockReturnValue(singleChain(summaryData));

    const res = await GET(makeRequest({ type: "summary" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toMatch(/reports-summary/);

    const text = await res.text();
    expect(text).toContain("tenant_id");
    expect(text).toContain(TENANT_ID);
  });

  it("returns default CSV row for summary when no data (PGRST116)", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    mockSupabaseFrom.mockReturnValue(singleChain(null, { code: "PGRST116" }));

    const res = await GET(makeRequest({ type: "summary" }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("0"); // zero-filled values
  });

  it("returns CSV for summary export per student (student_ledger_view)", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const ledgerData = {
      tenant_id: TENANT_ID,
      student_id: STUDENT_ID,
      full_name: "Alice",
      fee_count: 2,
      total_fee_amount: 2000,
      total_paid_amount: 1000,
      total_outstanding: 1000,
      installment_count: 4,
      transaction_count: 3,
      allocation_count: 3,
    };
    mockSupabaseFrom.mockReturnValue(singleChain(ledgerData));

    const res = await GET(makeRequest({ type: "summary", studentId: STUDENT_ID }));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).toContain("full_name");
    expect(text).toContain("Alice");
  });

  it("returns 500 for summary when Supabase throws unexpected error", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    mockSupabaseFrom.mockReturnValue(singleChain(null, { code: "500", message: "db error" }));

    const res = await GET(makeRequest({ type: "summary" }));
    expect(res.status).toBe(500);
  });

  // ── Daily collection export ───────────────────────────────────────────────

  it("returns CSV for daily-collection export", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const rows = [
      {
        collection_date: "2026-04-22",
        tenant_id: TENANT_ID,
        payment_method: "upi",
        transaction_count: 5,
        total_collected: 5000,
        total_refunded: 100,
        net_collected: 4900,
      },
    ];
    mockSupabaseFrom.mockReturnValue(orderChain(rows));

    const res = await GET(makeRequest({ type: "daily-collection" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    expect(res.headers.get("Content-Disposition")).toMatch(/daily-collection/);
    const text = await res.text();
    expect(text).toContain("collection_date");
    expect(text).toContain("upi");
    expect(text).toContain("4900");
  });

  it("tenant isolation: daily-collection query includes tenant_id", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const eqMock = vi.fn().mockReturnThis();
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: eqMock,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockSupabaseFrom.mockReturnValue(chain);

    await GET(makeRequest({ type: "daily-collection" }));
    expect(eqMock).toHaveBeenCalledWith("tenant_id", TENANT_ID);
  });

  it("returns 500 for daily-collection on Supabase error", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: null, error: { message: "fail" } }),
    };
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(makeRequest({ type: "daily-collection" }));
    expect(res.status).toBe(500);
  });

  // ── Installments export ───────────────────────────────────────────────────

  it("returns CSV for installments export", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const rows = [
      {
        installment_id: "i1",
        ledger_id: "l1",
        student_id: STUDENT_ID,
        sequence: 1,
        due_date: "2026-05-01",
        amount: 500,
        paid_amount: 0,
        outstanding_amount: 500,
        status: "pending",
        computed_status: "pending",
      },
    ];
    mockSupabaseFrom.mockReturnValue(orderChain(rows));

    const res = await GET(makeRequest({ type: "installments" }));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toContain("text/csv");
    const text = await res.text();
    expect(text).toContain("installment_id");
    expect(text).toContain("due_date");
  });

  it("applies student_id filter when studentId provided", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const eqMock = vi.fn().mockReturnThis();
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: eqMock,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      then: (resolve: (v: unknown) => void) => Promise.resolve({ data: [], error: null }).then(resolve),
    };
    mockSupabaseFrom.mockReturnValue(chain);

    await GET(makeRequest({ type: "installments", studentId: STUDENT_ID }));
    expect(eqMock).toHaveBeenCalledWith("student_id", STUDENT_ID);
  });

  it("tenant isolation: installments query includes tenant_id", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const eqMock = vi.fn().mockReturnThis();
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: eqMock,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockSupabaseFrom.mockReturnValue(chain);

    await GET(makeRequest({ type: "installments" }));
    expect(eqMock).toHaveBeenCalledWith("tenant_id", TENANT_ID);
  });

  it("returns 500 for installments on Supabase error", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: null, error: { message: "fail" } }),
    };
    mockSupabaseFrom.mockReturnValue(chain);

    const res = await GET(makeRequest({ type: "installments" }));
    expect(res.status).toBe(500);
  });

  // ── Feature flag checked with correct tenantId ────────────────────────────

  it("checks feature flag using the authenticated tenant's ID", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
    mockSupabaseFrom.mockReturnValue(orderChain([]));

    await GET(makeRequest({ type: "daily-collection" }));
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith(TENANT_ID, "advanced_reports");
  });
});
