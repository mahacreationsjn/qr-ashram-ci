import {
  BILLING_DESCRIPTOR,
  BUSINESS_ADDRESS,
  GRIEVANCE_EMAIL,
  GRIEVANCE_OFFICER,
  LEGAL_ENTITY,
  REFUND_SUMMARY,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from "@/lib/compliance";

export function PaymentTrustBlock({
  title = "Payment Trust & Merchant Details",
}: {
  title?: string;
}) {
  return (
    <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-6">
      <h2 className="text-lg font-semibold text-emerald-900">{title}</h2>
      <p className="mt-2 text-sm text-emerald-900/80">
        Payments are securely processed for subscription access to QR-Ashram.
      </p>

      <dl className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Merchant Name
          </dt>
          <dd className="mt-1 text-sm text-charcoal">{LEGAL_ENTITY}</dd>
        </div>

        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Billing Descriptor
          </dt>
          <dd className="mt-1 text-sm text-charcoal">{BILLING_DESCRIPTOR}</dd>
        </div>

        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Support Email
          </dt>
          <dd className="mt-1 text-sm text-charcoal">{SUPPORT_EMAIL}</dd>
        </div>

        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Phone Number
          </dt>
          <dd className="mt-1 text-sm text-charcoal">{SUPPORT_PHONE}</dd>
        </div>

        <div className="sm:col-span-2">
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Registered Address
          </dt>
          <dd className="mt-1 text-sm text-charcoal">{BUSINESS_ADDRESS}</dd>
        </div>

        <div className="sm:col-span-2">
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Refund Summary
          </dt>
          <dd className="mt-1 text-sm text-charcoal">{REFUND_SUMMARY}</dd>
        </div>

        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            GST Status
          </dt>
          <dd className="mt-1 text-sm text-charcoal">GST not applicable to SV Enterprises at present.</dd>
        </div>

        <div>
          <dt className="text-xs font-semibold uppercase tracking-widest text-emerald-800">
            Grievance Officer
          </dt>
          <dd className="mt-1 text-sm text-charcoal">
            {GRIEVANCE_OFFICER} ({GRIEVANCE_EMAIL})
          </dd>
        </div>
      </dl>
    </section>
  );
}
