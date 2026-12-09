import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { getEnrollmentReport } from "@/lib/data/reports";

export default async function EnrollmentReportPage() {
  const { enrollment: e, byClass } = await getEnrollmentReport();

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
              Student Enrollment Report
            </h1>
            <p className="mt-1 text-sm text-gray-inst">
              Academic Year 2024-25
            </p>
          </div>
        </div>
        <button className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm text-charcoal shadow-sm hover:bg-gray-50 transition-colors">
          <Download className="h-4 w-4" /> Export CSV
        </button>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">{e.total_students}</p>
          <p className="text-xs text-gray-inst">Total Students</p>
        </div>
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-emerald-700">{e.active}</p>
          <p className="text-xs text-emerald-600">Active</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">{e.inactive}</p>
          <p className="text-xs text-gray-inst">Inactive</p>
        </div>
        <div className="rounded-xl border border-blue-200 bg-blue-50 p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-blue-700">{e.new_this_year}</p>
          <p className="text-xs text-blue-600">New This Year</p>
        </div>
        <div className="rounded-xl border border-gray-200 bg-white p-4 text-center shadow-sm">
          <p className="text-2xl font-bold text-charcoal">
            {e.male}M / {e.female}F
          </p>
          <p className="text-xs text-gray-inst">Gender Split</p>
        </div>
      </div>

      {/* Gender distribution bar */}
      <div className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 text-lg font-semibold text-charcoal">
          Gender Distribution
        </h2>
        <div className="flex h-8 overflow-hidden rounded-full bg-gray-100">
          {e.total_students > 0 && (
            <>
              <div
                className="bg-blue-500 transition-all"
                style={{
                  width: `${(e.male / e.total_students) * 100}%`,
                }}
              />
              <div
                className="bg-pink-400 transition-all"
                style={{
                  width: `${(e.female / e.total_students) * 100}%`,
                }}
              />
            </>
          )}
        </div>
        <div className="mt-2 flex gap-4 text-xs text-gray-inst">
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-blue-500" /> Male (
            {e.male})
          </span>
          <span className="flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-pink-400" /> Female (
            {e.female})
          </span>
        </div>
      </div>

      {/* By class */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-charcoal">
            Enrollment by Class
          </h2>
        </div>
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-200 bg-gray-50 text-xs font-medium uppercase tracking-wider text-gray-inst">
            <tr>
              <th className="px-6 py-3">Class</th>
              <th className="px-6 py-3 text-center">Students</th>
              <th className="px-6 py-3 text-center">Male</th>
              <th className="px-6 py-3 text-center">Female</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {byClass.map((row) => (
              <tr key={row.class_name} className="hover:bg-gray-50">
                <td className="px-6 py-3 font-medium text-charcoal">
                  {row.class_name}
                </td>
                <td className="px-6 py-3 text-center text-charcoal">
                  {row.students}
                </td>
                <td className="px-6 py-3 text-center text-blue-600">
                  {row.male}
                </td>
                <td className="px-6 py-3 text-center text-pink-600">
                  {row.female}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
