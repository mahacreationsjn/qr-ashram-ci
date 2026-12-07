import Link from "next/link";
import { ArrowLeft, ArrowUp, ArrowDown, ArrowUpDown, Download } from "lucide-react";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReportFilterBar } from "../report-filter-bar";
import { requireAdvancedReportsAccess } from "../access";
import {
  buildAdvancedReportQuery,
  buildQueryString,
  formatCurrency,
  formatDateRange,
  getAccessFailureReason,
  getInstallmentStatusDistribution,
  getInstallmentsPage,
  getStudentOptions,
  parseAdvancedReportFilters,
  parseInstallmentsTableState,
  toggleSortDirection,
} from "@/lib/data/advanced-reports";
import { ReportsPaginationControls } from "../pagination-controls";
import { InstallmentDrilldownRow } from "./drilldown-row";
import {
  ReportsSectionCard,
  ReportsSectionEmpty,
  ReportsSectionError,
  ReportsSectionSkeleton,
} from "../section-states";
import { SectionErrorBoundary } from "../section-error-boundary";

const STATUS_CHIP_COLORS: Record<string, string> = {
  paid: "bg-emerald-100 text-emerald-800",
  partial: "bg-amber-100 text-amber-800",
  overdue: "bg-red-100 text-red-800",
  pending: "bg-slate-100 text-slate-700",
  due: "bg-blue-100 text-blue-800",
};

