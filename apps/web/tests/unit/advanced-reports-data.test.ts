// Unit + mock-integration tests for apps/web/src/lib/data/advanced-reports.ts
//
// Coverage:
//   1. Pure helpers  — parseAdvancedReportFilters, parseInstallmentsTableState,
//                      parseDailyCollectionsTableState, buildQueryString,
//                      buildAdvancedReportQuery, toggleSortDirection,
//                      formatCurrency, formatDateRange, getAccessFailureReason
//   2. RBAC guard    — getAdvancedReportsAccess (all 3 failure paths + success)
//   3. Data-layer    — getFinancialSummary, getInstallmentsPage,
//                      getDailyCollectionsPage, getStudentLedger,
//                      getStudentOptions  (mocked Supabase)
//   4. Aggregations  — getDailyCollectionTrend, getInstallmentStatusDistribution

import { beforeEach, describe, expect, it, vi } from "vitest";

// ─── Hoisted mocks (must be set up before any import of the module under test) ─

const mockCheckAccess = vi.hoisted(() => vi.fn());
const mockIsFeatureEnabled = vi.hoisted(() => vi.fn());
const mockCreateClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/rbac", () => ({ checkAccess: mockCheckAccess }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: mockIsFeatureEnabled }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));

import {
  parseAdvancedReportFilters,
  parseInstallmentsTableState,
  parseDailyCollectionsTableState,
  buildQueryString,
  buildAdvancedReportQuery,
  toggleSortDirection,
  formatCurrency,
  formatDateRange,
  getAccessFailureReason,
  getAdvancedReportsAccess,
  getFinancialSummary,
  getInstallmentsPage,
  getDailyCollectionsPage,
  getStudentLedger,
  getStudentOptions,
  getDailyCollectionTrend,
  getInstallmentStatusDistribution,
} from "@/lib/data/advanced-reports";

// ─── Shared fixtures ─────────────────────────────────────────────────────────

const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const STUDENT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const adminCtx = {
  ctx: {
    userId: "user-admin",
    profileId: "profile-admin",
    tenantId: TENANT_ID,
    role: "school_admin" as const,
    fullName: "Test Admin",
  },
};

/** Build a chainable Supabase mock that resolves `result` at `.single()` */
function buildSingleChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const methods = ["select", "eq", "gte", "lte", "is", "order", "range", "single"];
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  chain["single"] = vi.fn().mockResolvedValue(result);
  return chain;
}

/** Build a chainable Supabase mock that resolves `result` at `.range()` (paginated query) */
function buildRangeChain(result: { data: unknown; error: unknown; count?: number | null }) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const methods = ["select", "eq", "gte", "lte", "is", "order", "range"];
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  chain["range"] = vi.fn().mockResolvedValue(result);
  return chain;
}

/** Build a chainable Supabase mock that resolves `result` at the terminal `.order()` call */
function buildOrderChain(result: { data: unknown; error: unknown }) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const methods = ["select", "eq", "gte", "lte", "is", "order"];
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  chain["order"] = vi.fn().mockResolvedValue(result);
  return chain;
}

/** Build a Supabase mock used for count-only head queries */
function buildCountChain(result: { count: number | null; error: unknown }) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {};
  const methods = ["select", "eq", "gte", "lte", "range"];
  for (const m of methods) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  // head queries resolve from .eq() terminal call so we make all terminal
  // methods resolve the count result
  for (const m of ["eq", "gte", "lte"]) {
    chain[m] = vi.fn().mockReturnValue(chain);
  }
  // .select() with head:true should return count
  chain["select"] = vi.fn().mockResolvedValue(result);
  return chain;
}

// ─── 1. Pure helpers ─────────────────────────────────────────────────────────

