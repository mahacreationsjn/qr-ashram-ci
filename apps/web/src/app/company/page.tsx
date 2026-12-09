import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/landing";
import { BUSINESS_ADDRESS, COMPLIANCE_IDENTITY_LINE } from "@/lib/compliance";

export const metadata: Metadata = {
  title: "Company — QR-Ashram",
  description: "About Quantum Rishi and the QR-Ashram institutional governance platform.",
};

export default function CompanyPage() {
  return (
    <PublicPageShell>
      <div className="mx-auto max-w-3xl">
        <span className="landing-kicker">Company</span>
        <h1 className="mt-6 text-3xl font-semibold tracking-[-0.03em] text-indigo-brand md:text-4xl">
          About QR-Ashram
        </h1>
        <p className="mt-4 text-lg leading-8 text-slate-tech">
          A governance-grade institutional platform built for the operational
          reality of Indian schools.
        </p>
        <p className="mt-3 text-sm font-medium text-charcoal">
          {COMPLIANCE_IDENTITY_LINE}
        </p>

        <div className="mt-10 space-y-8 text-sm leading-7 text-charcoal">
          <section>
            <h2 className="text-lg font-semibold text-indigo-brand">
              Mission
            </h2>
            <p className="mt-3">
              QR-Ashram exists to bring structured digital governance to K-12
              schools across India — particularly Tier-2 and Tier-3 institutions
              that need operational discipline without the cost and complexity of
              legacy ERP systems.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-indigo-brand">
              Platform Vision
            </h2>
            <p className="mt-3">
              We believe school governance should start with a disciplined
              operating core — identity, attendance, fees, communication — and
              expand through governed capability layers rather than feature
              sprawl. QR-Ashram is designed as a platform spine that grows with
              the institution.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-indigo-brand">
              Institutional Governance Philosophy
            </h2>
            <p className="mt-3">
              Every feature in QR-Ashram is built with accountability in mind.
              Role-based access control, audit trails, tenant isolation, and
              data ownership principles are foundational — not afterthoughts.
              Schools trust us with sensitive student and staff data, and we
              treat that trust as a governance obligation.
            </p>
          </section>

          <section>
            <h2 className="text-lg font-semibold text-indigo-brand">
              Organisation
            </h2>
            <p className="mt-3">
              QR-Ashram is a product of Quantum Rishi and is operated by
              SV Enterprises, India. The legal billing and payment receiving
              entity for QR-Ashram is SV Enterprises.
            </p>
            <p className="mt-3">
              Registered business address: {BUSINESS_ADDRESS}
            </p>
          </section>

          <section className="mt-8 landing-card bg-indigo-brand text-white">
            <h2 className="text-lg font-semibold">Ready to get started?</h2>
            <p className="mt-2 text-sm text-white/80">
              View our pricing or create your institutional account to begin.
            </p>
            <div className="mt-4 flex gap-3">
              <Link
                href="/pricing"
                className="rounded-full bg-saffron px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-saffron/90"
              >
                View Pricing
              </Link>
              <Link
                href="/signup"
                className="rounded-full border border-white/30 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-white/10"
              >
                Create School
              </Link>
            </div>
          </section>
        </div>
      </div>
    </PublicPageShell>
  );
}
