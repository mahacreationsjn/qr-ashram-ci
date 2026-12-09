import type { Metadata } from "next";
import Link from "next/link";
import { PublicPageShell } from "@/components/landing";
import { PaymentTrustBlock } from "@/components/compliance/payment-trust-block";
import { COMPLIANCE_IDENTITY_LINE } from "@/lib/compliance";

export const metadata: Metadata = {
  title: "Pricing — QR-Ashram",
  description:
    "Transparent annual pricing for institutional governance. ₹180 per student per year.",
};

const plans = [
  {
    name: "Starter",
    limit: "Up to 300 students",
    price: "₹180",
    unit: "per student / year",
    minBilling: "300 students",
    example: "300 × ₹180 = ₹54,000 / year",
    features: [
      "Student Management",
      "Staff Management",
      "QR Attendance",
      "Fee Tracking",
      "Parent Communication",
      "Admin Dashboard",
      "Mobile App Access",
      "Base Analytics",
    ],
    cta: "Get Started",
    href: "/signup",
    highlighted: false,
  },
  {
    name: "Professional",
    limit: "Up to 1,000 students",
    price: "₹180",
    unit: "per student / year",
    minBilling: "1,000 students",
    example: "1,000 × ₹180 = ₹1,80,000 / year",
    features: [
      "Everything in Starter",
      "Multi-admin roles",
      "Advanced dashboards",
      "Operational analytics",
      "Priority support",
    ],
    cta: "Get Started",
    href: "/signup",
    highlighted: true,
  },
  {
    name: "Enterprise",
    limit: "1,000+ students",
    price: "Custom",
    unit: "",
    minBilling: null,
    example: null,
    features: [
      "Unlimited students",
      "Advanced governance systems",
      "Custom integrations",
      "Dedicated support",
    ],
    cta: "Contact Us",
    href: "/contact",
    highlighted: false,
  },
];

export default function PricingPage() {
  return (
    <PublicPageShell>
      {/* Header */}
      <div className="text-center">
        <span className="landing-kicker">Pricing</span>
        <h1 className="mt-6 text-4xl font-semibold tracking-[-0.04em] text-indigo-brand md:text-5xl">
          Transparent institutional pricing
        </h1>
        <p className="mx-auto mt-4 max-w-2xl text-lg leading-8 text-slate-tech">
          ₹15 per student per month, billed annually. One platform for students,
          staff, attendance, fees, and parent communication.
        </p>
        <p className="mx-auto mt-3 max-w-3xl text-sm font-medium text-charcoal">
          {COMPLIANCE_IDENTITY_LINE}
        </p>
      </div>

      {/* Plans */}
      <div className="mt-14 grid gap-8 md:grid-cols-3">
        {plans.map((plan) => (
          <div
            key={plan.name}
            className={`landing-card flex flex-col ${plan.highlighted
              ? "border-saffron bg-white ring-2 ring-saffron/30"
              : "bg-white/85"
              }`}
          >
            {plan.highlighted && (
              <span className="mb-4 inline-flex self-start rounded-full bg-saffron/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest text-saffron">
                Most Popular
              </span>
            )}
            <h2 className="text-xl font-semibold text-indigo-brand">
              {plan.name}
            </h2>
            <p className="mt-1 text-sm text-gray-inst">{plan.limit}</p>

            <div className="mt-6">
              <span className="text-3xl font-bold text-charcoal">
                {plan.price}
              </span>
              {plan.unit && (
                <span className="ml-1 text-sm text-gray-inst">{plan.unit}</span>
              )}
            </div>

            {plan.minBilling && (
              <p className="mt-2 text-xs text-gray-inst">
                Minimum billing: {plan.minBilling}
              </p>
            )}
            {plan.example && (
              <p className="mt-1 text-xs text-gray-inst">{plan.example}</p>
            )}

            <ul className="mt-6 flex-1 space-y-2.5">
              {plan.features.map((f) => (
                <li key={f} className="flex items-start gap-2 text-sm text-charcoal">
                  <span className="mt-0.5 text-saffron">✓</span>
                  {f}
                </li>
              ))}
            </ul>

            <Link
              href={plan.href}
              className={`mt-8 block rounded-full px-6 py-3 text-center text-sm font-semibold transition-colors ${plan.highlighted
                ? "bg-saffron text-white hover:bg-saffron/90"
                : "bg-indigo-brand text-white hover:bg-slate-tech"
                }`}
            >
              {plan.cta}
            </Link>
          </div>
        ))}
      </div>

      {/* Multi-School Network */}
      <div className="mt-14 landing-card bg-indigo-brand text-white">
        <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="text-xl font-semibold">
              Multi-School Network Plan
            </h2>
            <p className="mt-2 max-w-xl text-sm leading-7 text-white/80">
              For educational trusts, corporate school networks, and franchise
              school groups. Centralized oversight, cross-institution analytics,
              and policy control systems.
            </p>
          </div>
          <Link
            href="/contact"
            className="shrink-0 rounded-full bg-saffron px-7 py-3 text-center text-sm font-semibold text-white transition-colors hover:bg-saffron/90"
          >
            Contact Us
          </Link>
        </div>
      </div>

      {/* Institutional Setup Fee */}
      <div className="mt-10 landing-card bg-white/85">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <h3 className="text-lg font-semibold text-indigo-brand">
              Institutional Setup Fee
            </h3>
            <p className="mt-1 text-sm text-gray-inst">
              One-time onboarding fee covering school account provisioning,
              initial configuration, QR identity setup, staff onboarding
              assistance, and platform activation.
            </p>
          </div>
          <div className="text-right">
            <span className="text-3xl font-bold text-charcoal">₹2,999</span>
            <p className="text-xs text-gray-inst">one-time</p>
          </div>
        </div>
      </div>

      {/* Example Billing */}
      <div className="mt-10 landing-card bg-saffron/5 border-saffron/20">
        <h3 className="text-lg font-semibold text-indigo-brand">
          Example Billing
        </h3>
        <div className="mt-4 space-y-2 text-sm text-charcoal">
          <p>School with 250 students:</p>
          <p className="font-mono text-base">250 × ₹180 = ₹45,000 / year</p>
        </div>
      </div>

      {/* Pricing footnote */}
      <div className="mt-8 space-y-1 text-center text-xs text-gray-inst">
        <p>
          All prices are billed annually. Prices shown are exclusive of
          applicable taxes.
        </p>
        <p>GST: Not Applicable. Payment processing handled via secure gateway.</p>
      </div>

      <div className="mt-10">
        <PaymentTrustBlock title="Payment Trust & Checkout Disclosure" />
      </div>
    </PublicPageShell>
  );
}
