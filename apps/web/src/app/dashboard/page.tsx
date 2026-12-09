import {
  GraduationCap,
  Users,
  ClipboardCheck,
  IndianRupee,
  UserPlus,
  QrCode,
  Bell,
} from "lucide-react";
import Link from "next/link";
import {
  getDashboardKPIs,
  getRecentActivity,
  getAttendanceOverview,
} from "@/lib/data/dashboard";
import { getAuthContext, hasPermission } from "@/lib/rbac";

const QUICK_ACTIONS = [
  {
    label: "Register Student",
    href: "/dashboard/students/new",
    icon: UserPlus,
    description: "Add a new student to the system",
  },
  {
    label: "Mark Attendance",
    href: "/dashboard/attendance",
    icon: QrCode,
    description: "Open QR scanner or manual marking",
  },
  {
    label: "Send Broadcast",
    href: "/dashboard/communications",
    icon: Bell,
    description: "Notify parents or staff",
  },
];

export default async function DashboardPage() {
  const [kpis, activity, attendanceRows, ctx] = await Promise.all([
    getDashboardKPIs(),
    getRecentActivity(),
    getAttendanceOverview(),
    getAuthContext(),
  ]);
  // Fee figures only for roles that may open Fees (teachers see no fee data).
  const showFees = ctx ? hasPermission(ctx.role, "/dashboard/fees") : false;

  const ALL_KPI_CARDS = [
    {
      label: "Total Students",
      value: String(kpis.totalStudents),
      icon: GraduationCap,
      trend: `${kpis.totalStudents} enrolled`,
      color: "text-blue-600 bg-blue-50",
    },
    {
      label: "Total Staff",
      value: String(kpis.totalStaff),
      icon: Users,
      trend: `${kpis.totalStaff} active`,
      color: "text-indigo-600 bg-indigo-50",
    },
    {
      label: "Today's Attendance",
      value: kpis.totalRecords > 0 ? `${kpis.attendancePct}%` : "—",
      icon: ClipboardCheck,
      trend:
        kpis.totalRecords > 0
          ? `${kpis.presentCount} of ${kpis.totalRecords} present`
          : "No sessions today",
      color: "text-emerald-600 bg-emerald-50",
    },
    {
      label: "Pending Fees",
      value:
        kpis.pendingFees > 0
          ? `₹${kpis.pendingFees.toLocaleString("en-IN")}`
          : "₹0",
      icon: IndianRupee,
      trend: kpis.pendingFees > 0 ? "Outstanding balance" : "All collected",
      color: "text-saffron bg-amber-50",
    },
  ];
  const KPI_CARDS = ALL_KPI_CARDS.filter((card) => showFees || card.label !== "Pending Fees");

  return (
    <div className="space-y-6">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold text-charcoal">Dashboard</h1>
        <p className="mt-1 text-sm text-gray-inst">
          Overview of your institution
        </p>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {KPI_CARDS.map((card) => {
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
              <p className="mt-1 text-xs text-gray-inst">{card.trend}</p>
            </div>
          );
        })}
      </div>

      {/* Quick Actions */}
      <div>
        <h2 className="text-lg font-semibold text-charcoal">Quick Actions</h2>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <Link
                key={action.href}
                href={action.href}
                className="group flex items-center gap-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm transition-all hover:border-saffron hover:shadow-md"
              >
                <div className="rounded-lg bg-indigo-brand/5 p-3 group-hover:bg-saffron/10 transition-colors">
                  <Icon className="h-5 w-5 text-indigo-brand group-hover:text-saffron transition-colors" />
                </div>
                <div>
                  <span className="text-sm font-medium text-charcoal">
                    {action.label}
                  </span>
                  <p className="text-xs text-gray-inst">
                    {action.description}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      {/* Attendance Overview */}
      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-charcoal">
            Attendance Overview
          </h2>
          <Link
            href="/dashboard/attendance"
            className="text-sm font-medium text-indigo-brand hover:text-saffron transition-colors"
          >
            View All →
          </Link>
        </div>

        <div className="mt-4 space-y-3">
          {attendanceRows.length === 0 && (
            <p className="text-sm text-gray-inst py-4 text-center">
              No classes found.
            </p>
          )}
          {attendanceRows.map((row) => {
            const pct = row.total > 0 ? Math.round((row.present / row.total) * 100) : 0;
            return (
              <div
                key={row.className}
                className="flex items-center justify-between rounded-lg border border-gray-100 p-3"
              >
                <div className="flex items-center gap-3">
                  <ClipboardCheck className="h-4 w-4 text-gray-inst" />
                  <div>
                    <p className="text-sm font-medium text-charcoal">
                      {row.className}
                    </p>
                    <p className="text-xs text-gray-inst">{row.date}</p>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {/* Progress bar */}
                  <div className="hidden w-24 sm:block">
                    <div className="h-2 rounded-full bg-gray-100">
                      <div
                        className={`h-2 rounded-full ${pct >= 75 ? "bg-emerald-500" : pct >= 50 ? "bg-amber-500" : "bg-red-500"}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <span className="text-sm font-medium text-charcoal">
                    {row.present}/{row.total}
                  </span>
                  {row.status === "finalized" ? (
                    <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700">
                      Done
                    </span>
                  ) : (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
                      Pending
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Recent Activity */}
      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-semibold text-charcoal">
          Recent Activity
        </h2>
        <div className="mt-4 space-y-3">
          {activity.length === 0 && (
            <p className="text-sm text-gray-inst py-2">No recent activity.</p>
          )}
          {activity.map((log) => (
            <div key={log.id} className="flex items-start gap-3">
              <div className="mt-1 h-2 w-2 rounded-full bg-blue-500" />
              <div>
                <p className="text-sm text-charcoal">
                  <span className="font-medium">{log.actor_name}</span>{" "}
                  {log.action} {log.entity_type}
                </p>
                <p className="text-xs text-gray-inst">
                  {new Date(log.created_at).toLocaleDateString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                  })}{" "}
                  {new Date(log.created_at).toLocaleTimeString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
