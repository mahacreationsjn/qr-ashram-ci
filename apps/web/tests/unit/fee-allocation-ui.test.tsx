import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockGetLedgerById = vi.fn();

vi.mock("@/lib/rbac", () => ({
  getAuthContext: async () => ({ role: "school_admin" }),
}));

vi.mock("@/lib/data/fees", () => ({
  getLedgerById: (...args: unknown[]) => mockGetLedgerById(...args),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

const mockNotFound = vi.fn();

vi.mock("next/navigation", () => ({
  notFound: () => {
    mockNotFound();
    throw new Error("notFound");
  },
}));

vi.mock("@/app/dashboard/fees/[ledgerId]/cancel-fee-button", () => ({
  CancelFeeButton: () => <div data-testid="cancel-fee-button" />,
}));

vi.mock("@/app/dashboard/fees/[ledgerId]/apply-discount-form", () => ({
  ApplyDiscountForm: () => <div data-testid="apply-discount-form" />,
}));

vi.mock("@/app/dashboard/fees/[ledgerId]/installment-schedule-form", () => ({
  InstallmentScheduleForm: () => <div data-testid="installment-schedule-form" />,
}));

vi.mock("@/app/dashboard/fees/[ledgerId]/remove-discount-button", () => ({
  RemoveDiscountButton: () => <div data-testid="remove-discount-button" />,
}));

import FeeDetailPage from "@/app/dashboard/fees/[ledgerId]/page";

const baseLedger = {
  id: "ledger-ui-1",
  student_name: "Aarav Sharma",
  student_phone: "+91 99999 00000",
  class_name: "Grade 5 — A",
  fee_type: "Tuition",
  amount: 1000,
  final_amount: 1000,
  due_date: "2026-04-01",
  academic_year: "2025-26",
  status: "partial" as const,
  paid_amount: 650,
  balance_due: 350,
  created_at: "2026-04-01T09:00:00Z",
  installments: [
    {
      id: "inst-ui-1",
      sequence: 1,
      amount: 300,
      paid_amount: 300,
      due_date: "2026-04-05T00:00:00Z",
      status: "paid" as const,
      created_at: "2026-04-01T08:00:00Z",
      allocations: [
        {
          transaction_id: "txn-ui-1",
          amount: 300,
          receipt_number: "RCP-UI-001",
          received_at: "2026-04-02T10:00:00Z",
        },
      ],
    },
    {
      id: "inst-ui-2",
      sequence: 2,
      amount: 700,
      paid_amount: 350,
      due_date: "2026-05-05T00:00:00Z",
      status: "partial" as const,
      created_at: "2026-04-01T08:00:00Z",
      allocations: [
        {
          transaction_id: "txn-ui-1",
          amount: 350,
          receipt_number: "RCP-UI-001",
          received_at: "2026-04-02T10:00:00Z",
        },
      ],
    },
  ],
  discounts: [],
  transactions: [
    {
      id: "txn-ui-1",
      amount: 650,
      payment_method: "cash",
      transaction_ref: "ALLOC-REF-001",
      receipt_number: "RCP-UI-001",
      received_at: "2026-04-02T10:00:00Z",
      received_by_name: "Meera Joshi",
      transaction_type: "payment" as const,
      allocations: [
        { installment_id: "inst-ui-1", sequence: 1, amount: 300 },
        { installment_id: "inst-ui-2", sequence: 2, amount: 350 },
      ],
    },
  ],
};

describe("fee allocation UI", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetLedgerById.mockResolvedValue(baseLedger);
  });

  it("Case 5: renders persisted installment receipts and transaction allocations from API data", async () => {
    render(await FeeDetailPage({ params: Promise.resolve({ ledgerId: "ledger-ui-1" }) }));

    expect(mockGetLedgerById).toHaveBeenCalledWith("ledger-ui-1");
    expect(screen.getAllByText("Receipt RCP-UI-001")).toHaveLength(2);
    expect(screen.getByText("Installment 1 · ₹300")).toBeInTheDocument();
    expect(screen.getByText("Installment 2 · ₹350")).toBeInTheDocument();
    expect(screen.getByText(/Received by Meera Joshi on/i)).toBeInTheDocument();
    expect(screen.getByText(/Ref: ALLOC-REF-001/i)).toBeInTheDocument();
  });

  it("does not derive allocation UI when the API returns empty allocation arrays", async () => {
    mockGetLedgerById.mockResolvedValue({
      ...baseLedger,
      installments: baseLedger.installments.map((installment) => ({
        ...installment,
        allocations: [],
      })),
      transactions: baseLedger.transactions.map((transaction) => ({
        ...transaction,
        allocations: [],
      })),
    });

    render(await FeeDetailPage({ params: Promise.resolve({ ledgerId: "ledger-ui-1" }) }));

    expect(screen.getAllByText("No persisted receipt allocations yet.")).toHaveLength(2);
    expect(screen.getByText("No persisted installment allocations.")).toBeInTheDocument();
    expect(screen.queryByText("Installment 1 · ₹300")).not.toBeInTheDocument();
    expect(screen.queryByText("Installment 2 · ₹350")).not.toBeInTheDocument();
  });
});
