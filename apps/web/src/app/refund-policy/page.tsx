import type { Metadata } from "next";
import Link from "next/link";
import {
  BUSINESS_ADDRESS,
  COMPLIANCE_IDENTITY_LINE,
  GRIEVANCE_EMAIL,
  GRIEVANCE_OFFICER,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from "@/lib/compliance";

export const metadata: Metadata = {
  title: "Refund Policy — QR-Ashram",
};

export default function RefundPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16 text-sm leading-relaxed text-gray-700">
      <Link href="/" className="mb-8 inline-block text-indigo-600 hover:underline">
        ← Back to Home
      </Link>

      <h1 className="mb-6 text-2xl font-semibold text-gray-900">Refund Policy</h1>
      <p className="mb-2 text-xs text-gray-400">Last updated: 17 March 2026</p>
      <p className="text-sm font-medium text-charcoal">{COMPLIANCE_IDENTITY_LINE}</p>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">1. Operator</h2>
        <p>
          QR-Ashram is a product of Quantum Rishi, operated by SV Enterprises.
          This policy governs all payments collected by SV Enterprises for QR-Ashram subscriptions.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">2. Refund Eligibility</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Duplicate payment or accidental double charge</li>
          <li>Unauthorized transaction verified by payment audit</li>
          <li>Service failure where paid features are unavailable for a sustained period</li>
          <li>Valid cancellation cases as permitted in subscription terms</li>
        </ul>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">3. Non-Refundable Cases</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Partial usage after successful service delivery</li>
          <li>Plan downgrade requests after billing cycle activation</li>
          <li>Failure to use the service by customer choice</li>
          <li>Violation-based suspension or termination under Terms &amp; Conditions</li>
        </ul>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">4. Trial Period</h2>
        <p>
          QR-Ashram offers a free trial period. No payment is required during the trial and no
          refund situation arises for trial usage.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">5. Subscription Payments</h2>
        <p>
          Subscription fees are billed annually in advance. Once a subscription is activated
          and the billing period has begun, payments are generally non-refundable except in
          eligible cases described in this policy.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">6. Duplicate Payment Handling</h2>
        <p>
          Duplicate charges are prioritized. Verified duplicates are reversed to the original
          payment method after payment reconciliation checks.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">7. Service Failure Cases</h2>
        <p>
          If a critical service failure prevents subscribed usage, the case is investigated and
          may qualify for full or prorated refund credit based on outage impact and duration.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">8. Refund Timeline</h2>
        <p>
          Approved refunds are processed to the original payment method within 7-10 business days.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">9. How to Request a Refund</h2>
        <p>
          Send refund requests from the registered institution email to {SUPPORT_EMAIL} with
          school name, transaction reference, amount, and reason.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">10. Contact</h2>
        <p>
          Support Email: {SUPPORT_EMAIL}
          <br />
          Phone: {SUPPORT_PHONE}
          <br />
          Address: {BUSINESS_ADDRESS}
        </p>
        <p>
          Grievance Officer: {GRIEVANCE_OFFICER}
          <br />
          Grievance Email: {GRIEVANCE_EMAIL}
        </p>
      </section>

      <footer className="mt-16 border-t pt-6 text-xs text-gray-400">
        {COMPLIANCE_IDENTITY_LINE}
      </footer>
    </main>
  );
}
