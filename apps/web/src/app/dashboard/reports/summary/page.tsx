import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReportFilterBar } from "../report-filter-bar";
import { requireAdvancedReportsAccess } from "../access";
import {
  buildAdvancedReportQuery,
  formatCurrency,
  formatDateRange,
  getAccessFailureReason,
  getDailyCollectionTrend,
  getFinancialSummary,
  getInstallmentStatusDistribution,
  getStudentOptions,
  getStudentLedger,
  parseAdvancedReportFilters,
} from "@/lib/data/advanced-reports";
import { BarChart, LineChart } from "@/components/charts";
import {
  ReportsSectionCard,
  ReportsSectionEmpty,
  ReportsSectionError,
  ReportsSectionSkeleton,
} from "../section-states";
import { SectionErrorBoundary } from "../section-error-boundary";

async function SummaryDailyCollectionTrendChartSection({
  filters,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
}) {
  const trend = await getDailyCollectionTrend(filters).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!trend) {
    return (
      <ReportsSectionError
        title="Daily Collection Trend"
        message="The daily collection trend is temporarily unavailable."
      />
    );
  }

  if (trend.chart.labels.length === 0) {
    return (
      <ReportsSectionEmpty
        title="Daily Collection Trend"
        message="No daily collection trend data found for the selected filters."
      />
    );
  }

  return (
    <ReportsSectionCard title="Daily Collection Trend">
      <div className="px-6 py-5">
        <LineChart labels={trend.chart.labels} values={trend.chart.values} />
      </div>
    </ReportsSectionCard>
  );
}

async function SummaryInstallmentStatusDistributionChartSection({
  filters,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
}) {
  const distribution = await getInstallmentStatusDistribution(filters).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!distribution) {
    return (
      <ReportsSectionError
        title="Installment Status Distribution"
        message="The installment status distribution is temporarily unavailable."
      />
    );
  }

  if (distribution.totalCount === 0) {
    return (
      <ReportsSectionEmpty
        title="Installment Status Distribution"
        message="No installment status distribution data found for the selected filters."
      />
    );
  }

  return (
    <ReportsSectionCard title="Installment Status Distribution">
      <div className="px-6 py-5">
        <BarChart labels={distribution.chart.labels} values={distribution.chart.values} />
      </div>
    </ReportsSectionCard>
  );
}

async function SummaryKpiSection({
  filters,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
}) {
  const summary = await getFinancialSummary(filters).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!summary) {
    return (
      <ReportsSectionError
        title="KPI Overview"
        message="The KPI overview section is temporarily unavailable."
      />
    );
  }

  const kpis = [
    {
      label: "Total Fees",
      value: formatCurrency(summary.total_base_amount),
      tone: "border-gray-200 bg-white text-charcoal",
    },
    {
      label: "Total Collected",
      value: formatCurrency(summary.total_collected),
      tone: "border-emerald-200 bg-emerald-50 text-emerald-700",
    },
    {
      label: "Outstanding",
      value: formatCurrency(summary.total_outstanding),
      tone: "border-red-200 bg-red-50 text-red-700",
    },
    {
      label: "Discounts",
      value: formatCurrency(summary.total_discounts),
      tone: "border-amber-200 bg-amber-50 text-amber-700",
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {kpis.map((item) => (
        <div key={item.label} className={`rounded-xl border p-4 text-center shadow-sm ${item.tone}`}>
          <p className="text-2xl font-bold">{item.value}</p>
          <p className="text-xs">{item.label}</p>
        </div>
      ))}
    </div>
  );
}

