import { getBillingData } from "./actions";
import { BillingClient } from "./billing-client";
import { PaymentTrustBlock } from "@/components/compliance/payment-trust-block";
import { COMPLIANCE_IDENTITY_LINE } from "@/lib/compliance";

export default async function BillingPage() {
  const data = await getBillingData();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-indigo-brand">
          Billing &amp; Subscription
        </h1>
        <p className="mt-1 text-sm text-gray-inst">
          Manage your plan, view payment history, and upgrade your subscription.
        </p>
        <p className="mt-2 text-sm font-medium text-charcoal">
          {COMPLIANCE_IDENTITY_LINE}
        </p>
      </div>

      <PaymentTrustBlock title="Merchant & Payment Disclosure" />

      <BillingClient data={data} />
    </div>
  );
}
