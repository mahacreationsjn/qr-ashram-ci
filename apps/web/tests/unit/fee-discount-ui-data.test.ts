import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildFormData, makeAdminCtx } from "../helpers";

const {
  mockFrom,
  mockRpc,
  mockGetSession,
  mockFetch,
  mockCheckAccess,
  mockSafeError,
  mockActionLoggerInfo,
  mockRecordAudit,
  setFeeScenario,
} = vi.hoisted(() => {
  const scenario = {
    ledger: {
      id: "ledger-1",
      student_id: "student-1",
      fee_type: "tuition",
      amount: 1000,
      due_date: "2026-04-01",
      academic_year: "2025-26",
      status: "partial",
      paid_amount: 300,
      created_at: "2026-04-01T10:00:00Z",
      student: {
        full_name: "Test Student",
        contact_phone: "+91 99999 00000",
      },
    },
    classAssignment: {
      classes: {
        name: "Grade 5",
        section: "A",
      },
    },
    transactions: [
      {
        id: "txn-1",
        amount: 300,
        payment_method: "cash",
        transaction_ref: null,
        receipt_number: "RCP-001",
        received_at: "2026-04-02T10:00:00Z",
        received_by: "profile-admin",
      },
    ],
    discounts: [
      {
        id: "discount-1",
        discount_type: "fixed",
        discount_value: 150,
        reason: "Support grant",
        created_at: "2026-04-02T09:00:00Z",
        created_by: "profile-admin",
      },
    ],
    profiles: [
      {
        id: "profile-admin",
        full_name: "Admin User",
      },
    ],
    installments: [],
    finalAmount: 850,
    computedStatuses: {} as Record<string, string>,
  };

  const setFeeScenario = (overrides: Partial<typeof scenario>) => {
    Object.assign(scenario, overrides);
  };

  const mockFrom = vi.fn((table: string) => {
    if (table === "fee_ledgers") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: scenario.ledger, error: null }),
          }),
        }),
      };
    }

    if (table === "class_students") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            is: vi.fn().mockReturnValue({
              limit: vi.fn().mockReturnValue({
                maybeSingle: vi.fn().mockResolvedValue({ data: scenario.classAssignment, error: null }),
              }),
            }),
          }),
          in: vi.fn().mockReturnValue({
            is: vi.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }),
      };
    }

    if (table === "fee_transactions") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: scenario.transactions, error: null }),
          }),
        }),
      };
    }

    if (table === "fee_discounts") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: scenario.discounts, error: null }),
          }),
        }),
      };
    }

    if (table === "profiles") {
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockResolvedValue({ data: scenario.profiles, error: null }),
        }),
      };
    }

    if (table === "fee_installments") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: scenario.installments, error: null }),
          }),
        }),
      };
    }

    return {
      select: vi.fn(),
    };
  });

  const mockRpc = vi.fn((call: { fn: string; params?: Record<string, unknown> }) => {
    if (call.fn === "compute_installment_status") {
      return Promise.resolve({
        data: scenario.computedStatuses[String(call.params?.p_installment_id)] ?? "pending",
        error: null,
      });
    }

    return Promise.resolve({ data: scenario.finalAmount, error: null });
  });
  const mockGetSession = vi.fn();
  const mockFetch = vi.fn();
  const mockCheckAccess = vi.fn();
  const mockSafeError = vi.fn((context: string) => `${context}. Please try again or contact support.`);
  const mockActionLoggerInfo = vi.fn();
  const mockRecordAudit = vi.fn().mockResolvedValue(undefined);

  return {
    mockFrom,
    mockRpc,
    mockGetSession,
    mockFetch,
    mockCheckAccess,
    mockSafeError,
    mockActionLoggerInfo,
    mockRecordAudit,
    setFeeScenario,
  };
});

vi.stubGlobal("fetch", mockFetch);

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    from: (table: string) => mockFrom(table),
    rpc: (fn: string, params?: Record<string, unknown>) => mockRpc({ fn, params }),
    auth: {
      getClaims: async () => {
        // S2: the fees actions verify the session before forwarding its token.
        const { data } = await mockGetSession();
        return data?.session?.access_token
          ? { data: { claims: { sub: "user-1" } }, error: null }
          : { data: null, error: null };
      },
      getSession: () => mockGetSession(),
    },
  }),
}));

vi.mock("@/lib/demo", () => ({
  isDemoMode: vi.fn().mockResolvedValue(false),
}));

vi.mock("@/lib/rbac", () => ({
  checkAccess: (...args: string[]) => mockCheckAccess(...args),
  safeError: (context: string, _err: unknown) => mockSafeError(context),
  demoWriteGuard: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/logger", () => ({
  actionLogger: () => ({
    info: (...args: unknown[]) => mockActionLoggerInfo(...args),
    warn: vi.fn(),
    error: vi.fn(),
  }),
}));

vi.mock("@/lib/audit", () => ({
  recordAudit: (...args: unknown[]) => mockRecordAudit(...args),
}));

vi.mock("@/lib/feature-flags", () => ({
  isFeatureEnabled: vi.fn().mockResolvedValue(true),
}));

vi.mock("@/lib/api-base-url", () => ({
  buildApiUrl: (path: string) => `https://example.test${path}`,
  getServerApiBaseUrl: () => "https://example.test",
}));

vi.mock("next/navigation", () => ({
  redirect: vi.fn(),
}));

import { getLedgerById } from "@/lib/data/fees";
import { applyDiscount, removeDiscount } from "@/app/dashboard/fees/actions";