describe("parseAdvancedReportFilters", () => {
  it("returns empty object when no input", () => {
    expect(parseAdvancedReportFilters({})).toEqual({
      startDate: undefined,
      endDate: undefined,
      studentId: undefined,
    });
  });

  it("parses valid ISO dates and UUID", () => {
    const result = parseAdvancedReportFilters({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      studentId: STUDENT_ID,
    });
    expect(result.startDate).toBe("2026-01-01");
    expect(result.endDate).toBe("2026-12-31");
    expect(result.studentId).toBe(STUDENT_ID);
  });

  it("throws on invalid date format", () => {
    expect(() => parseAdvancedReportFilters({ startDate: "not-a-date" })).toThrow();
  });

  it("throws on invalid UUID for studentId", () => {
    expect(() => parseAdvancedReportFilters({ studentId: "not-a-uuid" })).toThrow();
  });

  it("ignores array values (takes undefined)", () => {
    const result = parseAdvancedReportFilters({ startDate: ["2026-01-01", "2026-02-01"] });
    expect(result.startDate).toBeUndefined();
  });

  it("trims whitespace before parsing", () => {
    const result = parseAdvancedReportFilters({ startDate: "  2026-06-15  " });
    expect(result.startDate).toBe("2026-06-15");
  });
});

describe("parseInstallmentsTableState", () => {
  it("returns defaults when empty input", () => {
    const state = parseInstallmentsTableState({});
    expect(state.currentPage).toBe(1);
    expect(state.pageSize).toBe(20);
    expect(state.sort).toBe("due_date");
    expect(state.order).toBe("asc");
  });

  it("parses valid page, sort, and order", () => {
    const state = parseInstallmentsTableState({ page: "3", sort: "amount", order: "desc" });
    expect(state.currentPage).toBe(3);
    expect(state.sort).toBe("amount");
    expect(state.order).toBe("desc");
  });

  it("rejects unknown sort key and falls back to default", () => {
    const state = parseInstallmentsTableState({ sort: "nonexistent_column" });
    expect(state.sort).toBe("due_date");
  });

  it("rejects negative page and falls back to 1", () => {
    const state = parseInstallmentsTableState({ page: "-5" });
    expect(state.currentPage).toBe(1);
  });

  it("rejects page=0 and falls back to 1", () => {
    const state = parseInstallmentsTableState({ page: "0" });
    expect(state.currentPage).toBe(1);
  });

  it("accepts all valid sort keys", () => {
    const validKeys = ["due_date", "sequence", "amount", "paid_amount", "outstanding_amount", "computed_status"];
    for (const key of validKeys) {
      expect(parseInstallmentsTableState({ sort: key }).sort).toBe(key);
    }
  });
});

describe("parseDailyCollectionsTableState", () => {
  it("returns defaults when empty input", () => {
    const state = parseDailyCollectionsTableState({});
    expect(state.currentPage).toBe(1);
    expect(state.sort).toBe("collection_date");
    expect(state.order).toBe("desc"); // daily collections default to desc
  });

  it("parses valid inputs", () => {
    const state = parseDailyCollectionsTableState({ page: "2", sort: "net_collected", order: "asc" });
    expect(state.currentPage).toBe(2);
    expect(state.sort).toBe("net_collected");
    expect(state.order).toBe("asc");
  });

  it("rejects unknown sort key", () => {
    expect(parseDailyCollectionsTableState({ sort: "bad_key" }).sort).toBe("collection_date");
  });

  it("accepts all valid sort keys", () => {
    const validKeys = ["collection_date", "payment_method", "transaction_count", "total_collected", "total_refunded", "net_collected"];
    for (const key of validKeys) {
      expect(parseDailyCollectionsTableState({ sort: key }).sort).toBe(key);
    }
  });
});

describe("buildQueryString", () => {
  it("returns empty string when no values", () => {
    expect(buildQueryString({})).toBe("");
  });

  it("omits null, undefined, and empty string values", () => {
    expect(buildQueryString({ a: null, b: undefined, c: "" })).toBe("");
  });

  it("includes non-empty string and number values", () => {
    const qs = buildQueryString({ page: 2, sort: "amount" });
    expect(qs).toBe("?page=2&sort=amount");
  });

  it("builds correct query with mixed values", () => {
    const qs = buildQueryString({ startDate: "2026-01-01", endDate: undefined, page: 1 });
    expect(qs).toContain("startDate=2026-01-01");
    expect(qs).not.toContain("endDate");
    expect(qs).toContain("page=1");
  });
});

