// Phase 2 UX validation tests for the advanced financial reports module.
//
// These tests verify that URL state flows correctly all the way to Supabase
// without any recomputation in the UI layer.  Coverage:
//
//   1. Sort forwarding  — sort key and order are passed verbatim to .order()
//   2. Pagination range — page number produces the correct .range(from, to)
//   3. totalPages       — computed once in the data layer (max(1, ceil))
//   4. Filter mapping   — date / studentId params map to the correct columns
//   5. URL round-trip   — buildQueryString preserves all params; toggleSortDirection
//                         resets direction correctly

import { beforeEach, describe, expect, it, vi } from "vitest";

// ─── Hoisted mocks ────────────────────────────────────────────────────────────

const mockCheckAccess = vi.hoisted(() => vi.fn());
const mockIsFeatureEnabled = vi.hoisted(() => vi.fn());
const mockCreateClient = vi.hoisted(() => vi.fn());

vi.mock("@/lib/rbac", () => ({ checkAccess: mockCheckAccess }));
vi.mock("@/lib/feature-flags", () => ({ isFeatureEnabled: mockIsFeatureEnabled }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));

import {
  getInstallmentsPage,
  getDailyCollectionsPage,
  parseInstallmentsTableState,
  parseDailyCollectionsTableState,
  buildQueryString,
  toggleSortDirection,
} from "@/lib/data/advanced-reports";

// ─── Fixtures ─────────────────────────────────────────────────────────────────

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

// ─── Chain builders ───────────────────────────────────────────────────────────

/** Data query chain that records .order() and .range() calls. */
function buildDataChain() {
  const orderMock = vi.fn().mockReturnThis();
  const rangeMock = vi.fn().mockResolvedValue({ data: [], error: null });
  const chain: Record<string, ReturnType<typeof vi.fn>> = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
    order: orderMock,
    range: rangeMock,
  };
  return { chain, orderMock, rangeMock };
}

/** Thenable count-query chain that resolves with a given count. */
function buildCountChain(count = 0) {
  const chain: Record<string, ReturnType<typeof vi.fn>> = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    gte: vi.fn().mockReturnThis(),
    lte: vi.fn().mockReturnThis(),
  };
  // Must be thenable so Promise.all([countQuery, ...]) can await it directly.
  (chain as unknown as { then: (resolve: (v: unknown) => void) => Promise<unknown> }).then =
    (resolve) => Promise.resolve({ count, error: null }).then(resolve);
  return chain;
}

/** Wire up createClient to serve countChain first, then dataChain. */
function wireMocks(
  countChain: ReturnType<typeof buildCountChain>,
  dataChain: ReturnType<typeof buildDataChain>["chain"],
) {
  let call = 0;
  mockCreateClient.mockResolvedValue({
    from: vi.fn().mockImplementation(() => (call++ === 0 ? countChain : dataChain)),
  });
}

// ─── 1. Sort forwarding ───────────────────────────────────────────────────────

describe("getInstallmentsPage — sort key and direction forwarded to query", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it.each([
    ["due_date", "asc", true],
    ["due_date", "desc", false],
    ["sequence", "asc", true],
    ["amount", "desc", false],
    ["paid_amount", "asc", true],
    ["outstanding_amount", "desc", false],
    ["computed_status", "asc", true],
  ] as const)(
    "sort=%s order=%s → .order('%s', { ascending: %s })",
    async (sort, order, ascending) => {
      const { chain, orderMock } = buildDataChain();
      wireMocks(buildCountChain(0), chain);

      const state = parseInstallmentsTableState({ sort, order });
      await getInstallmentsPage({}, state);

      expect(orderMock).toHaveBeenCalledWith(sort, { ascending });
    },
  );
});

describe("getDailyCollectionsPage — sort key and direction forwarded to query", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it.each([
    ["collection_date", "asc", true],
    ["collection_date", "desc", false],
    ["payment_method", "asc", true],
    ["transaction_count", "desc", false],
    ["total_collected", "asc", true],
    ["total_refunded", "desc", false],
    ["net_collected", "asc", true],
  ] as const)(
    "sort=%s order=%s → .order('%s', { ascending: %s })",
    async (sort, order, ascending) => {
      const { chain, orderMock } = buildDataChain();
      wireMocks(buildCountChain(0), chain);

      const state = parseDailyCollectionsTableState({ sort, order });
      await getDailyCollectionsPage({}, state);

      expect(orderMock).toHaveBeenCalledWith(sort, { ascending });
    },
  );
});

// ─── 2. Pagination range ──────────────────────────────────────────────────────

describe("getInstallmentsPage — page number produces correct range offset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it.each([
    [1, 0, 19],
    [2, 20, 39],
    [3, 40, 59],
    [5, 80, 99],
  ])("page=%i → .range(%i, %i)", async (page, from, to) => {
    const { chain, rangeMock } = buildDataChain();
    wireMocks(buildCountChain(200), chain);

    const state = parseInstallmentsTableState({ page: String(page) });
    await getInstallmentsPage({}, state);

    expect(rangeMock).toHaveBeenCalledWith(from, to);
  });
});

