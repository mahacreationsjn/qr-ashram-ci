import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/rbac";
import { isDemoMode } from "@/lib/demo";
import { redirect } from "next/navigation";
import {
  AlertTriangle,
  Activity,
  DollarSign,
  Users,
  Clock,
  CheckCircle,
  XCircle,
} from "lucide-react";

interface AuditRow {
  id: string;
  action: string;
  entity_type: string | null;
  entity_id: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  profile_id: string | null;
}

interface AttendanceAnomaly {
  session_id: string;
  class_name: string;
  session_date: string;
  mark_count: number;
}

interface ErrorMonitoringRow {
  id: string;
  error_timestamp: string;
  source_platform: "vercel" | "supabase";
  category: "api_500" | "edge_function_failure" | "auth_failure" | "payment_error" | "rate_limit";
  source_service: string;
  fingerprint: string;
  message: string;
  status_code: number | null;
  tenant_id: string | null;
}

interface SystemAlertRow {
  id: string;
  alert_type: string;
  severity: "critical" | "high" | "medium" | "low";
  source: "reconciliation" | "webhook" | "governance" | "integrity";
  message: string;
  status: "open" | "acknowledged" | "resolved";
  created_at: string;
}

function getPastIsoDate(hoursAgo: number): string {
  return new Date(Date.now() - hoursAgo * 60 * 60 * 1000).toISOString();
}

