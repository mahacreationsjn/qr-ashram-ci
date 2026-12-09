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
  setScenario,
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
      paid_amount: 200,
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
        amount: 200,
        payment_method: "cash",
        transaction_ref: null as string | null,
        receipt_number: "RCP-001",
        received_at: "2026-04-02T10:00:00Z",
        received_by: "profile-admin",
        transaction_type: "payment",
      },
    ],
    discounts: [],
    installments: [
      {
        id: "inst-1",
        sequence: 1,
        amount: 300,
        paid_amount: 200,
        due_date: "2099-04-05T00:00:00Z",
        status: "partial",
        created_at: "2026-04-01T08:00:00Z",
      },
      {
        id: "inst-2",
        sequence: 2,
        amount: 300,
        paid_amount: 0,
        due_date: "2099-05-05T00:00:00Z",
        status: "pending",
        created_at: "2026-04-01T08:00:00Z",
      },
      {
        id: "inst-3",
        sequence: 3,
        amount: 400,
        paid_amount: 0,
        due_date: "2099-06-05T00:00:00Z",
        status: "pending",
        created_at: "2026-04-01T08:00:00Z",
      },
    ],
    allocations: [
      {
        transaction_id: "txn-1",
        installment_id: "inst-1",
        amount: 200,
        installment: { id: "inst-1", sequence: 1 },
        transaction: {
          id: "txn-1",
          receipt_number: "RCP-001",
          received_at: "2026-04-02T10:00:00Z",
        },
      },
    ],
    profiles: [{ id: "profile-admin", full_name: "Admin User" }],
    finalAmount: 1000,
    paymentRpcResult: { error: "Payment exceeds balance due" },
  };

  const setScenario = (overrides: Partial<typeof scenario>) => {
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

    if (table === "fee_installments") {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            order: vi.fn().mockResolvedValue({ data: scenario.installments, error: null }),
          }),
        }),
      };
    }

    if (table === "fee_installment_allocations") {
      return {
        select: vi.fn().mockReturnValue({
          in: vi.fn().mockReturnValue({
            in: vi.fn().mockResolvedValue({ data: scenario.allocations, error: null }),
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

    throw new Error(`Unexpected table: ${table}`);
  });

  const mockRpc = vi.fn((fn: string, params?: Record<string, unknown>) => {
    if (fn === "compute_final_amount") {
      return Promise.resolve({ data: scenario.finalAmount, error: null });
    }

    if (fn === "record_fee_payment") {
      return Promise.resolve({ data: scenario.paymentRpcResult, error: null });
    }

    throw new Error(`Unexpected RPC: ${fn}`);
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
    setScenario,
  };
});

vi.stubGlobal("fetch", mockFetch);

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn().mockResolvedValue({
    from: (table: string) => mockFrom(table),
    rpc: (fn: string, params?: Record<string, unknown>) => mockRpc(fn, params),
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
import { createInstallmentSchedule, recordPayment } from "@/app/dashboard/fees/actions";

describe("fee installments validation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: { session: { access_token: "test-token" } },
    });
    mockCheckAccess.mockResolvedValue({ ctx: makeAdminCtx() });

    setScenario({
      ledger: {
        id: "ledger-1",
        student_id: "student-1",
        fee_type: "tuition",
        amount: 1000,
        due_date: "2026-04-01",
        academic_year: "2025-26",
        status: "partial",
        paid_amount: 200,
        created_at: "2026-04-01T10:00:00Z",
        student: {
          full_name: "Test Student",
          contact_phone: "+91 99999 00000",
        },
      },
      transactions: [
        {
          id: "txn-1",
          amount: 200,
          payment_method: "cash",
          transaction_ref: null,
          receipt_number: "RCP-001",
          received_at: "2026-04-02T10:00:00Z",
          received_by: "profile-admin",
          transaction_type: "payment",
        },
      ],
      discounts: [],
      installments: [
        {
          id: "inst-1",
          sequence: 1,
          amount: 300,
          paid_amount: 200,
          due_date: "2099-04-05T00:00:00Z",
          status: "partial",
          created_at: "2026-04-01T08:00:00Z",
        },
        {
          id: "inst-2",
          sequence: 2,
          amount: 300,
          paid_amount: 0,
          due_date: "2099-05-05T00:00:00Z",
          status: "pending",
          created_at: "2026-04-01T08:00:00Z",
        },
        {
          id: "inst-3",
          sequence: 3,
          amount: 400,
          paid_amount: 0,
          due_date: "2099-06-05T00:00:00Z",
          status: "pending",
          created_at: "2026-04-01T08:00:00Z",
        },
      ],
      allocations: [
        {
          transaction_id: "txn-1",
          installment_id: "inst-1",
          amount: 200,
          installment: { id: "inst-1", sequence: 1 },
          transaction: {
            id: "txn-1",
            receipt_number: "RCP-001",
            received_at: "2026-04-02T10:00:00Z",
          },
        },
      ],
      finalAmount: 1000,
      paymentRpcResult: { error: "Payment exceeds balance due" },
    });
  });

  it("Case 2: partial payment fills the first installment first", async () => {
    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.installments[0]).toMatchObject({
      sequence: 1,
      paid_amount: 200,
      status: "partial",
      allocations: [expect.objectContaining({ transaction_id: "txn-1", amount: 200 })],
    });
    expect(ledger?.installments[1]?.allocations).toEqual([]);
    expect(ledger?.transactions[0]?.allocations).toEqual([
      expect.objectContaining({ installment_id: "inst-1", sequence: 1, amount: 200 }),
    ]);
  });

  it("Case 3: full payment marks all installments as paid", async () => {
    setScenario({
      ledger: {
        id: "ledger-1",
        student_id: "student-1",
        fee_type: "tuition",
        amount: 1000,
        due_date: "2026-04-01",
        academic_year: "2025-26",
        status: "paid",
        paid_amount: 1000,
        created_at: "2026-04-01T10:00:00Z",
        student: {
          full_name: "Test Student",
          contact_phone: "+91 99999 00000",
        },
      },
      transactions: [
        {
          id: "txn-1",
          amount: 1000,
          payment_method: "upi",
          transaction_ref: "UPI-1",
          receipt_number: "RCP-002",
          received_at: "2026-04-02T10:00:00Z",
          received_by: "profile-admin",
          transaction_type: "payment",
        },
      ],
      installments: [
        { id: "inst-1", sequence: 1, amount: 300, paid_amount: 300, due_date: "2099-04-05T00:00:00Z", status: "paid", created_at: "2026-04-01T08:00:00Z" },
        { id: "inst-2", sequence: 2, amount: 300, paid_amount: 300, due_date: "2099-05-05T00:00:00Z", status: "paid", created_at: "2026-04-01T08:00:00Z" },
        { id: "inst-3", sequence: 3, amount: 400, paid_amount: 400, due_date: "2099-06-05T00:00:00Z", status: "paid", created_at: "2026-04-01T08:00:00Z" },
      ],
      allocations: [
        {
          transaction_id: "txn-1",
          installment_id: "inst-1",
          amount: 300,
          installment: { id: "inst-1", sequence: 1 },
          transaction: {
            id: "txn-1",
            receipt_number: "RCP-002",
            received_at: "2026-04-02T10:00:00Z",
          },
        },
        {
          transaction_id: "txn-1",
          installment_id: "inst-2",
          amount: 300,
          installment: { id: "inst-2", sequence: 2 },
          transaction: {
            id: "txn-1",
            receipt_number: "RCP-002",
            received_at: "2026-04-02T10:00:00Z",
          },
        },
        {
          transaction_id: "txn-1",
          installment_id: "inst-3",
          amount: 400,
          installment: { id: "inst-3", sequence: 3 },
          transaction: {
            id: "txn-1",
            receipt_number: "RCP-002",
            received_at: "2026-04-02T10:00:00Z",
          },
        },
      ],
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.installments.every((item) => item.status === "paid")).toBe(true);
    expect(ledger?.transactions[0]?.allocations).toEqual([
      expect.objectContaining({ installment_id: "inst-1", amount: 300 }),
      expect.objectContaining({ installment_id: "inst-2", amount: 300 }),
      expect.objectContaining({ installment_id: "inst-3", amount: 400 }),
    ]);
  });

  it("Case 4: overdue installment status is resolved without per-installment RPC calls", async () => {
    setScenario({
      installments: [
        {
          id: "inst-1",
          sequence: 1,
          amount: 300,
          paid_amount: 0,
          due_date: "1970-01-01T00:00:00Z",
          status: "pending",
          created_at: "2026-04-01T08:00:00Z",
        },
      ],
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.installments[0]?.status).toBe("overdue");
    expect(mockRpc).not.toHaveBeenCalledWith(
      "compute_installment_status",
      expect.objectContaining({ p_installment_id: "inst-1" })
    );
  });

  it("uses persisted allocation rows only and does not derive missing allocations", async () => {
    setScenario({
      allocations: [],
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.installments[0]?.allocations).toEqual([]);
    expect(ledger?.transactions[0]?.allocations).toEqual([]);
  });

  it("Case 6: overpayment is rejected by the payment RPC", async () => {
    const result = await recordPayment(
      {},
      buildFormData({
        ledger_id: "11111111-1111-4111-8111-111111111111",
        amount: "5000",
        payment_method: "cash",
        transaction_ref: "",
        _idempotency_key: "payment-key-1",
      })
    );

    expect(result).toMatchObject({ error: "Payment exceeds balance due" });
    expect(mockRpc).toHaveBeenCalledWith("record_fee_payment", expect.objectContaining({ p_amount: 5000 }));
  });

  it("Case 7: out-of-order due dates still allocate by installment sequence", async () => {
    setScenario({
      ledger: {
        id: "ledger-1",
        student_id: "student-1",
        fee_type: "tuition",
        amount: 400,
        due_date: "2026-04-01",
        academic_year: "2025-26",
        status: "partial",
        paid_amount: 250,
        created_at: "2026-04-01T10:00:00Z",
        student: {
          full_name: "Test Student",
          contact_phone: "+91 99999 00000",
        },
      },
      transactions: [
        {
          id: "txn-2",
          amount: 250,
          payment_method: "cash",
          transaction_ref: null,
          receipt_number: "RCP-003",
          received_at: "2026-04-02T10:00:00Z",
          received_by: "profile-admin",
          transaction_type: "payment",
        },
      ],
      installments: [
        { id: "inst-1", sequence: 1, amount: 200, paid_amount: 200, due_date: "2026-06-10T00:00:00Z", status: "paid", created_at: "2026-04-01T08:00:00Z" },
        { id: "inst-2", sequence: 2, amount: 200, paid_amount: 50, due_date: "2026-04-10T00:00:00Z", status: "partial", created_at: "2026-04-01T08:00:00Z" },
      ],
      allocations: [
        {
          transaction_id: "txn-2",
          installment_id: "inst-1",
          amount: 200,
          installment: { id: "inst-1", sequence: 1 },
          transaction: {
            id: "txn-2",
            receipt_number: "RCP-003",
            received_at: "2026-04-02T10:00:00Z",
          },
        },
        {
          transaction_id: "txn-2",
          installment_id: "inst-2",
          amount: 50,
          installment: { id: "inst-2", sequence: 2 },
          transaction: {
            id: "txn-2",
            receipt_number: "RCP-003",
            received_at: "2026-04-02T10:00:00Z",
          },
        },
      ],
      finalAmount: 400,
    });

    const ledger = await getLedgerById("ledger-1");

    expect(ledger?.transactions[0]?.allocations).toEqual([
      expect.objectContaining({ installment_id: "inst-1", sequence: 1, amount: 200 }),
      expect.objectContaining({ installment_id: "inst-2", sequence: 2, amount: 50 }),
    ]);
    expect(ledger?.installments[1]?.allocations).toEqual([
      expect.objectContaining({ transaction_id: "txn-2", amount: 50 }),
    ]);
  });

  it("creation action uses installments API instead of direct db writes", async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      status: 201,
      json: vi.fn().mockResolvedValue({
        success: true,
        ledgerId: "ledger-1",
        items: [
          { id: "inst-1", sequence: 1, amount: 500 },
          { id: "inst-2", sequence: 2, amount: 500 },
        ],
      }),
    });

    const result = await createInstallmentSchedule(
      {},
      buildFormData({
        ledger_id: "11111111-1111-4111-8111-111111111111",
        schedule_json: JSON.stringify([
          { sequence: 1, amount: 500, dueDate: "2026-05-01T00:00:00.000Z" },
          { sequence: 2, amount: 500, dueDate: "2026-06-01T00:00:00.000Z" },
        ]),
      })
    );

    expect(result).toMatchObject({ success: true, ledgerId: "ledger-1" });
    expect(mockFetch).toHaveBeenCalledWith(
      "https://example.test/api/fees/11111111-1111-4111-8111-111111111111/installments",
      expect.objectContaining({ method: "POST" })
    );
  });
});