describe("getDailyCollectionsPage — page number produces correct range offset", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it.each([
    [1, 0, 19],
    [2, 20, 39],
    [4, 60, 79],
  ])("page=%i → .range(%i, %i)", async (page, from, to) => {
    const { chain, rangeMock } = buildDataChain();
    wireMocks(buildCountChain(200), chain);

    const state = parseDailyCollectionsTableState({ page: String(page) });
    await getDailyCollectionsPage({}, state);

    expect(rangeMock).toHaveBeenCalledWith(from, to);
  });
});

// ─── 3. totalPages — computed once in data layer ──────────────────────────────

describe("getInstallmentsPage — totalPages returned from data layer (no UI recomputation)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it.each([
    [0, 1],   // zero rows → always at least 1 page
    [1, 1],
    [20, 1],  // exactly fills one page
    [21, 2],  // one overflow row
    [40, 2],
    [41, 3],
    [100, 5],
  ])("count=%i → totalPages=%i", async (count, expectedTotalPages) => {
    const { chain } = buildDataChain();
    wireMocks(buildCountChain(count), chain);

    const state = parseInstallmentsTableState({});
    const result = await getInstallmentsPage({}, state);

    expect(result.totalPages).toBe(expectedTotalPages);
    expect(result.totalCount).toBe(count);
  });
});

describe("getDailyCollectionsPage — totalPages returned from data layer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it.each([
    [0, 1],
    [20, 1],
    [21, 2],
    [60, 3],
  ])("count=%i → totalPages=%i", async (count, expectedTotalPages) => {
    const { chain } = buildDataChain();
    wireMocks(buildCountChain(count), chain);

    const state = parseDailyCollectionsTableState({});
    const result = await getDailyCollectionsPage({}, state);

    expect(result.totalPages).toBe(expectedTotalPages);
  });
});

// ─── 4. Filter mapping ────────────────────────────────────────────────────────

describe("getInstallmentsPage — date filters mapped to due_date column", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("startDate is forwarded via .gte('due_date', ...)", async () => {
    const gteMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.gte = gteMock;
    wireMocks(buildCountChain(0), chain);

    await getInstallmentsPage({ startDate: "2026-01-01" }, parseInstallmentsTableState({}));

    expect(gteMock).toHaveBeenCalledWith("due_date", "2026-01-01");
  });

  it("endDate is forwarded via .lte('due_date', ...)", async () => {
    const lteMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.lte = lteMock;
    wireMocks(buildCountChain(0), chain);

    await getInstallmentsPage({ endDate: "2026-12-31" }, parseInstallmentsTableState({}));

    expect(lteMock).toHaveBeenCalledWith("due_date", "2026-12-31");
  });

  it("no date filters → .gte() and .lte() are not called on data query", async () => {
    const gteMock = vi.fn().mockReturnThis();
    const lteMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.gte = gteMock;
    chain.lte = lteMock;
    wireMocks(buildCountChain(0), chain);

    await getInstallmentsPage({}, parseInstallmentsTableState({}));

    expect(gteMock).not.toHaveBeenCalled();
    expect(lteMock).not.toHaveBeenCalled();
  });

  it("studentId filter is forwarded via .eq('student_id', ...)", async () => {
    const eqMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.eq = eqMock;
    wireMocks(buildCountChain(0), chain);

    await getInstallmentsPage({ studentId: STUDENT_ID }, parseInstallmentsTableState({}));

    expect(eqMock).toHaveBeenCalledWith("student_id", STUDENT_ID);
  });

  it("no studentId → .eq('student_id') is not called on data query", async () => {
    const eqMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.eq = eqMock;
    wireMocks(buildCountChain(0), chain);

    await getInstallmentsPage({}, parseInstallmentsTableState({}));

    // Only tenant_id eq is expected, not student_id
    expect(eqMock).not.toHaveBeenCalledWith("student_id", expect.anything());
    expect(eqMock).toHaveBeenCalledWith("tenant_id", TENANT_ID);
  });
});

describe("getDailyCollectionsPage — date filters mapped to collection_date column", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCheckAccess.mockResolvedValue(adminCtx);
    mockIsFeatureEnabled.mockResolvedValue(true);
  });

  it("startDate is forwarded via .gte('collection_date', ...)", async () => {
    const gteMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.gte = gteMock;
    wireMocks(buildCountChain(0), chain);

    await getDailyCollectionsPage({ startDate: "2026-03-01" }, parseDailyCollectionsTableState({}));

    expect(gteMock).toHaveBeenCalledWith("collection_date", "2026-03-01");
  });

  it("endDate is forwarded via .lte('collection_date', ...)", async () => {
    const lteMock = vi.fn().mockReturnThis();
    const { chain } = buildDataChain();
    chain.lte = lteMock;
    wireMocks(buildCountChain(0), chain);

    await getDailyCollectionsPage({ endDate: "2026-06-30" }, parseDailyCollectionsTableState({}));

    expect(lteMock).toHaveBeenCalledWith("collection_date", "2026-06-30");
  });
});

// ─── 5. URL round-trip ────────────────────────────────────────────────────────
//
// These are pure-function tests (no Supabase calls).
// They verify that the URL-building helpers used by server components preserve
// all state correctly — the same guarantee as "no recomputation in UI".

