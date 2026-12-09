import type { Metadata } from "next";
import { PublicPageShell } from "@/components/landing";
import {
  BUSINESS_ADDRESS,
  COMPLIANCE_IDENTITY_LINE,
  GRIEVANCE_EMAIL,
  GRIEVANCE_OFFICER,
  GRIEVANCE_RESPONSE_TIME,
  SUPPORT_EMAIL,
  SUPPORT_PHONE,
  SUPPORT_RESPONSE_TIME,
} from "@/lib/compliance";

export const metadata: Metadata = {
  title: "Contact — QR-Ashram",
  description: "Get in touch with QR-Ashram for institutional queries, support, and enterprise enquiries.",
};

const contacts = [
  {
    label: "Support Email",
    value: SUPPORT_EMAIL,
    href: `mailto:${SUPPORT_EMAIL}`,
  },
  {
    label: "Billing & Payments",
    value: SUPPORT_EMAIL,
    href: `mailto:${SUPPORT_EMAIL}`,
  },
  {
    label: "Phone",
    value: SUPPORT_PHONE,
    href: "tel:+919700675560",
  },
];

export default function ContactPage() {
  return (
    <PublicPageShell>
      <div className="mx-auto max-w-3xl">
        <span className="landing-kicker">Contact</span>
        <h1 className="mt-6 text-3xl font-semibold tracking-[-0.03em] text-indigo-brand md:text-4xl">
          Get in Touch
        </h1>
        <p className="mt-4 text-lg leading-8 text-slate-tech">
          For institutional enquiries, billing support, enterprise plans, or
          partnership discussions.
        </p>
        <p className="mt-3 text-sm font-medium text-charcoal">
          {COMPLIANCE_IDENTITY_LINE}
        </p>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {contacts.map((c) => (
            <div key={c.label} className="landing-card bg-white/85">
              <p className="text-xs font-semibold uppercase tracking-widest text-saffron">
                {c.label}
              </p>
              <a
                href={c.href}
                className="mt-3 block text-sm font-medium text-indigo-brand underline"
              >
                {c.value}
              </a>
            </div>
          ))}
        </div>

        <div className="mt-10 landing-card bg-white/85">
          <h2 className="text-lg font-semibold text-indigo-brand">
            Office Address
          </h2>
          <p className="mt-3 text-sm leading-7 text-charcoal">
            {BUSINESS_ADDRESS}
          </p>

          <h3 className="mt-6 text-sm font-semibold text-indigo-brand">
            Business Hours
          </h3>
          <p className="mt-2 text-sm text-charcoal">
            Monday – Friday: 9:00 AM – 6:00 PM IST
            <br />
            Saturday: 10:00 AM – 2:00 PM IST
            <br />
            Sunday: Closed
          </p>

          <h3 className="mt-6 text-sm font-semibold text-indigo-brand">
            Grievance Officer
          </h3>
          <p className="mt-2 text-sm text-charcoal">
            {GRIEVANCE_OFFICER}
            <br />
            Email: {GRIEVANCE_EMAIL}
            <br />
            Response time: {GRIEVANCE_RESPONSE_TIME}
          </p>

          <h3 className="mt-6 text-sm font-semibold text-indigo-brand">
            Response Commitment
          </h3>
          <p className="mt-2 text-sm text-charcoal">
            General support response: {SUPPORT_RESPONSE_TIME}
          </p>
        </div>
      </div>
    </PublicPageShell>
  );
}