describe("fee discount data and action validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setFeeScenario({
      ledger: {
        id: "ledger-1",
        student_id: "student-1",
        fee_type: "tuition",
        amount: 1000,
        due_date: "2026-04-01",
        academic_year: "2025-26",
        status: "partial",
        paid_amount: 300,
        created_at: "2026-04-01T10:00:00Z",
        student: {
          full_name: "Test Student",
          contact_phone: "+91 99999 00000",
        },
      },
      classAssignment: {
        classes: {
          name: "Grade 5",
          section: "A",
        },
      },
      transactions: [
        {
          id: "txn-1",
          amount: 300,
          payment_method: "cash",
          transaction_ref: null,
          receipt_number: "RCP-001",
          received_at: "2026-04-02T10:00:00Z",
          received_by: "profile-admin",
        },
      ],
      discounts: [
        {
          id: "discount-1",
          discount_type: "fixed",
          discount_value: 150,
          reason: "Support grant",
          created_at: "2026-04-02T09:00:00Z",
          created_by: "profile-admin",
        },
      ],
      profiles: [
        {
          id: "profile-admin",
          full_name: "Admin User",
        },
      ],
      installments: [],
      finalAmount: 850,
      computedStatuses: {},
    });

    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "test-token" } },
    });
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });
  });

  it("Case 1: percentage discount amount comes from server final_amount", async () => {
    setFeeScenario({
      discounts: [
        {
          id: "discount-percent",
          discount_type: "percentage",
          discount_value: 10,
          reason: "Sibling concession",
          created_at: "2026-04-02T09:00:00Z",
          created_by: "profile-admin",
        },
      ],
      finalAmount: 900,
      ledger: {
        id: "ledger-1",
        student_id: "student-1",
        fee_type: "tuition",
        amount: 1000,
        due_date: "2026-04-01",
        academic_year: "2025-26",
        status: "pending",
        paid_amount: 0,
        created_at: "2026-04-01T10:00:00Z",
        student: {
          full_name: "Test Student",
          contact_phone: "+91 99999 00000",
        },
      },
      transactions: [],
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.final_amount).toBe(900);
    expect(ledger?.balance_due).toBe(900);
    expect(ledger?.discounts[0]).toMatchObject({
      discount_type: "percentage",
      discount_value: 10,
    });
    expect(mockRpc).toHaveBeenCalledWith({
      fn: "compute_final_amount",
      params: {
        p_ledger_id: "ledger-1",
      },
    });
  });

  it("Case 2 and Case 4: fixed discount and payment produce correct final balance", async () => {
    setFeeScenario({
      discounts: [
        {
          id: "discount-fixed",
          discount_type: "fixed",
          discount_value: 150,
          reason: "Scholarship",
          created_at: "2026-04-02T09:00:00Z",
          created_by: "profile-admin",
        },
      ],
      finalAmount: 850,
      ledger: {
        id: "ledger-1",
        student_id: "student-1",
        fee_type: "tuition",
        amount: 1000,
        due_date: "2026-04-01",
        academic_year: "2025-26",
        status: "partial",
        paid_amount: 300,
        created_at: "2026-04-01T10:00:00Z",
        student: {
          full_name: "Test Student",
          contact_phone: "+91 99999 00000",
        },
      },
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.final_amount).toBe(850);
    expect(ledger?.paid_amount).toBe(300);
    expect(ledger?.balance_due).toBe(550);
  });

  it("Case 5: remove discount recalculates final amount from backend", async () => {
    setFeeScenario({
      discounts: [],
      finalAmount: 1000,
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.discounts).toEqual([]);
    expect(ledger?.final_amount).toBe(1000);
    expect(ledger?.balance_due).toBe(700);
  });

  it("discount apply action uses API endpoint and never bypasses to direct RPC", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 201,
      json: vi.fn().mockResolvedValue({
        success: true,
        ledgerId: "ledger-1",
        discountId: "discount-apply-1",
        finalAmount: 900,
      }),
    });

    const result = await applyDiscount(
      {},
      buildFormData({
        ledger_id: "11111111-1111-4111-8111-111111111111",
        type: "percentage",
        value: "10",
        reason: "Sibling concession",
      })
    );

    expect(result).toMatchObject({
      success: true,
      ledgerId: "ledger-1",
      discountId: "discount-apply-1",
    });
    expect(mockFetch).toHaveBeenCalledWith(
      "https://example.test/api/fees/11111111-1111-4111-8111-111111111111/discount",
      expect.objectContaining({ method: "POST" })
    );
    expect(mockRpc).not.toHaveBeenCalledWith("apply_fee_discount", expect.anything());
  });

  it("remove discount action uses delete API endpoint and never bypasses to direct RPC", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: vi.fn().mockResolvedValue({
        success: true,
        ledgerId: "ledger-1",
        discountId: "discount-remove-1",
        finalAmount: 1000,
      }),
    });

    const result = await removeDiscount(
      {},
      buildFormData({
        ledger_id: "11111111-1111-4111-8111-111111111111",
        discount_id: "22222222-2222-4222-8222-222222222222",
      })
    );

    expect(result).toMatchObject({
      success: true,
      ledgerId: "11111111-1111-4111-8111-111111111111",
      discountId: "22222222-2222-4222-8222-222222222222",
    });
    expect(mockFetch).toHaveBeenCalledWith(
      "https://example.test/api/fees/discount/22222222-2222-4222-8222-222222222222",
      expect.objectContaining({ method: "DELETE" })
    );
    expect(mockRpc).not.toHaveBeenCalledWith("remove_fee_discount", expect.anything());
  });
});