describe("URL round-trip — buildQueryString preserves all report state", () => {
  it("includes all filter + table state params", () => {
    const qs = buildQueryString({
      startDate: "2026-01-01",
      endDate: "2026-12-31",
      studentId: STUDENT_ID,
      sort: "amount",
      order: "desc",
      page: 2,
    });
    expect(qs).toContain("startDate=2026-01-01");
    expect(qs).toContain("endDate=2026-12-31");
    expect(qs).toContain(`studentId=${STUDENT_ID}`);
    expect(qs).toContain("sort=amount");
    expect(qs).toContain("order=desc");
    expect(qs).toContain("page=2");
  });

  it("omits undefined filter values", () => {
    const qs = buildQueryString({ sort: "due_date", order: "asc", page: 1 });
    expect(qs).not.toContain("startDate");
    expect(qs).not.toContain("endDate");
    expect(qs).not.toContain("studentId");
  });

  it("returns empty string when all values are undefined/null/empty", () => {
    expect(buildQueryString({ startDate: undefined, endDate: null, studentId: "" })).toBe("");
  });
});

describe("URL round-trip — toggleSortDirection resets page to 1 via correct direction", () => {
  it("clicking the active column toggles asc→desc, caller resets page=1", () => {
    const newOrder = toggleSortDirection("amount", "asc", "amount");
    const qs = buildQueryString({ sort: "amount", order: newOrder, page: 1 });
    expect(qs).toContain("order=desc");
    expect(qs).toContain("page=1");
  });

  it("clicking the active column toggles desc→asc, caller resets page=1", () => {
    const newOrder = toggleSortDirection("amount", "desc", "amount");
    const qs = buildQueryString({ sort: "amount", order: newOrder, page: 1 });
    expect(qs).toContain("order=asc");
    expect(qs).toContain("page=1");
  });

  it("switching to a new column always yields asc, caller resets page=1", () => {
    const newOrder = toggleSortDirection("amount", "desc", "paid_amount");
    const qs = buildQueryString({ sort: "paid_amount", order: newOrder, page: 1 });
    expect(qs).toContain("sort=paid_amount");
    expect(qs).toContain("order=asc");
    expect(qs).toContain("page=1");
  });
});

// ─── 6. Parser edge cases ─────────────────────────────────────────────────────

describe("parseInstallmentsTableState — edge cases", () => {
  it("non-numeric page falls back to 1", () => {
    expect(parseInstallmentsTableState({ page: "abc" }).currentPage).toBe(1);
  });

  it("page=0 falls back to 1", () => {
    expect(parseInstallmentsTableState({ page: "0" }).currentPage).toBe(1);
  });

  it("negative page falls back to 1", () => {
    expect(parseInstallmentsTableState({ page: "-3" }).currentPage).toBe(1);
  });

  it("large positive integer page is accepted", () => {
    expect(parseInstallmentsTableState({ page: "9999" }).currentPage).toBe(9999);
  });

  it("order=invalid falls back to default asc", () => {
    expect(parseInstallmentsTableState({ order: "sideways" }).order).toBe("asc");
  });

  it("sort=unknown falls back to due_date", () => {
    expect(parseInstallmentsTableState({ sort: "not_a_column" }).sort).toBe("due_date");
  });

  it("round-trip: parsed state sort and order survive buildQueryString", () => {
    const state = parseInstallmentsTableState({ sort: "outstanding_amount", order: "desc", page: "4" });
    const qs = buildQueryString({ sort: state.sort, order: state.order, page: state.currentPage });
    const reparsed = parseInstallmentsTableState(Object.fromEntries(new URLSearchParams(qs.slice(1))));
    expect(reparsed.sort).toBe("outstanding_amount");
    expect(reparsed.order).toBe("desc");
    expect(reparsed.currentPage).toBe(4);
  });
});

describe("parseDailyCollectionsTableState — edge cases", () => {
  it("order=invalid falls back to default desc", () => {
    expect(parseDailyCollectionsTableState({ order: "sideways" }).order).toBe("desc");
  });

  it("non-numeric page falls back to 1", () => {
    expect(parseDailyCollectionsTableState({ page: "xyz" }).currentPage).toBe(1);
  });

  it("page=0 falls back to 1", () => {
    expect(parseDailyCollectionsTableState({ page: "0" }).currentPage).toBe(1);
  });

  it("sort=unknown falls back to collection_date", () => {
    expect(parseDailyCollectionsTableState({ sort: "garbage" }).sort).toBe("collection_date");
  });

  it("round-trip: parsed state survives buildQueryString", () => {
    const state = parseDailyCollectionsTableState({ sort: "net_collected", order: "asc", page: "2" });
    const qs = buildQueryString({ sort: state.sort, order: state.order, page: state.currentPage });
    const reparsed = parseDailyCollectionsTableState(Object.fromEntries(new URLSearchParams(qs.slice(1))));
    expect(reparsed.sort).toBe("net_collected");
    expect(reparsed.order).toBe("asc");
    expect(reparsed.currentPage).toBe(2);
  });
});
