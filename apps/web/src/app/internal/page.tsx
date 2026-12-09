import Link from "next/link";
import { BarChart3, Wand2, LifeBuoy, IndianRupee, Users, Flag, ArrowRight } from "lucide-react";

const CARDS = [
  {
    title: "Analytics",
    description: "View read-only platform metrics: active tenants, recent sign-ups, fee collection totals, and attendance rates.",
    href: "/internal/analytics",
    icon: BarChart3,
    color: "border-indigo-200 bg-indigo-50",
    iconColor: "text-indigo-600",
  },
  {
    title: "Onboarding Wizard",
    description: "Step-through wizard to configure a new school: profile, subscription plan, default classes, and first admin user.",
    href: "/internal/onboarding",
    icon: Wand2,
    color: "border-amber-200 bg-amber-50",
    iconColor: "text-amber-600",
  },
  {
    title: "Support Tickets",
    description: "Submit and track internal support requests. Linked to the audit log for full traceability.",
    href: "/internal/support",
    icon: LifeBuoy,
    color: "border-emerald-200 bg-emerald-50",
    iconColor: "text-emerald-600",
  },
  {
    title: "Payments",
    description: "View billing reconciliation runs, unresolved issues, and replay failed webhooks.",
    href: "/internal/payments",
    icon: IndianRupee,
    color: "border-saffron/30 bg-saffron/10",
    iconColor: "text-saffron",
  },
  {
    title: "CRM & Leads",
    description: "School leads pipeline with CRM notes. Track trial-to-active conversion.",
    href: "/internal/crm",
    icon: Users,
    color: "border-blue-200 bg-blue-50",
    iconColor: "text-blue-600",
  },
  {
    title: "Feature Flags",
    description: "View and toggle per-tenant feature flags. Controls maintenance mode and rollout gates.",
    href: "/internal/flags",
    icon: Flag,
    color: "border-violet-200 bg-violet-50",
    iconColor: "text-violet-600",
  },
];

export default function InternalConsolePage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-charcoal">Internal Console</h1>
        <p className="mt-1 text-sm text-slate-500">
          Operator tools for platform administration. All actions are audited.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {CARDS.map(({ title, description, href, icon: Icon, color, iconColor }) => (
          <Link
            key={href}
            href={href}
            className={`group flex flex-col gap-4 rounded-xl border p-6 transition-shadow hover:shadow-md ${color}`}
          >
            <Icon className={`h-7 w-7 ${iconColor}`} />
            <div className="flex-1">
              <h2 className="font-semibold text-charcoal">{title}</h2>
              <p className="mt-1 text-sm text-slate-600">{description}</p>
            </div>
            <ArrowRight className="h-4 w-4 self-end text-slate-400 transition-transform group-hover:translate-x-1" />
          </Link>
        ))}
      </div>
    </div>
  );
}