describe("buildAdvancedReportQuery", () => {
  it("returns empty string when no filters", () => {
    expect(buildAdvancedReportQuery({})).toBe("");
  });

  it("includes startDate and endDate", () => {
    const qs = buildAdvancedReportQuery({ startDate: "2026-01-01", endDate: "2026-12-31" });
    expect(qs).toContain("startDate=2026-01-01");
    expect(qs).toContain("endDate=2026-12-31");
  });

  it("includes studentId", () => {
    const qs = buildAdvancedReportQuery({ studentId: STUDENT_ID });
    expect(qs).toContain(`studentId=${STUDENT_ID}`);
  });
});

describe("toggleSortDirection", () => {
  it("returns asc when switching to a new column", () => {
    expect(toggleSortDirection("due_date", "asc", "amount")).toBe("asc");
    expect(toggleSortDirection("due_date", "desc", "amount")).toBe("asc");
  });

  it("toggles from asc to desc on same column", () => {
    expect(toggleSortDirection("amount", "asc", "amount")).toBe("desc");
  });

  it("toggles from desc to asc on same column", () => {
    expect(toggleSortDirection("amount", "desc", "amount")).toBe("asc");
  });
});

describe("formatCurrency", () => {
  it("formats zero as INR currency", () => {
    const result = formatCurrency(0);
    expect(result).toContain("0");
    expect(result).toMatch(/₹|INR/);
  });

  it("formats positive amount", () => {
    const result = formatCurrency(1234.5);
    expect(result).toContain("1,234");
  });
});

describe("formatDateRange", () => {
  it("returns 'All dates' when no args", () => {
    expect(formatDateRange()).toBe("All dates");
  });

  it("returns 'From X to Y' when both provided", () => {
    expect(formatDateRange("2026-01-01", "2026-12-31")).toBe("From 2026-01-01 to 2026-12-31");
  });

  it("returns 'From X' when only startDate", () => {
    expect(formatDateRange("2026-01-01", undefined)).toBe("From 2026-01-01");
  });

  it("returns 'Up to Y' when only endDate", () => {
    expect(formatDateRange(undefined, "2026-12-31")).toBe("Up to 2026-12-31");
  });
});

describe("getAccessFailureReason", () => {
  it("returns null for non-Error values", () => {
    expect(getAccessFailureReason("string error")).toBeNull();
    expect(getAccessFailureReason(null)).toBeNull();
    expect(getAccessFailureReason(42)).toBeNull();
  });

  it("returns null for Error without the prefix", () => {
    expect(getAccessFailureReason(new Error("some other error"))).toBeNull();
  });

  it("extracts 'unauthenticated' reason", () => {
    expect(getAccessFailureReason(new Error("advanced_reports_access:unauthenticated"))).toBe("unauthenticated");
  });

  it("extracts 'forbidden' reason", () => {
    expect(getAccessFailureReason(new Error("advanced_reports_access:forbidden"))).toBe("forbidden");
  });

  it("extracts 'feature_disabled' reason", () => {
    expect(getAccessFailureReason(new Error("advanced_reports_access:feature_disabled"))).toBe("feature_disabled");
  });
});

// ─── 2. RBAC guard ────────────────────────────────────────────────────────────

describe("getAdvancedReportsAccess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns ok:true for school_admin with feature enabled", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);

    const result = await getAdvancedReportsAccess();
    expect(result).toEqual({ ok: true, tenantId: TENANT_ID });
  });

  it("returns unauthenticated when checkAccess returns 'Not authenticated.'", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });

    const result = await getAdvancedReportsAccess();
    expect(result).toEqual({ ok: false, reason: "unauthenticated" });
    expect(mockIsFeatureEnabled).not.toHaveBeenCalled();
  });

  it("returns forbidden when checkAccess returns other error", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Insufficient role." });

    const result = await getAdvancedReportsAccess();
    expect(result).toEqual({ ok: false, reason: "forbidden" });
    expect(mockIsFeatureEnabled).not.toHaveBeenCalled();
  });

  it("returns feature_disabled when flag is off", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(false);

    const result = await getAdvancedReportsAccess();
    expect(result).toEqual({ ok: false, reason: "feature_disabled" });
  });

  it("checks the correct feature flag name", async () => {
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);

    await getAdvancedReportsAccess();
    expect(mockIsFeatureEnabled).toHaveBeenCalledWith(TENANT_ID, "advanced_reports");
  });

  it("returns ok:true for teacher role with feature enabled", async () => {
    mockCheckAccess.mockResolvedValue({
      ctx: { ...adminCtx.ctx, role: "teacher", profileId: "profile-teacher", userId: "user-teacher" },
    });
    mockIsFeatureEnabled.mockResolvedValue(true);

    const result = await getAdvancedReportsAccess();
    expect(result).toEqual({ ok: true, tenantId: TENANT_ID });
  });
});