export default async function SystemHealthPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");

  if (await isDemoMode()) {
    return (
      <div className="space-y-4">
        <h1 className="text-2xl font-bold text-indigo-brand">System Health</h1>
        <p className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          System health diagnostics are disabled in standalone demo mode (no live backend connected).
        </p>
      </div>
    );
  }

  const supabase = await createClient();
  const tenantId = ctx.tenantId;
  const since24h = getPastIsoDate(24);
  const monitoringErrorsQuery = supabase
    .from("error_monitoring_logs")
    .select(
      "id, error_timestamp, source_platform, category, source_service, fingerprint, message, status_code, tenant_id"
    )
    .gte("error_timestamp", since24h)
    .order("error_timestamp", { ascending: false })
    .limit(100);

  if (ctx.role !== "platform_admin") {
    monitoringErrorsQuery.or(`tenant_id.is.null,tenant_id.eq.${tenantId}`);
  }

  // Parallel data fetches for the diagnostics dashboard
  const [
    recentAuditResult,
    failedPaymentsResult,
    attendanceAnomaliesResult,
    studentCountResult,
    staffCountResult,
    pendingFeesResult,
    recentErrorsResult,
    recentSystemAlertsResult,
  ] = await Promise.all([
    // Recent audit entries (last 50)
    supabase
      .from("audit_log")
      .select("id, action, entity_type, entity_id, metadata, created_at, profile_id")
      .eq("tenant_id", tenantId)
      .order("created_at", { ascending: false })
      .limit(50),

    // Failed/error payments from audit log
    supabase
      .from("audit_log")
      .select("id, action, metadata, created_at")
      .eq("tenant_id", tenantId)
      .in("action", ["recordPayment", "refundPayment"])
      .order("created_at", { ascending: false })
      .limit(20),

    // Attendance sessions with no records (anomalies)
    supabase
      .from("attendance_sessions")
      .select(`
        id,
        session_date,
        status,
        class_id,
        created_at
      `)
      .eq("tenant_id", tenantId)
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(20),

    // Total students
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("role", "student")
      .is("deleted_at", null),

    // Total active staff
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .in("role", ["teacher", "school_admin", "staff"])
      .eq("status", "ACTIVE")
      .is("deleted_at", null),

    // Pending/overdue fees
    supabase
      .from("fee_ledgers")
      .select("id, amount, status")
      .eq("tenant_id", tenantId)
      .in("status", ["pending", "overdue", "partial"]),

    monitoringErrorsQuery,

    supabase
      .from("system_alerts")
      .select("id, alert_type, severity, source, message, status, created_at")
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(10),
  ]);

  const recentAudit = (recentAuditResult.data ?? []) as AuditRow[];
  const pendingFees = pendingFeesResult.data ?? [];
  const openSessions = attendanceAnomaliesResult.data ?? [];
  const totalStudents = studentCountResult.count ?? 0;
  const totalStaff = staffCountResult.count ?? 0;
  const totalPendingAmount = pendingFees.reduce(
    (sum, f) => sum + Number(f.amount),
    0
  );
  const overdueFees = pendingFees.filter((f) => f.status === "overdue");
  const recentMonitoringErrors =
    (recentErrorsResult.data ?? []) as ErrorMonitoringRow[];
  const recentSystemAlerts =
    (recentSystemAlertsResult.data ?? []) as SystemAlertRow[];
  const recurringErrorGroups = Object.values(
    recentMonitoringErrors.reduce<Record<string, {
      fingerprint: string;
      message: string;
      count: number;
      category: ErrorMonitoringRow["category"];
      sourceService: string;
      lastSeen: string;
    }>>((groups, entry) => {
      const existing = groups[entry.fingerprint];
      if (existing) {
        existing.count += 1;
        if (entry.error_timestamp > existing.lastSeen) {
          existing.lastSeen = entry.error_timestamp;
        }
        return groups;
      }

      groups[entry.fingerprint] = {
        fingerprint: entry.fingerprint,
        message: entry.message,
        count: 1,
        category: entry.category,
        sourceService: entry.source_service,
        lastSeen: entry.error_timestamp,
      };
      return groups;
    }, {})
  )
    .filter((entry) => entry.count > 1)
    .sort((a, b) => b.count - a.count || b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, 5);

  // Compute action distribution from audit log
  const actionCounts: Record<string, number> = {};
  for (const entry of recentAudit) {
    actionCounts[entry.action] = (actionCounts[entry.action] ?? 0) + 1;
  }
  const sentryConfigured = Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-charcoal">System Health</h1>
        <p className="mt-1 text-sm text-gray-inst">
          Pilot diagnostics — monitor errors, anomalies, and system state
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className={`rounded-xl border p-4 shadow-sm ${sentryConfigured ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
          <h2 className="text-lg font-semibold text-charcoal">Sentry Readiness</h2>
          <p className="mt-2 text-sm text-gray-inst">
            {sentryConfigured
              ? "NEXT_PUBLIC_SENTRY_DSN is configured for this runtime. Global error capture and request instrumentation are active."
              : "NEXT_PUBLIC_SENTRY_DSN is missing. Error capture code exists, but production delivery is not fully enabled."}
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="text-lg font-semibold text-charcoal">Open System Alerts</h2>
          <p className="mt-2 text-sm text-gray-inst">
            {recentSystemAlerts.length === 0
              ? "No open governance or integrity alerts."
              : `${recentSystemAlerts.length} open alerts require review before expansion work.`}
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <KPICard
          label="Total Students"
          value={totalStudents}
          icon={<Users className="h-5 w-5 text-indigo-brand" />}
        />
        <KPICard
          label="Active Staff"
          value={totalStaff}
          icon={<CheckCircle className="h-5 w-5 text-emerald-600" />}
        />
        <KPICard
          label="Pending Fees"
          value={`₹${totalPendingAmount.toLocaleString("en-IN")}`}
          icon={<DollarSign className="h-5 w-5 text-saffron" />}
          alert={overdueFees.length > 0}
          sublabel={
            overdueFees.length > 0
              ? `${overdueFees.length} overdue`
              : undefined
          }
        />
        <KPICard
          label="Open Sessions"
          value={openSessions.length}
          icon={<Clock className="h-5 w-5 text-slate-tech" />}
          alert={openSessions.length > 5}
          sublabel={
            openSessions.length > 5
              ? "High — finalize old sessions"
              : undefined
          }
        />
        <KPICard
          label="Errors 24h"
          value={recentMonitoringErrors.length}
          icon={<AlertTriangle className="h-5 w-5 text-red-600" />}
          alert={recentMonitoringErrors.length > 0}
          sublabel={
            recurringErrorGroups.length > 0
              ? `${recurringErrorGroups.length} recurring fingerprints`
              : undefined
          }
        />
      </div>

      {/* Two-column layout */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Recent Audit Trail */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold text-charcoal flex items-center gap-2">
            <Activity className="h-4 w-4" />
            Recent Activity (Last 50)
          </h2>
          <div className="max-h-96 overflow-y-auto">
            {recentAudit.length === 0 ? (
              <p className="text-sm text-gray-inst py-4 text-center">
                No audit entries yet
              </p>
            ) : (
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b text-left text-gray-inst">
                    <th className="pb-2 pr-2">Action</th>
                    <th className="pb-2 pr-2">Entity</th>
                    <th className="pb-2">Time</th>
                  </tr>
                </thead>
                <tbody>
                  {recentAudit.map((entry) => (
                    <tr
                      key={entry.id}
                      className="border-b border-gray-100 last:border-0"
                    >
                      <td className="py-1.5 pr-2 font-mono text-xs">
                        {entry.action}
                      </td>
                      <td className="py-1.5 pr-2 text-gray-inst">
                        {entry.entity_type ?? "—"}
                      </td>
                      <td className="py-1.5 text-gray-inst">
                        {new Date(entry.created_at).toLocaleString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                          day: "2-digit",
                          month: "short",
                        })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Action Distribution */}
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold text-charcoal flex items-center gap-2">
            <AlertTriangle className="h-4 w-4" />
            Action Distribution
          </h2>
          {Object.keys(actionCounts).length === 0 ? (
            <p className="text-sm text-gray-inst py-4 text-center">
              No actions recorded yet
            </p>
          ) : (
            <div className="space-y-2">
              {Object.entries(actionCounts)
                .sort((a, b) => b[1] - a[1])
                .map(([action, count]) => (
                  <div
                    key={action}
                    className="flex items-center justify-between rounded-lg bg-gray-50 px-3 py-2"
                  >
                    <span className="font-mono text-sm text-charcoal">
                      {action}
                    </span>
                    <span className="rounded-full bg-indigo-brand/10 px-2.5 py-0.5 text-xs font-semibold text-indigo-brand">
                      {count}
                    </span>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
        <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-charcoal">
          <XCircle className="h-4 w-4 text-red-600" />
          Open System Alerts
        </h2>
        {recentSystemAlerts.length === 0 ? (
          <p className="py-4 text-center text-sm text-gray-inst">
            No open system alerts in Supabase.
          </p>
        ) : (
          <div className="space-y-3">
            {recentSystemAlerts.map((alert) => (
              <div key={alert.id} className="rounded-lg border border-red-100 bg-red-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
                    {alert.severity}
                  </span>
                  <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                    {alert.source}
                  </span>
                  <span className="rounded-full bg-white px-2 py-0.5 text-xs text-gray-inst">
                    {alert.alert_type}
                  </span>
                </div>
                <p className="mt-2 text-sm font-medium text-charcoal">{alert.message}</p>
                <p className="mt-1 text-xs text-gray-inst">
                  {new Date(alert.created_at).toLocaleString("en-IN", {
                    hour: "2-digit",
                    minute: "2-digit",
                    day: "2-digit",
                    month: "short",
                  })}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-charcoal">
            <AlertTriangle className="h-4 w-4 text-red-600" />
            Error Monitoring (Last 24h)
          </h2>
          {recentMonitoringErrors.length === 0 ? (
            <p className="py-4 text-center text-sm text-gray-inst">
              No centralized errors recorded in the last 24 hours
            </p>
          ) : (
            <div className="space-y-3">
              {recentMonitoringErrors.slice(0, 10).map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-gray-100 bg-gray-50 p-3"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-medium text-red-700">
                      {entry.category}
                    </span>
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-700">
                      {entry.source_platform}
                    </span>
                    {entry.status_code && (
                      <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                        HTTP {entry.status_code}
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-sm font-medium text-charcoal">
                    {entry.message}
                  </p>
                  <p className="mt-1 font-mono text-xs text-gray-inst">
                    {entry.source_service}
                  </p>
                  <p className="mt-1 text-xs text-gray-inst">
                    {new Date(entry.error_timestamp).toLocaleString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                      day: "2-digit",
                      month: "short",
                    })}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold text-charcoal">
            <Activity className="h-4 w-4" />
            Recurring Errors
          </h2>
          {recurringErrorGroups.length === 0 ? (
            <p className="py-4 text-center text-sm text-gray-inst">
              No recurring error fingerprints in the last 24 hours
            </p>
          ) : (
            <div className="space-y-3">
              {recurringErrorGroups.map((entry) => (
                <div
                  key={entry.fingerprint}
                  className="rounded-lg border border-amber-200 bg-amber-50 p-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="rounded-full bg-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-900">
                      {entry.count}x
                    </span>
                    <span className="text-xs text-gray-inst">
                      Last seen {new Date(entry.lastSeen).toLocaleString("en-IN", {
                        hour: "2-digit",
                        minute: "2-digit",
                        day: "2-digit",
                        month: "short",
                      })}
                    </span>
                  </div>
                  <p className="mt-2 text-sm font-medium text-charcoal">
                    {entry.message}
                  </p>
                  <p className="mt-1 font-mono text-xs text-gray-inst">
                    {entry.sourceService}
                  </p>
                  <p className="mt-1 text-xs uppercase tracking-wide text-amber-700">
                    {entry.category}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Attendance Anomalies */}
      {openSessions.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 shadow-sm">
          <h2 className="mb-3 text-lg font-semibold text-charcoal flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-amber-600" />
            Open Attendance Sessions
          </h2>
          <p className="mb-3 text-sm text-gray-inst">
            These sessions haven&apos;t been finalized. Remind teachers to complete them.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-gray-inst">
                  <th className="pb-2 pr-4">Date</th>
                  <th className="pb-2 pr-4">Status</th>
                  <th className="pb-2">Created</th>
                </tr>
              </thead>
              <tbody>
                {openSessions.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-amber-100 last:border-0"
                  >
                    <td className="py-1.5 pr-4">
                      {new Date(s.session_date).toLocaleDateString("en-IN")}
                    </td>
                    <td className="py-1.5 pr-4">
                      <span className="inline-flex rounded-full bg-amber-200 px-2 py-0.5 text-xs font-medium text-amber-800">
                        {s.status}
                      </span>
                    </td>
                    <td className="py-1.5 text-gray-inst">
                      {new Date(s.created_at).toLocaleDateString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Fee Alerts */}
      {overdueFees.length > 0 && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 shadow-sm">
          <h2 className="mb-2 text-lg font-semibold text-charcoal flex items-center gap-2">
            <XCircle className="h-4 w-4 text-red-600" />
            Overdue Fees: {overdueFees.length} entries
          </h2>
          <p className="text-sm text-gray-inst">
            Total overdue: ₹
            {overdueFees
              .reduce((sum, f) => sum + Number(f.amount), 0)
              .toLocaleString("en-IN")}
          </p>
        </div>
      )}
    </div>
  );
}

function KPICard({
  label,
  value,
  icon,
  alert,
  sublabel,
}: {
  label: string;
  value: string | number;
  icon: React.ReactNode;
  alert?: boolean;
  sublabel?: string;
}) {
  return (
    <div
      className={`rounded-xl border bg-white p-4 shadow-sm ${alert ? "border-amber-300" : "border-gray-200"
        }`}
    >
      <div className="flex items-center justify-between">
        <span className="text-sm text-gray-inst">{label}</span>
        {icon}
      </div>
      <p className="mt-2 text-2xl font-bold text-charcoal">{value}</p>
      {sublabel && (
        <p className="mt-1 text-xs text-amber-600">{sublabel}</p>
      )}
    </div>
  );
}