async function InstallmentStatusDistributionSection({
  filters,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
}) {
  const result = await getInstallmentStatusDistribution(filters).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!result) {
    return (
      <ReportsSectionError
        title="Installment Status Distribution"
        message="The installment status chart is temporarily unavailable."
      />
    );
  }

  if (result.totalCount === 0) {
    return (
      <ReportsSectionEmpty
        title="Installment Status Distribution"
        message="No installment status data found for the selected filters."
      />
    );
  }

  return (
    <ReportsSectionCard title="Installment Status Distribution">
      <div className="space-y-4 px-6 py-5">
        {result.items.map((item) => (
          <div key={item.status} className="space-y-1">
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="font-medium capitalize text-charcoal">{item.status}</span>
              <span className="text-gray-inst">{item.count} · {item.percent}%</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-gray-100">
              <div
                className={`h-full rounded-full ${item.status === "paid"
                  ? "bg-emerald-500"
                  : item.status === "partial"
                    ? "bg-amber-500"
                    : item.status === "overdue"
                      ? "bg-red-500"
                      : item.status === "due"
                        ? "bg-blue-500"
                        : "bg-slate-500"}`}
                style={{ width: `${item.percent}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </ReportsSectionCard>
  );
}

async function InstallmentsTableSection({
  filters,
  tableState,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
  tableState: ReturnType<typeof parseInstallmentsTableState>;
}) {
  const page = await getInstallmentsPage(filters, tableState).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!page) {
    return (
      <ReportsSectionError
        title="Installment Rows"
        message="The installments table is temporarily unavailable."
      />
    );
  }

  const resolvedPage = page;

  function sortHref(nextSort: typeof resolvedPage.sort) {
    return `/dashboard/reports/installments${buildQueryString({
      startDate: filters.startDate,
      endDate: filters.endDate,
      studentId: filters.studentId,
      sort: nextSort,
      order: toggleSortDirection(resolvedPage.sort, resolvedPage.order, nextSort),
      page: 1,
    })}`;
  }

  function SortIcon({ col }: { col: typeof resolvedPage.sort }) {
    if (resolvedPage.sort !== col) return <ArrowUpDown className="inline ml-1 h-3 w-3 opacity-40" />;
    return resolvedPage.order === "asc"
      ? <ArrowUp className="inline ml-1 h-3 w-3" />
      : <ArrowDown className="inline ml-1 h-3 w-3" />;
  }

  return (
    <ReportsSectionCard title="Installment Rows">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
          <tr>
            <th className="px-6 py-3"><Link href={sortHref("due_date")} className={`hover:text-charcoal ${resolvedPage.sort === "due_date" ? "text-charcoal" : ""}`}>Due Date<SortIcon col="due_date" /></Link></th>
            <th className="px-6 py-3">Student Id</th>
            <th className="px-6 py-3">Ledger Id</th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("sequence")} className={`hover:text-charcoal ${resolvedPage.sort === "sequence" ? "text-charcoal" : ""}`}>Sequence<SortIcon col="sequence" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("amount")} className={`hover:text-charcoal ${resolvedPage.sort === "amount" ? "text-charcoal" : ""}`}>Amount<SortIcon col="amount" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("paid_amount")} className={`hover:text-charcoal ${resolvedPage.sort === "paid_amount" ? "text-charcoal" : ""}`}>Paid<SortIcon col="paid_amount" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("outstanding_amount")} className={`hover:text-charcoal ${resolvedPage.sort === "outstanding_amount" ? "text-charcoal" : ""}`}>Outstanding<SortIcon col="outstanding_amount" /></Link></th>
            <th className="px-6 py-3"><Link href={sortHref("computed_status")} className={`hover:text-charcoal ${resolvedPage.sort === "computed_status" ? "text-charcoal" : ""}`}>Status<SortIcon col="computed_status" /></Link></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {resolvedPage.rows.map((row) => (
            <InstallmentDrilldownRow
              key={row.installment_id}
              href={`/dashboard/reports/summary${buildAdvancedReportQuery({ ...filters, studentId: row.student_id })}`}
            >
              <td className="px-6 py-3 font-medium text-charcoal">{row.due_date.slice(0, 10)}</td>
              <td className="px-6 py-3 text-indigo-brand font-medium">{row.student_id}</td>
              <td className="px-6 py-3 text-charcoal">{row.ledger_id}</td>
              <td className="px-6 py-3 text-right text-charcoal">{row.sequence}</td>
              <td className="px-6 py-3 text-right text-charcoal">{formatCurrency(row.amount)}</td>
              <td className="px-6 py-3 text-right text-charcoal">{formatCurrency(row.paid_amount)}</td>
              <td className="px-6 py-3 text-right text-charcoal">{formatCurrency(row.outstanding_amount)}</td>
              <td className="px-6 py-3">
                <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_CHIP_COLORS[row.computed_status] ?? "bg-gray-100 text-gray-800"}`}>
                  {row.computed_status}
                </span>
              </td>
            </InstallmentDrilldownRow>
          ))}
          {resolvedPage.rows.length === 0 && (
            <tr>
              <td colSpan={8} className="px-6 py-8 text-center text-sm text-gray-inst">
                No installment rows found.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="border-t border-gray-100 px-6 py-3">
          <ReportsPaginationControls
            currentPage={resolvedPage.currentPage}
            totalPages={resolvedPage.totalPages}
            totalCount={resolvedPage.totalCount}
          />
        </div>
    </ReportsSectionCard>
  );
}

export default async function InstallmentsReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdvancedReportsAccess();

  const params = await searchParams;
  const filters = parseAdvancedReportFilters(params);
  const tableState = parseInstallmentsTableState(params);
  const exportParams = new URLSearchParams({ type: "installments" });
  if (filters.startDate) exportParams.set("startDate", filters.startDate);
  if (filters.endDate) exportParams.set("endDate", filters.endDate);
  if (filters.studentId) exportParams.set("studentId", filters.studentId);

  const studentOptions = await getStudentOptions().catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    throw error;
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/reports" className="rounded-lg p-2 text-gray-inst hover:bg-gray-100">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-charcoal">Installments</h1>
            <p className="mt-1 text-sm text-gray-inst">{formatDateRange(filters.startDate, filters.endDate)}</p>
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

      <div className="grid gap-6 xl:grid-cols-[minmax(320px,0.8fr)_minmax(0,1.4fr)]">
        <SectionErrorBoundary fallback={<ReportsSectionError title="Installment Status Distribution" message="The installment status distribution section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Installment Status Distribution" chart />}>
            <InstallmentStatusDistributionSection filters={filters} />
          </Suspense>
        </SectionErrorBoundary>
        <SectionErrorBoundary fallback={<ReportsSectionError title="Installment Rows" message="The installment rows section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Installment Rows" rows={8} />}>
            <InstallmentsTableSection filters={filters} tableState={tableState} />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </div>
  );
}
