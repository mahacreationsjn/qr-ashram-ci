"use client";

import { useActionState, useState } from "react";
import { IndianRupee } from "lucide-react";
import { recordPayment, type FeeActionState } from "../actions";

type UnpaidLedgerOption = {
  id: string;
  student_name: string;
  fee_type: string;
  amount: number;
  balance_due: number;
  paid_amount: number;
};

const PAYMENT_METHODS = [
  { value: "cash", label: "Cash" },
  { value: "upi", label: "UPI" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "card", label: "Card" },
  { value: "cheque", label: "Cheque" },
];

const ADMIN_ID = "b0000000-0000-0000-0000-000000000001";

function createIdempotencyKey() {
  return crypto.randomUUID();
}

export function CollectPaymentForm({ unpaidLedgers }: { unpaidLedgers: UnpaidLedgerOption[] }) {
  const [state, formAction, isPending] = useActionState<FeeActionState, FormData>(
    recordPayment,
    {}
  );
  const [idempotencyKey, setIdempotencyKey] = useState(createIdempotencyKey);

  async function submitWithFreshIdempotencyKey(formData: FormData) {
    formData.set("_idempotency_key", idempotencyKey);
    setIdempotencyKey(createIdempotencyKey());
    return formAction(formData);
  }

  return (
    <>
      {state.error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {state.error}
        </div>
      )}

      <form action={submitWithFreshIdempotencyKey} className="space-y-5">
        <input type="hidden" name="received_by" value={ADMIN_ID} />
        <input type="hidden" name="_idempotency_key" value={idempotencyKey} />

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Fee Entry <span className="text-red-500">*</span>
          </label>
          <select
            name="ledger_id"
            required
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          >
            <option value="">Select a fee entry...</option>
            {unpaidLedgers.map((ledger) => (
              <option key={ledger.id} value={ledger.id}>
                {ledger.student_name} - {ledger.fee_type} (
                {ledger.balance_due.toLocaleString("en-IN")} remaining)
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Amount (Rs) <span className="text-red-500">*</span>
          </label>
          <input
            type="number"
            name="amount"
            min="1"
            step="0.01"
            required
            placeholder="e.g. 25000"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          />
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Payment Method <span className="text-red-500">*</span>
          </label>
          <select
            name="payment_method"
            required
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          >
            <option value="">Select method...</option>
            {PAYMENT_METHODS.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-sm font-medium text-charcoal">
            Transaction Reference
          </label>
          <input
            type="text"
            name="transaction_ref"
            placeholder="e.g. UPI-REF-20240415-001"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none focus:ring-1 focus:ring-indigo-brand"
          />
          <p className="mt-1 text-xs text-gray-inst">
            Optional - UPI ref, cheque number, etc.
          </p>
        </div>

        <button
          type="submit"
          disabled={isPending}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-saffron px-4 py-2.5 text-sm font-semibold text-charcoal shadow transition-colors hover:bg-saffron/90 disabled:opacity-50"
        >
          <IndianRupee className="h-4 w-4" />
          {isPending ? "Processing..." : "Record Payment"}
        </button>
      </form>
    </>
  );
}