// ─── 3. Data-layer functions (mocked Supabase) ────────────────────────────────

describe("getFinancialSummary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("throws when access is denied", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    await expect(getFinancialSummary({})).rejects.toThrow("advanced_reports_access:unauthenticated");
  });

  it("returns parsed summary from view", async () => {
    const mockSummary = {
      tenant_id: TENANT_ID,
      total_fees: 10,
      total_base_amount: 5000,
      total_collected: 3000,
      total_outstanding: 2000,
      total_fixed_discounts: 100,
      total_percentage_discounts: 50,
    };
    const chain = buildSingleChain({ data: mockSummary, error: null });
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getFinancialSummary({});
    expect(result.tenant_id).toBe(TENANT_ID);
    expect(result.total_collected).toBe(3000);
    expect(result.total_discounts).toBe(150); // 100 + 50, summed in data layer
  });

  it("returns zero-filled summary when PGRST116 (no rows)", async () => {
    const chain = buildSingleChain({ data: null, error: { code: "PGRST116" } });
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getFinancialSummary({});
    expect(result.total_fees).toBe(0);
    expect(result.total_collected).toBe(0);
    expect(result.tenant_id).toBe(TENANT_ID);
  });

  it("throws on unexpected Supabase error", async () => {
    const chain = buildSingleChain({ data: null, error: { code: "500", message: "db error" } });
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    await expect(getFinancialSummary({})).rejects.toMatchObject({ code: "500" });
  });
});

describe("getStudentLedger", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("throws when access is denied", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Insufficient role." });
    await expect(getStudentLedger(STUDENT_ID)).rejects.toThrow("advanced_reports_access:forbidden");
  });

  it("queries with correct tenant_id and student_id isolation", async () => {
    const mockLedger = {
      student_id: STUDENT_ID,
      tenant_id: TENANT_ID,
      full_name: "Jane Doe",
      first_name: "Jane",
      last_name: "Doe",
      fee_count: 2,
      total_fee_amount: 2000,
      total_paid_amount: 1000,
      total_outstanding: 1000,
      installment_count: 4,
      paid_installments_amount: 500,
      outstanding_installments_amount: 500,
      total_payments: 1000,
      total_refunds: 0,
      transaction_count: 3,
      allocation_count: 3,
      last_fee_update: null,
      last_transaction_date: null,
    };
    const eqMock = vi.fn().mockReturnThis();
    const singleMock = vi.fn().mockResolvedValue({ data: mockLedger, error: null });
    const chain = { select: vi.fn().mockReturnThis(), eq: eqMock, single: singleMock };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getStudentLedger(STUDENT_ID);
    expect(result.student_id).toBe(STUDENT_ID);
    expect(result.tenant_id).toBe(TENANT_ID);

    // Verify both tenant_id and student_id filters are applied
    expect(eqMock).toHaveBeenCalledWith("tenant_id", TENANT_ID);
    expect(eqMock).toHaveBeenCalledWith("student_id", STUDENT_ID);
  });

  it("throws when Supabase returns error", async () => {
    const chain = buildSingleChain({ data: null, error: { code: "PGRST116", message: "not found" } });
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    await expect(getStudentLedger(STUDENT_ID)).rejects.toBeTruthy();
  });
});