async function SummaryFinancialTableSection({
  filters,
  studentLabel,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
  studentLabel?: string;
}) {
  const summary = await getFinancialSummary(filters).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!summary) {
    return (
      <ReportsSectionError
        title="Financial Summary"
        message="The financial summary section is temporarily unavailable."
      />
    );
  }

  return (
    <ReportsSectionCard title="Financial Summary">
      <table className="w-full text-left text-sm">
        <tbody className="divide-y divide-gray-100">
          <tr>
            <th className="w-1/2 bg-gray-50 px-6 py-3 font-medium text-charcoal">Tenant Id</th>
            <td className="px-6 py-3 text-charcoal">{summary.tenant_id}</td>
          </tr>
          <tr>
            <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Total Fees</th>
            <td className="px-6 py-3 text-charcoal">{summary.total_fees}</td>
          </tr>
          <tr>
            <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Total Base Amount</th>
            <td className="px-6 py-3 text-charcoal">{formatCurrency(summary.total_base_amount)}</td>
          </tr>
          <tr>
            <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Total Collected</th>
            <td className="px-6 py-3 text-charcoal">{formatCurrency(summary.total_collected)}</td>
          </tr>
          <tr>
            <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Total Outstanding</th>
            <td className="px-6 py-3 text-charcoal">{formatCurrency(summary.total_outstanding)}</td>
          </tr>
          <tr>
            <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Fixed Discounts</th>
            <td className="px-6 py-3 text-charcoal">{formatCurrency(summary.total_fixed_discounts)}</td>
          </tr>
          <tr>
            <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Percentage Discounts</th>
            <td className="px-6 py-3 text-charcoal">{formatCurrency(summary.total_percentage_discounts)}</td>
          </tr>
          {studentLabel && (
            <tr>
              <th className="bg-gray-50 px-6 py-3 font-medium text-charcoal">Selected Student</th>
              <td className="px-6 py-3 text-charcoal">{studentLabel}</td>
            </tr>
          )}
        </tbody>
      </table>
    </ReportsSectionCard>
  );
}

