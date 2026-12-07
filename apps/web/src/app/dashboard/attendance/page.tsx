import Link from "next/link";
import {
  Plus,
  Calendar,
  CheckCircle2,
  XCircle,
  Clock,
} from "lucide-react";
import { getAttendanceSessions, getAttendanceSummary, getAttendanceClasses } from "@/lib/data/attendance";

function StatusBadge({ status }: { status: "open" | "finalized" }) {
  return status === "finalized" ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">
      <CheckCircle2 className="h-3 w-3" /> Finalized
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
      <Clock className="h-3 w-3" /> Open
    </span>
  );
}

export default async function AttendancePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const date = typeof sp.date === "string" ? sp.date : undefined;
  const classId = typeof sp.class === "string" ? sp.class : undefined;
  const status = typeof sp.status === "string" ? sp.status : undefined;

  const [sessions, summary, classes] = await Promise.all([
    getAttendanceSessions({ date, classId, status }),
    getAttendanceSummary(),
    getAttendanceClasses(),
  ]);

  const SUMMARY_CARDS = [
    {
      label: "Sessions Today",
      value: String(summary.sessionsToday),
      icon: Calendar,
      color: "text-blue-600 bg-blue-50",
    },
    {
      label: "Overall Present %",
      value: summary.presentPct,
      icon: CheckCircle2,
      color: "text-emerald-600 bg-emerald-50",
    },
    {
      label: "Absent Today",
      value: String(summary.absentToday),
      icon: XCircle,
      color: "text-red-600 bg-red-50",
    },
    {
      label: "Pending Sessions",
      value: String(summary.pendingSessions),
      icon: Clock,
      color: "text-amber-600 bg-amber-50",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-charcoal">Attendance</h1>
          <p className="mt-1 text-sm text-gray-inst">
            Track daily student presence across classes
          </p>
        </div>
        <Link
          href="/dashboard/attendance/mark"
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-tech transition-colors"
        >
          <Plus className="h-4 w-4" />
          Mark Attendance
        </Link>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {SUMMARY_CARDS.map((card) => {
          const Icon = card.icon;
          return (
            <div
              key={card.label}
              className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-gray-inst">
                  {card.label}
                </span>
                <div className={`rounded-lg p-2 ${card.color}`}>
                  <Icon className="h-5 w-5" />
                </div>
              </div>
              <p className="mt-3 text-3xl font-bold text-charcoal">
                {card.value}
              </p>
            </div>
          );
        })}
      </div>

      {/* Filter bar */}
      <form method="get" className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <input
          type="date"
          name="date"
          defaultValue={date ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        />
        <select
          name="class"
          defaultValue={classId ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
        <select
          name="status"
          defaultValue={status ?? ""}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-saffron focus:outline-none focus:ring-1 focus:ring-saffron"
        >
          <option value="">All Status</option>
          <option value="open">Open</option>
          <option value="finalized">Finalized</option>
        </select>
        <button
          type="submit"
          className="inline-flex items-center rounded-lg bg-indigo-brand px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-slate-tech"
        >
          Apply Filters
        </button>
        {(date || classId || status) && (
          <Link
            href="/dashboard/attendance"
            className="inline-flex items-center rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-inst transition-colors hover:bg-gray-50"
          >
            Clear
          </Link>
        )}
      </form>

      {/* Sessions Table */}
      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-gray-200">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  Date
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  Class & Section
                </th>
                <th className="hidden px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst sm:table-cell">
                  Type
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  Present / Total
                </th>
                <th className="hidden px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst md:table-cell">
                  Marked By
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  Status
                </th>
                <th className="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-inst">
                  Action
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {sessions.map((session) => {
                const pct = session.total_students > 0
                  ? Math.round((session.present / session.total_students) * 100)
                  : 0;
                return (
                  <tr
                    key={session.id}
                    className="hover:bg-gray-50 transition-colors"
                  >
                    <td className="whitespace-nowrap px-4 py-3 text-sm font-medium text-charcoal">
                      {new Date(session.session_date).toLocaleDateString(
                        "en-IN",
                        { day: "2-digit", month: "short", year: "numeric" }
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3 text-sm text-charcoal">
                      {session.class_name}{session.section ? ` — ${session.section}` : ""}
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-sm text-charcoal capitalize sm:table-cell">
                      {session.session_type}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-medium text-charcoal">
                          {session.present} / {session.total_students}
                        </span>
                        <span
                          className={`text-xs font-medium ${pct >= 75
                            ? "text-emerald-600"
                            : pct >= 50
                              ? "text-amber-600"
                              : "text-red-600"
                            }`}
                        >
                          ({pct}%)
                        </span>
                      </div>
                    </td>
                    <td className="hidden whitespace-nowrap px-4 py-3 text-sm text-charcoal md:table-cell">
                      {session.marked_by_name}
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <StatusBadge status={session.status} />
                    </td>
                    <td className="whitespace-nowrap px-4 py-3">
                      <Link
                        href={`/dashboard/attendance/${session.id}`}
                        className="text-sm font-medium text-indigo-brand hover:text-saffron transition-colors"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                );
              })}
              {sessions.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-inst">
                    No attendance sessions found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="border-t border-gray-200 bg-gray-50 px-4 py-3">
          <p className="text-xs text-gray-inst">
            Showing {sessions.length} session(s)
          </p>
        </div>
      </div>
    </div>
  );
}