describe("getStudentOptions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("throws when access is denied", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    await expect(getStudentOptions()).rejects.toThrow("advanced_reports_access:");
  });

  it("returns mapped student options", async () => {
    const rows = [
      { id: "s1", full_name: "Alice Smith" },
      { id: "s2", full_name: "Bob Jones" },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getStudentOptions();
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ id: "s1", fullName: "Alice Smith" });
    expect(result[1]).toEqual({ id: "s2", fullName: "Bob Jones" });
  });

  it("filters by tenant_id, role=student, and not deleted", async () => {
    const eqMock = vi.fn().mockReturnThis();
    const isMock = vi.fn().mockReturnThis();
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: eqMock,
      is: isMock,
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    await getStudentOptions();
    expect(eqMock).toHaveBeenCalledWith("tenant_id", TENANT_ID);
    expect(eqMock).toHaveBeenCalledWith("role", "student");
    expect(isMock).toHaveBeenCalledWith("deleted_at", null);
  });

  it("returns empty array when no students", async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      is: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    expect(await getStudentOptions()).toEqual([]);
  });
});

describe("getInstallmentsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  const defaultState = parseInstallmentsTableState({});

  it("throws when access is denied", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Not authenticated." });
    await expect(getInstallmentsPage({}, defaultState)).rejects.toThrow();
  });

  it("returns paginated page with correct shape", async () => {
    const mockRow = {
      installment_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
      ledger_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
      tenant_id: TENANT_ID,
      student_id: STUDENT_ID,
      sequence: 1,
      due_date: "2026-05-01",
      amount: 500,
      paid_amount: 0,
      status: "pending",
      outstanding_amount: 500,
      computed_status: "pending",
    };
    const countChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      then: (resolve: (v: unknown) => void) => Promise.resolve({ count: 1, error: null }).then(resolve),
    };
    const dataChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [mockRow], error: null }),
    };
    let callCount = 0;
    const fromMock = vi.fn().mockImplementation(() => (callCount++ === 0 ? countChain : dataChain));
    mockCreateClient.mockResolvedValue({ from: fromMock });

    const page = await getInstallmentsPage({}, defaultState);
    expect(page.rows).toHaveLength(1);
    expect(page.totalCount).toBe(1);
    expect(page.totalPages).toBe(1);
    expect(page.currentPage).toBe(1);
    expect(page.pageSize).toBe(20);
    expect(page.sort).toBe("due_date");
    expect(page.order).toBe("asc");
  });

  it("applies tenant isolation to both count and data queries", async () => {
    const countEq = vi.fn().mockReturnThis();
    const dataEq = vi.fn().mockReturnThis();
    const countChain = {
      select: vi.fn().mockReturnThis(),
      eq: countEq,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockResolvedValue({ count: 0, error: null }),
    };
    const dataChain = {
      select: vi.fn().mockReturnThis(),
      eq: dataEq,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    let callCount = 0;
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockImplementation(() => (callCount++ === 0 ? countChain : dataChain)) });

    await getInstallmentsPage({}, defaultState);
    expect(countEq).toHaveBeenCalledWith("tenant_id", TENANT_ID);
    expect(dataEq).toHaveBeenCalledWith("tenant_id", TENANT_ID);
  });

  it("applies studentId filter when provided", async () => {
    const countEq = vi.fn().mockReturnThis();
    const dataEq = vi.fn().mockReturnThis();
    const countChain = {
      select: vi.fn().mockReturnThis(),
      eq: countEq,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockResolvedValue({ count: 0, error: null }),
    };
    const dataChain = {
      select: vi.fn().mockReturnThis(),
      eq: dataEq,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    let callCount = 0;
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockImplementation(() => (callCount++ === 0 ? countChain : dataChain)) });

    await getInstallmentsPage({ studentId: STUDENT_ID }, defaultState);
    expect(countEq).toHaveBeenCalledWith("student_id", STUDENT_ID);
    expect(dataEq).toHaveBeenCalledWith("student_id", STUDENT_ID);
  });

  it("calculates totalPages correctly from count", async () => {
    const countChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      then: (resolve: (v: unknown) => void) => Promise.resolve({ count: 45, error: null }).then(resolve),
    };
    const dataChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    let callCount = 0;
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockImplementation(() => (callCount++ === 0 ? countChain : dataChain)) });

    const page = await getInstallmentsPage({}, defaultState);
    expect(page.totalCount).toBe(45);
    expect(page.totalPages).toBe(3);
  });
});

