import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { getAttendanceReport } from "@/lib/data/reports";
import { ReportFilterBar } from "../report-filter-bar";
import { canExportReports } from "../access";

function formatDateRange(startDate?: string, endDate?: string) {
  if (!startDate && !endDate) return "All dates";
  if (startDate && endDate) return `From ${startDate} to ${endDate}`;
  if (startDate) return `From ${startDate}`;
  return `Up to ${endDate}`;
}

export default async function AttendanceReportPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const startDate = typeof sp.startDate === "string" ? sp.startDate : undefined;
  const endDate = typeof sp.endDate === "string" ? sp.endDate : undefined;
  const exportParams = new URLSearchParams({ type: "attendance" });
  if (startDate) exportParams.set("startDate", startDate);
  if (endDate) exportParams.set("endDate", endDate);
  const [{ classStats, totalSessions, avgAttendance, totalClasses }, canExport] = await Promise.all([
    getAttendanceReport(startDate, endDate),
    canExportReports(),
  ]);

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
              Attendance Report
            </h1>
            <p className="mt-1 text-sm text-gray-inst">
              {formatDateRange(startDate, endDate)}
            </p>
          </div>
        </div>
        {canExport && (
          <a
            href={`/api/reports/export?${exportParams.toString()}`}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm text-charcoal shadow-sm transition-colors hover:bg-gray-50"
          >
            <Download className="h-4 w-4" /> Export CSV
          </a>
        )}
      </div>

      <ReportFilterBar startDate={startDate} endDate={endDate} />

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">{avgAttendance}%</p>
          <p className="text-xs text-gray-inst">Avg. Attendance</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-emerald-700">{totalSessions}</p>
          <p className="text-xs text-emerald-600">Total Sessions</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">{totalClasses}</p>
          <p className="text-xs text-gray-inst">Classes</p>
        </div>
      </div>

      {/* Class-wise breakdown */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-charcoal">
            Class-wise Attendance
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
            <tr>
              <th className="px-6 py-3">Class</th>
              <th className="px-6 py-3 text-center">Students</th>
              <th className="px-6 py-3 text-center">Sessions</th>
              <th className="px-6 py-3 text-center">Present %</th>
              <th className="px-6 py-3 text-center">Absent %</th>
              <th className="px-6 py-3 text-center">Late %</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {classStats.map((row) => (
              <tr key={row.class_name} className="hover:bg-gray-50">
                <td className="px-6 py-3 font-medium text-charcoal">
                  {row.class_name}
                </td>
                <td className="px-6 py-3 text-center text-charcoal">
                  {row.students}
                </td>
                <td className="px-6 py-3 text-center text-charcoal">
                  {row.total_sessions}
                </td>
                <td className="px-6 py-3 text-center">
                  <span className="font-medium text-emerald-600">
                    {row.avg_present}%
                  </span>
                </td>
                <td className="px-6 py-3 text-center">
                  <span className="font-medium text-red-600">
                    {row.avg_absent}%
                  </span>
                </td>
                <td className="px-6 py-3 text-center">
                  <span className="font-medium text-amber-600">
                    {row.avg_late}%
                  </span>
                </td>
              </tr>
            ))}
            {classStats.length === 0 && (
              <tr>
                <td colSpan={6} className="px-6 py-8 text-center text-sm text-gray-inst">
                  No attendance data found.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
