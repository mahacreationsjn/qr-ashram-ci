"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { cancelFeeLedger, type FeeActionState } from "../actions";

export function CancelFeeButton({ ledgerId }: { ledgerId: string }) {
	const router = useRouter();
	const [state, formAction, isPending] = useActionState<FeeActionState, FormData>(
		cancelFeeLedger,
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
			<button
				type="submit"
				disabled={isPending}
				className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-sm font-medium text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50"
			>
				{isPending ? "Cancelling..." : "Cancel Fee"}
			</button>
			{state.error && <p className="text-xs text-red-600">{state.error}</p>}
		</form>
	);
}