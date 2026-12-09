import Link from "next/link";
import { ArrowLeft, Download, IndianRupee } from "lucide-react";
import { getFeeReport } from "@/lib/data/reports";
import { requireSchoolAdminReport } from "../access";
import { ReportFilterBar } from "../report-filter-bar";

function formatDateRange(startDate?: string, endDate?: string) {
  if (!startDate && !endDate) return "All dates";
  if (startDate && endDate) return `From ${startDate} to ${endDate}`;
  if (startDate) return `From ${startDate}`;
  return `Up to ${endDate}`;
}

export default async function FeeReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireSchoolAdminReport();
  const sp = await searchParams;
  const startDate = typeof sp.startDate === "string" ? sp.startDate : undefined;
  const endDate = typeof sp.endDate === "string" ? sp.endDate : undefined;
  const exportParams = new URLSearchParams({ type: "fees" });
  if (startDate) exportParams.set("startDate", startDate);
  if (endDate) exportParams.set("endDate", endDate);
  const { collection: c, byType, byMethod } = await getFeeReport(startDate, endDate);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            href="/dashboard/reports"
            className="rounded-lg p-2 text-gray-inst hover:bg-gray-100"
          >
            <ArrowLeft className="h-5 w-5" />
          </Link>
          <div>
            <h1 className="text-2xl font-bold text-charcoal">
              Fee Collection Report
            </h1>
            <p className="mt-1 text-sm text-gray-inst">
              {formatDateRange(startDate, endDate)}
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

      <ReportFilterBar startDate={startDate} endDate={endDate} />

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-xl font-bold text-charcoal">
            ₹{c.total_demand.toLocaleString("en-IN")}
          </p>
          <p className="text-xs text-gray-inst">Total Demand</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-xl font-bold text-emerald-700">
            ₹{c.total_collected.toLocaleString("en-IN")}
          </p>
          <p className="text-xs text-emerald-600">Collected</p>
        </div>
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center shadow-sm">
          <p className="text-xl font-bold text-red-700">
            ₹{c.outstanding.toLocaleString("en-IN")}
          </p>
          <p className="text-xs text-red-600">Outstanding</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-xl font-bold text-charcoal">{c.collection_rate}%</p>
          <p className="text-xs text-gray-inst">Collection Rate</p>
        </div>
        <Link
          href="/dashboard/fees?status=overdue"
          className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-center shadow-sm transition-colors hover:bg-amber-100"
        >
          <p className="text-xl font-bold text-amber-700">{c.overdue_count}</p>
          <p className="text-xs text-amber-600">Overdue Ledgers</p>
        </Link>
      </div>

      {/* By fee type */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-charcoal">
            Collection by Fee Type
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
            <tr>
              <th className="px-6 py-3">Fee Type</th>
              <th className="px-6 py-3 text-right">Demand</th>
              <th className="px-6 py-3 text-right">Collected</th>
              <th className="px-6 py-3 text-right">Outstanding</th>
              <th className="px-6 py-3">Progress</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {byType.map((row) => {
              const pct =
                row.demand > 0
                  ? Math.round((row.collected / row.demand) * 100)
                  : 0;
              return (
                <tr key={row.type} className="hover:bg-gray-50">
                  <td className="px-6 py-3 font-medium text-charcoal">
                    {row.type}
                  </td>
                  <td className="px-6 py-3 text-right text-charcoal">
                    ₹{row.demand.toLocaleString("en-IN")}
                  </td>
                  <td className="px-6 py-3 text-right text-emerald-600 font-medium">
                    ₹{row.collected.toLocaleString("en-IN")}
                  </td>
                  <td className="px-6 py-3 text-right text-red-600 font-medium">
                    ₹{row.outstanding.toLocaleString("en-IN")}
                  </td>
                  <td className="px-6 py-3">
                    <div className="flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
                        <div
                          className="h-full rounded-full bg-emerald-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-8 text-right text-xs text-gray-inst">
                        {pct}%
                      </span>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* By payment method */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold text-charcoal">
          Payment Method Breakdown
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {byMethod.map((m) => (
            <div
              key={m.method}
              className="flex items-center justify-between rounded-lg border border-gray-100 bg-gray-50 p-4"
            >
              <div className="flex items-center gap-3">
                <IndianRupee className="h-5 w-5 text-saffron" />
                <div>
                  <p className="text-sm font-medium text-charcoal">
                    {m.method}
                  </p>
                  <p className="text-xs text-gray-inst">
                    {m.count} transaction{m.count !== 1 ? "s" : ""}
                  </p>
                </div>
              </div>
              <p className="text-lg font-bold text-charcoal">
                ₹{m.amount.toLocaleString("en-IN")}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Overdue count */}
      {c.overdue_count > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-center shadow-sm">
          <p className="text-lg font-semibold text-red-700">
            {c.overdue_count} overdue ledger{c.overdue_count !== 1 ? "s" : ""}
          </p>
          <p className="text-xs text-red-600 mt-1">
            View details in the Fees module.
          </p>
        </div>
      )}
    </div>
  );
}
