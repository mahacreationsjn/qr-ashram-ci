import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { getLedgers } from "@/lib/data/fees";
import { CollectPaymentForm } from "./collect-payment-form";

export default async function CollectPaymentPage() {
  const ledgers = await getLedgers();
  const unpaidLedgers = ledgers.filter((ledger) => ledger.status !== "paid");

  return (
    <div className="mx-auto max-w-xl space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <Link
          href="/dashboard/fees"
          className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
        >
          <ArrowLeft className="h-5 w-5" />
        </Link>
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Collect Payment</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Record a fee payment against an outstanding ledger entry
          </p>
        </div>
      </div>

      <CollectPaymentForm unpaidLedgers={unpaidLedgers} />
    </div>
  );
}
