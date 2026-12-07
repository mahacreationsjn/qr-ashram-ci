import Link from "next/link";
import { ArrowLeft, ArrowUp, ArrowDown, ArrowUpDown, Download } from "lucide-react";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReportFilterBar } from "../report-filter-bar";
import { requireAdvancedReportsAccess } from "../access";
import {
  buildQueryString,
  formatCurrency,
  formatDateRange,
  getAccessFailureReason,
  getDailyCollectionTrend,
  getDailyCollectionsPage,
  parseDailyCollectionsTableState,
  parseAdvancedReportFilters,
  toggleSortDirection,
} from "@/lib/data/advanced-reports";
import { ReportsPaginationControls } from "../pagination-controls";
import {
  ReportsSectionCard,
  ReportsSectionEmpty,
  ReportsSectionError,
  ReportsSectionSkeleton,
} from "../section-states";
import { SectionErrorBoundary } from "../section-error-boundary";

async function DailyCollectionTrendSection({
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

  if (trend.points.length === 0) {
    return (
      <ReportsSectionEmpty
        title="Daily Collection Trend"
        message="No daily collection trend data found for the selected filters."
      />
    );
  }

  return (
    <ReportsSectionCard title="Daily Collection Trend">
      <div className="overflow-x-auto px-6 py-5">
        <div className="flex min-w-[540px] items-end gap-4">
          {trend.points.map((point) => (
            <div key={point.collectionDate} className="flex flex-1 flex-col items-center gap-2">
              <div className="text-xs font-medium text-charcoal">{formatCurrency(point.totalNetCollected)}</div>
              <div className="flex h-56 w-full items-end rounded-lg bg-slate-50 px-2 pb-2">
                <div
                  className="w-full rounded-md bg-indigo-brand transition-[height]"
                  style={{ height: `${point.heightPercent}%` }}
                  title={`${point.collectionDate}: ${formatCurrency(point.totalNetCollected)}`}
                />
              </div>
              <div className="text-center text-xs text-gray-inst">
                <div>{point.collectionDate.slice(5)}</div>
                <div>{point.transactionCount} txns</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </ReportsSectionCard>
  );
}

async function DailyCollectionTableSection({
  filters,
  tableState,
}: {
  filters: { startDate?: string; endDate?: string; studentId?: string };
  tableState: ReturnType<typeof parseDailyCollectionsTableState>;
}) {
  const page = await getDailyCollectionsPage(filters, tableState).catch((error) => {
    const reason = getAccessFailureReason(error);
    if (reason) notFound();
    return null;
  });

  if (!page) {
    return (
      <ReportsSectionError
        title="Collection Rows"
        message="The daily collection table is temporarily unavailable."
      />
    );
  }

  const resolvedPage = page;

  function sortHref(nextSort: typeof resolvedPage.sort) {
    return `/dashboard/reports/daily-collection${buildQueryString({
      startDate: filters.startDate,
      endDate: filters.endDate,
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
    <ReportsSectionCard title="Collection Rows">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
          <tr>
            <th className="px-6 py-3"><Link href={sortHref("collection_date")} className={`hover:text-charcoal ${resolvedPage.sort === "collection_date" ? "text-charcoal" : ""}`}>Collection Date<SortIcon col="collection_date" /></Link></th>
            <th className="px-6 py-3"><Link href={sortHref("payment_method")} className={`hover:text-charcoal ${resolvedPage.sort === "payment_method" ? "text-charcoal" : ""}`}>Payment Method<SortIcon col="payment_method" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("transaction_count")} className={`hover:text-charcoal ${resolvedPage.sort === "transaction_count" ? "text-charcoal" : ""}`}>Transactions<SortIcon col="transaction_count" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("total_collected")} className={`hover:text-charcoal ${resolvedPage.sort === "total_collected" ? "text-charcoal" : ""}`}>Collected<SortIcon col="total_collected" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("total_refunded")} className={`hover:text-charcoal ${resolvedPage.sort === "total_refunded" ? "text-charcoal" : ""}`}>Refunded<SortIcon col="total_refunded" /></Link></th>
            <th className="px-6 py-3 text-right"><Link href={sortHref("net_collected")} className={`hover:text-charcoal ${resolvedPage.sort === "net_collected" ? "text-charcoal" : ""}`}>Net Collected<SortIcon col="net_collected" /></Link></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {resolvedPage.rows.map((row) => (
            <tr key={`${row.collection_date}:${row.payment_method}`} className="hover:bg-gray-50">
              <td className="px-6 py-3 font-medium text-charcoal">{row.collection_date}</td>
              <td className="px-6 py-3 text-charcoal">{row.payment_method}</td>
              <td className="px-6 py-3 text-right text-charcoal">{row.transaction_count}</td>
              <td className="px-6 py-3 text-right text-charcoal">{formatCurrency(row.total_collected)}</td>
              <td className="px-6 py-3 text-right text-charcoal">{formatCurrency(row.total_refunded)}</td>
              <td className="px-6 py-3 text-right text-charcoal">{formatCurrency(row.net_collected)}</td>
            </tr>
          ))}
          {resolvedPage.rows.length === 0 && (
            <tr>
              <td colSpan={6} className="px-6 py-8 text-center text-sm text-gray-inst">
                No daily collection rows found.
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

export default async function DailyCollectionReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireAdvancedReportsAccess();

  const params = await searchParams;
  const filters = parseAdvancedReportFilters(params);
  const tableState = parseDailyCollectionsTableState(params);
  const exportParams = new URLSearchParams({ type: "daily-collection" });
  if (filters.startDate) exportParams.set("startDate", filters.startDate);
  if (filters.endDate) exportParams.set("endDate", filters.endDate);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Link href="/dashboard/reports" className="rounded-lg p-2 text-gray-inst hover:bg-gray-100">
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-charcoal">Daily Collection</h1>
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

      <ReportFilterBar startDate={filters.startDate} endDate={filters.endDate} />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <SectionErrorBoundary fallback={<ReportsSectionError title="Daily Collection Trend" message="The daily collection trend section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Daily Collection Trend" chart />}>
            <DailyCollectionTrendSection filters={filters} />
          </Suspense>
        </SectionErrorBoundary>
        <SectionErrorBoundary fallback={<ReportsSectionError title="Collection Rows" message="The daily collection rows section failed to render." />}>
          <Suspense fallback={<ReportsSectionSkeleton title="Collection Rows" rows={8} />}>
            <DailyCollectionTableSection filters={filters} tableState={tableState} />
          </Suspense>
        </SectionErrorBoundary>
      </div>
    </div>
  );
}
