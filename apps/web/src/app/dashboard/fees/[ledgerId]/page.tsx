import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  AlertTriangle,
  ArrowUpRight,
  IndianRupee,
  Receipt,
  Printer,
  XCircle,
} from "lucide-react";
import { getLedgerById } from "@/lib/data/fees";
import { getAuthContext } from "@/lib/rbac";
import { isDemoMode } from "@/lib/demo";
import type { FeeInstallmentRecord } from "@/lib/data/fees";
import { CancelFeeButton } from "./cancel-fee-button";
import { ApplyDiscountForm } from "./apply-discount-form";
import { InstallmentScheduleForm } from "./installment-schedule-form";
import { RemoveDiscountButton } from "./remove-discount-button";

const STATUS_CONFIG = {
  paid: {
    label: "Paid",
    bg: "bg-emerald-100",
    text: "text-emerald-800",
    icon: CheckCircle2,
  },
  partial: {
    label: "Partial",
    bg: "bg-amber-100",
    text: "text-amber-800",
    icon: ArrowUpRight,
  },
  pending: {
    label: "Pending",
    bg: "bg-gray-100",
    text: "text-gray-700",
    icon: Clock,
  },
  overdue: {
    label: "Overdue",
    bg: "bg-red-100",
    text: "text-red-800",
    icon: AlertTriangle,
  },
  cancelled: {
    label: "Cancelled",
    bg: "bg-slate-200",
    text: "text-slate-700",
    icon: XCircle,
  },
};

const METHOD_LABELS: Record<string, string> = {
  cash: "Cash",
  upi: "UPI",
  bank_transfer: "Bank Transfer",
  card: "Card",
  cheque: "Cheque",
  refund: "Refund",
};

const INSTALLMENT_STATUS_CONFIG: Record<FeeInstallmentRecord["status"], { label: string; bg: string; text: string }> = {
  paid: {
    label: "Paid",
    bg: "bg-emerald-100",
    text: "text-emerald-800",
  },
  partial: {
    label: "Partial",
    bg: "bg-amber-100",
    text: "text-amber-800",
  },
  pending: {
    label: "Pending",
    bg: "bg-gray-100",
    text: "text-gray-700",
  },
  overdue: {
    label: "Overdue",
    bg: "bg-red-100",
    text: "text-red-800",
  },
};