describe("getDailyCollectionsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  const defaultState = parseDailyCollectionsTableState({});

  it("throws when access is denied", async () => {
    mockCheckAccess.mockResolvedValue({ error: "Insufficient role." });
    await expect(getDailyCollectionsPage({}, defaultState)).rejects.toThrow("advanced_reports_access:forbidden");
  });

  it("applies date filters to both count and data queries", async () => {
    const countGte = vi.fn().mockReturnThis();
    const countLte = vi.fn().mockReturnThis();
    const dataGte = vi.fn().mockReturnThis();
    const dataLte = vi.fn().mockReturnThis();
    const countChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: countGte,
      lte: countLte,
      range: vi.fn().mockResolvedValue({ count: 0, error: null }),
    };
    // Make lte resolve as count result since it's the last filter applied
    countLte.mockResolvedValue({ count: 0, error: null });
    const dataChain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: dataGte,
      lte: dataLte,
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    dataLte.mockReturnValue(dataChain);
    let callCount = 0;
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockImplementation(() => (callCount++ === 0 ? countChain : dataChain)) });

    await getDailyCollectionsPage({ startDate: "2026-01-01", endDate: "2026-12-31" }, defaultState);
    expect(countGte).toHaveBeenCalledWith("collection_date", "2026-01-01");
    expect(dataGte).toHaveBeenCalledWith("collection_date", "2026-01-01");
    expect(dataLte).toHaveBeenCalledWith("collection_date", "2026-12-31");
  });

  it("applies tenant isolation", async () => {
    const countEq = vi.fn().mockReturnThis();
    const dataEq = vi.fn().mockReturnThis();
    const countChain = {
      select: vi.fn().mockReturnThis(),
      eq: countEq,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockResolvedValue({ count: 0, error: null }),
    };
    const dataChain = {
      select: vi.fn().mockReturnThis(),
      eq: dataEq,
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockReturnThis(),
      range: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    let callCount = 0;
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockImplementation(() => (callCount++ === 0 ? countChain : dataChain)) });

    await getDailyCollectionsPage({}, defaultState);
    expect(countEq).toHaveBeenCalledWith("tenant_id", TENANT_ID);
    expect(dataEq).toHaveBeenCalledWith("tenant_id", TENANT_ID);
  });
});

// ─── 4. Aggregation functions ─────────────────────────────────────────────────

