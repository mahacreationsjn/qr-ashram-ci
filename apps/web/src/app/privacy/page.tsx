import type { Metadata } from "next";
import Link from "next/link";
import {
  BUSINESS_ADDRESS,
  COMPLIANCE_IDENTITY_LINE,
  GRIEVANCE_EMAIL,
  GRIEVANCE_OFFICER,
  GRIEVANCE_RESPONSE_TIME,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
} from "@/lib/compliance";

export const metadata: Metadata = {
  title: "Privacy Policy — QR-Ashram",
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16 text-sm leading-relaxed text-gray-700">
      <Link href="/" className="mb-8 inline-block text-indigo-600 hover:underline">
        ← Back to Home
      </Link>

      <h1 className="mb-6 text-2xl font-semibold text-gray-900">Privacy Policy</h1>
      <p className="mb-2 text-xs text-gray-400">Last updated: 17 March 2026</p>
      <p className="text-sm font-medium text-charcoal">{COMPLIANCE_IDENTITY_LINE}</p>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">1. Who We Are</h2>
        <p>
          QR-Ashram is a product of Quantum Rishi, operated by SV Enterprises.
          SV Enterprises is the legal entity responsible for processing personal data on this
          platform.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">2. Data We Collect</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>School and administrator identity data</li>
          <li>Student records (profile, class, attendance, identifiers)</li>
          <li>Parent/guardian records and communication details</li>
          <li>Staff records and role access data</li>
          <li>Financial records related to school fee and subscription operations</li>
          <li>Operational logs, device metadata, and security event records</li>
        </ul>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">3. Why We Collect Data</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Provide and maintain school management SaaS services</li>
          <li>Authenticate users and enforce role-based access controls</li>
          <li>Run attendance, fee, parent communication, and reporting workflows</li>
          <li>Detect abuse, fraud, and unauthorized access</li>
          <li>Comply with contractual and legal obligations</li>
        </ul>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">4. Data Retention</h2>
        <p>
          Data is retained for as long as required to provide services, comply with legal
          obligations, resolve disputes, and enforce contracts. On account closure, customer data
          is scheduled for controlled deletion or anonymization unless legal retention applies.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">5. Data Deletion Requests</h2>
        <p>
          Institutions may request deletion by contacting support and completing account ownership
          verification. Individual data-subject deletion requests are routed through the school
          administrator and then executed by our operations team where legally permissible.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">6. Third-Party Processors</h2>
        <p>We use vetted infrastructure and service providers, including:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>Supabase for database, authentication, and storage services</li>
          <li>Vercel for web hosting and deployment</li>
          <li>PhonePe (when enabled) for payment processing</li>
        </ul>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">7. Security Practices</h2>
        <p>
          We apply encryption in transit, access control enforcement, role-based permissions,
          infrastructure hardening, and audit-logging controls to protect school data.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">8. Breach Handling</h2>
        <p>
          Suspected incidents are triaged under an internal incident response process.
          Affected institutions are notified with relevant impact and remediation details
          within legally required timelines.
        </p>
      </section>

      <section className="mt-8 space-y-4">
        <h2 className="text-lg font-medium text-gray-900">9. Contact and Grievance</h2>
        <p>
          Privacy and support contact: {SUPPORT_EMAIL}
          <br />
          Phone: {SUPPORT_PHONE}
          <br />
          Address: {BUSINESS_ADDRESS}
        </p>
        <p>
          Grievance Officer: {GRIEVANCE_OFFICER}
          <br />
          Grievance Email: {GRIEVANCE_EMAIL}
          <br />
          Response Time: {GRIEVANCE_RESPONSE_TIME}
        </p>
      </section>

      <footer className="mt-16 border-t pt-6 text-xs text-gray-400">
        {COMPLIANCE_IDENTITY_LINE}
      </footer>
    </main>
  );
}