async function StudentLedgerSection({
  studentId,
}: {
  studentId?: string;
}) {
  if (!studentId) return null;

  const studentLedger = await getStudentLedger(studentId).catch((error) => {
    if ((error as { code?: string })?.code === "PGRST116") return null;
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return false as const;
  });

  if (studentLedger === false) {
    return (
      <ReportsSectionError
        title="Student Ledger"
        message="The student ledger section is temporarily unavailable."
      />
    );
  }

  if (!studentLedger) {
    return (
      <ReportsSectionCard title="Student Ledger">
        <div className="px-6 py-8 text-sm text-gray-inst">No student ledger data found for the selected student.</div>
      </ReportsSectionCard>
    );
  }

  const ledgerSections = [
    {
      heading: "Student",
      rows: [
        { label: "Full Name", value: studentLedger.full_name },
        { label: "Student Id", value: studentLedger.student_id },
      ],
    },
    {
      heading: "Fees",
      rows: [
        { label: "Fee Count", value: String(studentLedger.fee_count) },
        { label: "Total Fee Amount", value: formatCurrency(studentLedger.total_fee_amount) },
        { label: "Total Paid", value: formatCurrency(studentLedger.total_paid_amount) },
        { label: "Outstanding", value: formatCurrency(studentLedger.total_outstanding) },
      ],
    },
    {
      heading: "Installments",
      rows: [
        { label: "Installment Count", value: String(studentLedger.installment_count) },
        { label: "Paid Installments", value: formatCurrency(studentLedger.paid_installments_amount) },
        { label: "Outstanding Installments", value: formatCurrency(studentLedger.outstanding_installments_amount) },
      ],
    },
    {
      heading: "Transactions",
      rows: [
        { label: "Transaction Count", value: String(studentLedger.transaction_count) },
        { label: "Total Payments", value: formatCurrency(studentLedger.total_payments) },
        { label: "Total Refunds", value: formatCurrency(studentLedger.total_refunds) },
      ],
    },
    {
      heading: "Allocations",
      rows: [
        { label: "Allocation Count", value: String(studentLedger.allocation_count) },
      ],
    },
    {
      heading: "Activity",
      rows: [
        { label: "Last Fee Update", value: studentLedger.last_fee_update ?? "—" },
        { label: "Last Transaction", value: studentLedger.last_transaction_date ?? "—" },
      ],
    },
  ];

  return (
    <ReportsSectionCard title="Student Ledger">
      <div className="divide-y divide-gray-100">
        {ledgerSections.map((section) => (
          <div key={section.heading}>
            <div className="bg-gray-50 px-6 py-2 text-xs font-semibold uppercase tracking-wider text-gray-inst">
              {section.heading}
            </div>
            <table className="w-full text-left text-sm">
              <tbody className="divide-y divide-gray-100">
                {section.rows.map((row) => (
                  <tr key={row.label}>
                    <th className="w-1/2 px-6 py-3 font-medium text-charcoal">{row.label}</th>
                    <td className="px-6 py-3 text-charcoal">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </ReportsSectionCard>
  );
}

export default async function ReportsSummaryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdvancedReportsAccess();

  const filters = parseAdvancedReportFilters(await searchParams);
  const exportParams = new URLSearchParams({ type: "summary" });
  if (filters.startDate) exportParams.set("startDate", filters.startDate);
  if (filters.endDate) exportParams.set("endDate", filters.endDate);
  if (filters.studentId) exportParams.set("studentId", filters.studentId);

  const studentOptions = await getStudentOptions().catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    throw error;
  });

  const studentLabel = studentOptions.find((option) => option.id === filters.studentId)?.fullName;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/reports" className="rounded-lg p-2 text-gray-inst hover:bg-gray-100">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-charcoal">Reports Summary</h1>
            <p className="mt-1 text-sm text-gray-inst">
              {formatDateRange(filters.startDate, filters.endDate)}
              {studentLabel ? ` · ${studentLabel}` : ""}
            </p>
          </div>
        </div>
        <a
          href={`/api/reports/export?${exportParams.toString()}`}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm text-charcoal shadow-sm transition-colors hover:bg-gray-50"
        >
          <Download className="h-4 w-4" /> Export CSV
        </a>
      </div>

      <ReportFilterBar
        startDate={filters.startDate}
        endDate={filters.endDate}
        studentId={filters.studentId}
        showStudentId
        studentOptions={studentOptions}
      />

      <SectionErrorBoundary fallback={<ReportsSectionError title="KPI Overview" message="The KPI overview section failed to render." />}>
        <Suspense fallback={<ReportsSectionSkeleton title="KPI Overview" rows={2} />}>
          <SummaryKpiSection filters={filters} />
        </Suspense>
      </SectionErrorBoundary>

      <div className="grid gap-6 xl:grid-cols-2">
        <SectionErrorBoundary fallback={<ReportsSectionError title="Daily Collection Trend" message="The daily collection trend section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Daily Collection Trend" chart />}>
            <SummaryDailyCollectionTrendChartSection filters={filters} />
          </Suspense>
        </SectionErrorBoundary>
        <SectionErrorBoundary fallback={<ReportsSectionError title="Installment Status Distribution" message="The installment status distribution section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Installment Status Distribution" chart />}>
            <SummaryInstallmentStatusDistributionChartSection filters={filters} />
          </Suspense>
        </SectionErrorBoundary>
      </div>

      <SectionErrorBoundary fallback={<ReportsSectionError title="Financial Summary" message="The financial summary section failed to render." />}>
        <Suspense fallback={<ReportsSectionSkeleton title="Financial Summary" rows={6} />}>
          <SummaryFinancialTableSection filters={filters} studentLabel={studentLabel} />
        </Suspense>
      </SectionErrorBoundary>

      {filters.studentId && (
        <SectionErrorBoundary fallback={<ReportsSectionError title="Student Ledger" message="The student ledger section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Student Ledger" rows={10} />}>
            <StudentLedgerSection studentId={filters.studentId} />
          </Suspense>
        </SectionErrorBoundary>
      )}

      <div className="text-sm text-gray-inst">
        Drill down from an installment row by opening
        {" "}
        <Link href={`/dashboard/reports/installments${buildAdvancedReportQuery(filters)}`} className="font-medium text-indigo-brand hover:underline">
          installments
        </Link>
        {" "}
        with the same filters.
      </div>
    </div>
  );
}