describe("getDailyCollectionTrend", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("returns empty points and empty chart arrays when no rows", async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getDailyCollectionTrend({});
    expect(result.points).toHaveLength(0);
    expect(result.chart.labels).toEqual([]);
    expect(result.chart.values).toEqual([]);
  });

  it("aggregates multiple payment methods per date into single point", async () => {
    const rows = [
      { collection_date: "2026-04-01", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 2, total_collected: 1000, total_refunded: 0, net_collected: 1000 },
      { collection_date: "2026-04-01", tenant_id: TENANT_ID, payment_method: "upi", transaction_count: 3, total_collected: 2000, total_refunded: 100, net_collected: 1900 },
      { collection_date: "2026-04-02", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 500, total_refunded: 0, net_collected: 500 },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getDailyCollectionTrend({});
    expect(result.points).toHaveLength(2);

    const apr1 = result.points.find((p) => p.collectionDate === "2026-04-01");
    expect(apr1?.totalNetCollected).toBe(2900); // 1000 + 1900
    expect(apr1?.transactionCount).toBe(5); // 2 + 3

    const apr2 = result.points.find((p) => p.collectionDate === "2026-04-02");
    expect(apr2?.totalNetCollected).toBe(500);

    // chart arrays are aligned with points
    expect(result.chart.labels).toEqual(["04-01", "04-02"]);
    expect(result.chart.values).toEqual([2900, 500]);
  });

  it("sets heightPercent to 100 for the maximum value", async () => {
    const rows = [
      { collection_date: "2026-04-01", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 1000, total_refunded: 0, net_collected: 1000 },
      { collection_date: "2026-04-02", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 500, total_refunded: 0, net_collected: 500 },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getDailyCollectionTrend({});
    const maxPoint = result.points.find((p) => p.collectionDate === "2026-04-01");
    expect(maxPoint?.heightPercent).toBe(100);
  });

  it("sets heightPercent to minimum 8 for non-zero values", async () => {
    const rows = [
      { collection_date: "2026-04-01", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 10000, total_refunded: 0, net_collected: 10000 },
      { collection_date: "2026-04-02", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 1, total_refunded: 0, net_collected: 1 },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getDailyCollectionTrend({});
    const minPoint = result.points.find((p) => p.collectionDate === "2026-04-02");
    expect(minPoint?.heightPercent).toBeGreaterThanOrEqual(8);
  });

  it("sorts output by date ascending and chart arrays match that order", async () => {
    const rows = [
      { collection_date: "2026-04-03", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 300, total_refunded: 0, net_collected: 300 },
      { collection_date: "2026-04-01", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 100, total_refunded: 0, net_collected: 100 },
      { collection_date: "2026-04-02", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 200, total_refunded: 0, net_collected: 200 },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getDailyCollectionTrend({});
    expect(result.points[0].collectionDate).toBe("2026-04-01");
    expect(result.points[1].collectionDate).toBe("2026-04-02");
    expect(result.points[2].collectionDate).toBe("2026-04-03");
    // chart.labels are MM-DD slices in the same order
    expect(result.chart.labels).toEqual(["04-01", "04-02", "04-03"]);
    expect(result.chart.values).toEqual([100, 200, 300]);
  });

  it("returns aligned chart arrays with finite values and valid labels", async () => {
    const rows = [
      { collection_date: "2026-04-01", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 2, total_collected: 1000, total_refunded: 0, net_collected: 1000 },
      { collection_date: "2026-04-02", tenant_id: TENANT_ID, payment_method: "upi", transaction_count: 1, total_collected: 700, total_refunded: 200, net_collected: 500 },
      { collection_date: "2026-04-03", tenant_id: TENANT_ID, payment_method: "cash", transaction_count: 1, total_collected: 400, total_refunded: 0, net_collected: 400 },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getDailyCollectionTrend({});

    expect(result.chart.labels).toHaveLength(result.chart.values.length);
    expect(result.chart.labels).toHaveLength(result.points.length);
    expect(result.chart.labels.every((label) => typeof label === "string" && label.length > 0)).toBe(true);
    expect(result.chart.values.every((value) => Number.isFinite(value))).toBe(true);
    expect(result.points.every((point) => Number.isFinite(point.totalNetCollected))).toBe(true);
    expect(result.points.every((point) => Number.isFinite(point.heightPercent))).toBe(true);
  });
});

describe("getInstallmentStatusDistribution", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  const baseInstallment = {
    installment_id: "11111111-1111-4111-8111-111111111111",
    ledger_id: "22222222-2222-4222-8222-222222222222",
    tenant_id: TENANT_ID,
    student_id: STUDENT_ID,
    sequence: 1,
    due_date: "2026-05-01",
    amount: 500,
    paid_amount: 0,
    status: "pending" as const,
    outstanding_amount: 500,
  };

  it("returns all 5 statuses with zero counts when no rows", async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getInstallmentStatusDistribution({});
    expect(result.items).toHaveLength(5);
    expect(result.totalCount).toBe(0);
    expect(result.items.every((d) => d.count === 0)).toBe(true);
    expect(result.items.every((d) => d.percent === 0)).toBe(true);
    // chart arrays are aligned with items and pre-computed in data layer
    expect(result.chart.labels).toEqual(["overdue", "due", "partial", "pending", "paid"]);
    expect(result.chart.values).toEqual([0, 0, 0, 0, 0]);
    expect(result.chart.percentages).toEqual([0, 0, 0, 0, 0]);
  });

  it("counts correct statuses", async () => {
    const rows = [
      { ...baseInstallment, installment_id: "11111111-1111-4111-8111-111111111111", computed_status: "overdue" as const },
      { ...baseInstallment, installment_id: "22222222-2222-4222-8222-222222222222", computed_status: "overdue" as const },
      { ...baseInstallment, installment_id: "33333333-3333-4333-8333-333333333333", computed_status: "paid" as const },
      { ...baseInstallment, installment_id: "44444444-4444-4444-8444-444444444444", computed_status: "pending" as const },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getInstallmentStatusDistribution({});
    expect(result.totalCount).toBe(4);
    const overdue = result.items.find((d) => d.status === "overdue");
    const paid = result.items.find((d) => d.status === "paid");
    const pending = result.items.find((d) => d.status === "pending");
    expect(overdue?.count).toBe(2);
    expect(paid?.count).toBe(1);
    expect(pending?.count).toBe(1);
    // chart arrays mirror the items exactly
    const overdueIdx = result.chart.labels.indexOf("overdue");
    const paidIdx = result.chart.labels.indexOf("paid");
    expect(result.chart.values[overdueIdx]).toBe(2);
    expect(result.chart.values[paidIdx]).toBe(1);
    expect(result.chart.percentages[overdueIdx]).toBe(50);
    expect(result.chart.percentages[paidIdx]).toBe(25);
  });

  it("percents sum to approximately 100 with rounding", async () => {
    const rows = [
      { ...baseInstallment, installment_id: "11111111-1111-4111-8111-111111111111", computed_status: "paid" as const },
      { ...baseInstallment, installment_id: "22222222-2222-4222-8222-222222222222", computed_status: "paid" as const },
      { ...baseInstallment, installment_id: "33333333-3333-4333-8333-333333333333", computed_status: "paid" as const },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getInstallmentStatusDistribution({});
    expect(result.totalCount).toBe(3);
    const totalPercent = result.items.reduce((sum, d) => sum + d.percent, 0);
    // Allow for rounding: 100% goes to "paid", rest are 0 → should be 100
    expect(totalPercent).toBe(100);
    // chart.percentages mirror items exactly
    const chartPercentTotal = result.chart.percentages.reduce((sum, p) => sum + p, 0);
    expect(chartPercentTotal).toBe(100);
  });

  it("returns statuses in priority order: overdue, due, partial, pending, paid", async () => {
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getInstallmentStatusDistribution({});
    const statusOrder = result.items.map((d) => d.status);
    expect(statusOrder).toEqual(["overdue", "due", "partial", "pending", "paid"]);
    // chart.labels matches item order
    expect(result.chart.labels).toEqual(["overdue", "due", "partial", "pending", "paid"]);
  });

  it("returns aligned chart arrays with finite counts/percents and valid status labels", async () => {
    const rows = [
      { ...baseInstallment, installment_id: "11111111-1111-4111-8111-111111111111", computed_status: "overdue" as const },
      { ...baseInstallment, installment_id: "22222222-2222-4222-8222-222222222222", computed_status: "paid" as const },
      { ...baseInstallment, installment_id: "33333333-3333-4333-8333-333333333333", computed_status: "paid" as const },
      { ...baseInstallment, installment_id: "44444444-4444-4444-8444-444444444444", computed_status: "pending" as const },
    ];
    const chain = {
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      gte: vi.fn().mockReturnThis(),
      lte: vi.fn().mockReturnThis(),
      order: vi.fn().mockResolvedValue({ data: rows, error: null }),
    };
    mockCreateClient.mockResolvedValue({ from: vi.fn().mockReturnValue(chain) });

    const result = await getInstallmentStatusDistribution({});

    expect(result.chart.labels).toHaveLength(result.chart.values.length);
    expect(result.chart.labels).toHaveLength(result.chart.percentages.length);
    expect(result.chart.labels).toHaveLength(result.items.length);
    expect(result.chart.labels.every((label) => typeof label === "string" && label.length > 0)).toBe(true);
    expect(result.chart.values.every((value) => Number.isFinite(value))).toBe(true);
    expect(result.chart.percentages.every((value) => Number.isFinite(value))).toBe(true);
    expect(result.items.every((item) => Number.isFinite(item.count))).toBe(true);
    expect(result.items.every((item) => Number.isFinite(item.percent))).toBe(true);
  });
});
