"use client";

import { useActionState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { applyDiscount, type FeeDiscountActionState } from "../actions";

export function ApplyDiscountForm({ ledgerId }: { ledgerId: string }) {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [state, formAction, isPending] = useActionState<FeeDiscountActionState, FormData>(
    applyDiscount,
    {}
  );

  useEffect(() => {
    if (state.success) {
      formRef.current?.reset();
      router.refresh();
    }
  }, [router, state.success]);

  return (
    <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-6 py-4">
        <h2 className="text-lg font-semibold text-charcoal">Apply Discount</h2>
        <p className="text-sm text-gray-inst">Submit a percentage or fixed discount through the finance API.</p>
      </div>
      <form ref={formRef} action={formAction} className="space-y-4 px-6 py-5">
        <input type="hidden" name="ledger_id" value={ledgerId} />

        <div className="space-y-1.5">
          <label htmlFor="discount-type" className="text-sm font-medium text-charcoal">
            Discount type
          </label>
          <select
            id="discount-type"
            name="type"
            defaultValue="percentage"
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
          >
            <option value="percentage">Percentage (%)</option>
            <option value="fixed">Fixed amount</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="discount-value" className="text-sm font-medium text-charcoal">
            Value
          </label>
          <input
            id="discount-value"
            name="value"
            type="number"
            min="0"
            step="0.01"
            required
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
            placeholder="Enter discount value"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="discount-reason" className="text-sm font-medium text-charcoal">
            Reason
          </label>
          <textarea
            id="discount-reason"
            name="reason"
            rows={3}
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-charcoal focus:border-indigo-brand focus:outline-none"
            placeholder="Optional reason for the discount"
          />
        </div>

        <button
          type="submit"
          disabled={isPending}
          className="inline-flex items-center justify-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-brand/90 disabled:opacity-50"
        >
          {isPending ? "Applying..." : "Apply Discount"}
        </button>

        {state.error && <p className="text-sm text-red-600">{state.error}</p>}
      </form>
    </div>
  );
}