export default async function FeeDetailPage({
  params,
}: {
  params: Promise<{ ledgerId: string }>;
}) {
  const { ledgerId } = await params;
  const [ledger, ctx, demo] = await Promise.all([getLedgerById(ledgerId), getAuthContext(), isDemoMode()]);
  const canPrintReceipt = ctx?.role === "school_admin" && !demo;

  if (!ledger) {
    notFound();
  }

  const transactions = ledger.transactions;
  const totalPaid = ledger.paid_amount;
  const balance = ledger.balance_due;
  const cfg = STATUS_CONFIG[ledger.status];
  const StatusIcon = cfg.icon;
  const hasInstallments = ledger.installments.length > 0;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/fees"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div className="flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold text-charcoal">
              {ledger.fee_type} — {ledger.student_name}
            </h1>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${cfg.bg} ${cfg.text}`}
            >
              <StatusIcon className="h-3 w-3" />
              {cfg.label}
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-inst">
            {ledger.class_name} · Academic Year {ledger.academic_year}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {transactions.length === 0 && ledger.status !== "cancelled" && (
            <CancelFeeButton ledgerId={ledger.id} />
          )}
          {balance > 0 && ledger.status !== "cancelled" && (
            <Link
              href="/dashboard/fees/collect"
              className="inline-flex items-center gap-2 rounded-lg bg-saffron px-4 py-2 text-sm font-medium text-charcoal shadow hover:bg-saffron/90 transition-colors"
            >
              <IndianRupee className="h-4 w-4" /> Pay Now
            </Link>
          )}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
            Base Amount
          </p>
          <p className="mt-1 text-xl font-bold text-charcoal">
            ₹{ledger.amount.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-center shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-blue-700">
            Final Amount
          </p>
          <p className="mt-1 text-xl font-bold text-blue-800">
            ₹{ledger.final_amount.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-emerald-600">
            Paid
          </p>
          <p className="mt-1 text-xl font-bold text-emerald-700">
            ₹{totalPaid.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
            Balance
          </p>
          <p
            className={`mt-1 text-xl font-bold ${balance > 0 ? "text-red-600" : "text-emerald-600"}`}
          >
            ₹{balance.toLocaleString("en-IN")}
          </p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">
            Due Date
          </p>
          <p className="mt-1 text-sm font-bold text-charcoal">
            {new Date(ledger.due_date).toLocaleDateString("en-IN", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-charcoal">Installment Schedule</h2>
              <p className="text-sm text-gray-inst">
                Installment receipts are rendered from persisted allocation records.
              </p>
            </div>
            <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
              {ledger.installments.length} installments
            </span>
          </div>
          {!hasInstallments ? (
            <div className="px-6 py-8 text-center text-sm text-gray-inst">
              No installment schedule configured yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {ledger.installments.map((installment) => {
                const installmentCfg = INSTALLMENT_STATUS_CONFIG[
                  installment.status as FeeInstallmentRecord["status"]
                ];

                return (
                  <div key={installment.id} className="px-6 py-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-charcoal">
                            Installment {installment.sequence}
                          </span>
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${installmentCfg.bg} ${installmentCfg.text}`}
                          >
                            {installmentCfg.label}
                          </span>
                        </div>
                        <p className="mt-1 text-sm text-gray-inst">
                          Due {new Date(installment.due_date).toLocaleDateString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                          })}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-semibold text-charcoal">
                          ₹{installment.amount.toLocaleString("en-IN")}
                        </p>
                        <p className="text-xs text-gray-inst">
                          Paid ₹{installment.paid_amount.toLocaleString("en-IN")}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3 h-2 overflow-hidden rounded-full bg-gray-100">
                      <div
                        className="h-full rounded-full bg-indigo-brand"
                        style={{ width: `${Math.min((installment.paid_amount / installment.amount) * 100, 100)}%` }}
                      />
                    </div>

                    <div className="mt-4">
                      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-inst">
                        Receipt Allocations
                      </p>
                      {installment.allocations.length > 0 ? (
                        <div className="mt-2 space-y-2">
                          {installment.allocations.map((allocation) => (
                            <div
                              key={`${installment.id}-${allocation.transaction_id}`}
                              className="flex items-center justify-between rounded-lg border border-indigo-100 bg-indigo-50/70 px-3 py-2"
                            >
                              <div>
                                <p className="text-xs font-semibold text-indigo-900">
                                  {allocation.receipt_number
                                    ? `Receipt ${allocation.receipt_number}`
                                    : "Receipt number unavailable"}
                                </p>
                                <p className="mt-0.5 text-[11px] text-indigo-700">
                                  {allocation.received_at
                                    ? new Date(allocation.received_at).toLocaleString("en-IN", {
                                      day: "2-digit",
                                      month: "short",
                                      year: "numeric",
                                      hour: "2-digit",
                                      minute: "2-digit",
                                    })
                                    : "Received date unavailable"}
                                </p>
                              </div>
                              <span className="text-xs font-semibold text-indigo-900">
                                ₹{allocation.amount.toLocaleString("en-IN")}
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="mt-2 text-xs text-gray-inst">No persisted receipt allocations yet.</p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {!hasInstallments && ledger.status !== "cancelled" ? (
          <InstallmentScheduleForm
            ledgerId={ledger.id}
            finalAmount={ledger.final_amount}
            defaultDueDate={ledger.due_date}
          />
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
            <h2 className="text-lg font-semibold text-charcoal">Schedule Summary</h2>
            <p className="mt-1 text-sm text-gray-inst">
              Installments stay in sync with persisted allocation records and ledger status.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">Configured</p>
                <p className="mt-1 text-lg font-semibold text-charcoal">{ledger.installments.length}</p>
              </div>
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                <p className="text-xs font-medium uppercase tracking-wider text-gray-inst">Outstanding</p>
                <p className="mt-1 text-lg font-semibold text-charcoal">₹{ledger.balance_due.toLocaleString("en-IN")}</p>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
          <div className="flex items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
            <div>
              <h2 className="text-lg font-semibold text-charcoal">Applied Discounts</h2>
              <p className="text-sm text-gray-inst">
                Final amount is sourced from the finance API and database RPCs.
              </p>
            </div>
            <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
              {ledger.discounts.length} applied
            </span>
          </div>
          {ledger.discounts.length === 0 ? (
            <div className="px-6 py-8 text-center text-sm text-gray-inst">
              No discounts applied yet.
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {ledger.discounts.map((discount) => {
                const discountLabel =
                  discount.discount_type === "percentage"
                    ? `${discount.discount_value}%`
                    : `₹${discount.discount_value.toLocaleString("en-IN")}`;

                return (
                  <div key={discount.id} className="flex items-start justify-between gap-4 px-6 py-4">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {discount.discount_type === "percentage" ? "% Discount" : "Fixed Discount"}
                        </span>
                        <span className="text-sm font-semibold text-charcoal">{discountLabel}</span>
                      </div>
                      <p className="mt-1 text-xs text-gray-inst">
                        {discount.reason?.trim() ? discount.reason : "No reason provided"}
                      </p>
                      <p className="mt-0.5 text-xs text-gray-inst">
                        Applied by {discount.created_by_name} on{" "}
                        {new Date(discount.created_at).toLocaleDateString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                        })}
                      </p>
                    </div>
                    {ledger.status !== "cancelled" && (
                      <RemoveDiscountButton ledgerId={ledger.id} discountId={discount.id} />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {ledger.status !== "cancelled" && (
          <ApplyDiscountForm ledgerId={ledger.id} />
        )}
      </div>

      {/* Transaction History */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center gap-2 border-b border-gray-200 px-6 py-4">
          <Receipt className="h-5 w-5 text-gray-inst" />
          <h2 className="text-lg font-semibold text-charcoal">
            Payment History ({transactions.length})
          </h2>
        </div>
        {transactions.length === 0 ? (
          <div className="px-6 py-8 text-center text-sm text-gray-inst">
            No payments recorded yet.
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {transactions.map((txn) => {
              const receivedAtLabel = txn.received_at
                ? new Date(txn.received_at).toLocaleDateString("en-IN", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })
                : "—";

              return (
                <div key={txn.id} className="px-6 py-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-charcoal">
                          ₹{txn.amount.toLocaleString("en-IN")}
                        </span>
                        <span className="rounded bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                          {METHOD_LABELS[txn.payment_method] ??
                            txn.payment_method}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-gray-inst">
                        Receipt: {txn.receipt_number}
                        {txn.transaction_ref && ` · Ref: ${txn.transaction_ref}`}
                      </p>
                      <p className="mt-0.5 text-xs text-gray-inst">
                        Received by {txn.received_by_name} on{" "}
                        {receivedAtLabel}
                      </p>
                      <div className="mt-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-gray-inst">
                          Installment Allocations
                        </p>
                        {txn.allocations.length > 0 ? (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {txn.allocations.map((allocation) => (
                              <span
                                key={`${txn.id}-${allocation.installment_id}`}
                                className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700"
                              >
                                Installment {allocation.sequence} · ₹{allocation.amount.toLocaleString("en-IN")}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-gray-inst">No persisted installment allocations.</p>
                        )}
                      </div>
                    </div>
                    {canPrintReceipt && txn.transaction_type === "payment" && txn.receipt_number && (
                      <Link
                        href={`/receipts/${txn.id}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-3 py-1.5 text-xs text-gray-inst hover:bg-gray-50"
                      >
                        <Printer className="h-3 w-3" /> Print receipt
                      </Link>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
