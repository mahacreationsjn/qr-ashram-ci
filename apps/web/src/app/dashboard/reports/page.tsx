import Link from "next/link";
import {
  ClipboardCheck,
  IndianRupee,
  GraduationCap,
  MessageSquare,
  CalendarDays,
  ListOrdered,
  ArrowRight,
} from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { checkAccess, hasPermission } from "@/lib/rbac";
import { isFeatureEnabled } from "@/lib/feature-flags";

const STANDARD_REPORT_CARDS = [
  {
    title: "Attendance Report",
    description:
      "Class-wise attendance rates, session history, and absentee tracking.",
    href: "/dashboard/reports/attendance",
    icon: ClipboardCheck,
    color: "bg-emerald-50 border-emerald-200 text-emerald-700",
    iconColor: "text-emerald-600",
  },
  {
    title: "Fee Collection Report",
    description:
      "Collection totals, payment method breakdown, and overdue visibility.",
    href: "/dashboard/reports/fees",
    icon: IndianRupee,
    color: "bg-saffron/10 border-saffron/30 text-saffron",
    iconColor: "text-saffron",
  },
  {
    title: "Student Enrollment Report",
    description:
      "Enrollment counts, class distribution, and status summary.",
    href: "/dashboard/reports/enrollment",
    icon: GraduationCap,
    color: "bg-indigo-50 border-indigo-200 text-indigo-700",
    iconColor: "text-indigo-600",
  },
  {
    title: "Communication Log",
    description:
      "Sent messages, delivery outcomes, and recent communication activity.",
    href: "/dashboard/reports/communications",
    icon: MessageSquare,
    color: "bg-blue-50 border-blue-200 text-blue-700",
    iconColor: "text-blue-600",
  },
];

const ADVANCED_REPORT_CARDS = [
  {
    title: "Summary",
    description:
      "Tenant-level fee summary with optional student ledger drilldown.",
    href: "/dashboard/reports/summary",
    icon: IndianRupee,
    color: "bg-saffron/10 border-saffron/30 text-saffron",
    iconColor: "text-saffron",
  },
  {
    title: "Daily Collection",
    description:
      "Read-only daily collection rows by payment method and net collected amount.",
    href: "/dashboard/reports/daily-collection",
    icon: CalendarDays,
    color: "bg-blue-50 border-blue-200 text-blue-700",
    iconColor: "text-blue-600",
  },
  {
    title: "Installments",
    description:
      "Installment-level due, paid, and outstanding balances with student filter support.",
    href: "/dashboard/reports/installments",
    icon: ListOrdered,
    color: "bg-emerald-50 border-emerald-200 text-emerald-700",
    iconColor: "text-emerald-600",
  },
];

function ReportSection({
  title,
  description,
  cards,
}: {
  title: string;
  description: string;
  cards: Array<{
    title: string;
    description: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    color: string;
    iconColor: string;
  }>;
}) {
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-charcoal">{title}</h2>
        <p className="mt-1 text-sm text-gray-inst">{description}</p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((card) => {
          const Icon = card.icon;
          return (
            <Link
              key={card.href}
              href={card.href}
              className={`group rounded-xl border p-6 shadow-sm transition-shadow hover:shadow-md ${card.color}`}
            >
              <div className="flex items-start justify-between">
                <Icon className={`h-8 w-8 ${card.iconColor}`} />
                <ArrowRight className="h-5 w-5 opacity-0 transition-opacity group-hover:opacity-100" />
              </div>
              <h3 className="mt-4 text-lg font-semibold text-charcoal">
                {card.title}
              </h3>
              <p className="mt-1 text-sm text-gray-inst">
                {card.description}
              </p>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

export default async function ReportsPage() {
  const access = await checkAccess("school_admin", "teacher");
  if ("error" in access) {
    if (access.error === "Not authenticated.") {
      redirect("/login");
    }
    notFound();
  }

  const role = access.ctx.role;
  // Show only the reports this role may open (fee reports are admin-only).
  const standardCards = STANDARD_REPORT_CARDS.filter((card) => hasPermission(role, card.href));
  const canSeeFinancialReports = ADVANCED_REPORT_CARDS.every((card) => hasPermission(role, card.href));

  const advancedReportsEnabled = await isFeatureEnabled(
    access.ctx.tenantId,
    "advanced_reports"
  );

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-charcoal">Reports</h1>
        <p className="mt-1 text-sm text-gray-inst">
          Operational reporting hub with standard analytics and advanced financial views
        </p>
      </div>

      <ReportSection
        title="Standard Reports"
        description="General operational reports already available across attendance, fees, enrollment, and communications."
        cards={standardCards}
      />

      {!canSeeFinancialReports ? null : advancedReportsEnabled ? (
        <ReportSection
          title="Advanced Financial Reports"
          description="Audited financial reporting surfaces backed by server-side views and controlled exports."
          cards={ADVANCED_REPORT_CARDS}
        />
      ) : (
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold text-charcoal">Advanced Financial Reports</h2>
            <p className="mt-1 text-sm text-gray-inst">
              These reports are feature-flagged and will appear here when `advanced_reports` is enabled for this tenant.
            </p>
          </div>
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-6 py-8 text-sm text-gray-inst">
            Advanced financial reports are currently unavailable for this tenant.
          </div>
        </section>
      )}
    </div>
  );
}
