"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { removeDiscount, type FeeDiscountActionState } from "../actions";

export function RemoveDiscountButton({
  ledgerId,
  discountId,
}: {
  ledgerId: string;
  discountId: string;
}) {
  const router = useRouter();
  const [state, formAction, isPending] = useActionState<FeeDiscountActionState, FormData>(
    removeDiscount,
    {}
  );

  useEffect(() => {
    if (state.success) {
      router.refresh();
    }
  }, [router, state.success]);

  return (
    <form action={formAction} className="flex flex-col items-end gap-2">
      <input type="hidden" name="ledger_id" value={ledgerId} />
      <input type="hidden" name="discount_id" value={discountId} />
      <button
        type="submit"
        disabled={isPending}
        className="rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50"
      >
        {isPending ? "Removing..." : "Remove"}
      </button>
      {state.error && <p className="max-w-48 text-right text-xs text-red-600">{state.error}</p>}
    </form>
  );
}