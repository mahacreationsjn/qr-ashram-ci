import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { getAuthContext } from "@/lib/rbac";
import { isDemoMode } from "@/lib/demo";
import { redirect } from "next/navigation";
import { LogFilters } from "./log-filters";
import {
  Shield,
  UserPlus,
  ClipboardCheck,
  IndianRupee,
  MessageSquare,
  Users,
} from "lucide-react";

const ACTION_META: Record<
  string,
  { label: string; icon: typeof Shield; color: string }
> = {
  registerStudent: {
    label: "Registered Student",
    icon: UserPlus,
    color: "text-blue-600 bg-blue-50",
  },
  registerStaff: {
    label: "Registered Staff",
    icon: Users,
    color: "text-indigo-600 bg-indigo-50",
  },
  updateStaffProfile: {
    label: "Updated Staff Profile",
    icon: Users,
    color: "text-slate-600 bg-slate-50",
  },
  markAttendance: {
    label: "Marked Attendance",
    icon: ClipboardCheck,
    color: "text-emerald-600 bg-emerald-50",
  },
  finalizeSession: {
    label: "Finalized Session",
    icon: ClipboardCheck,
    color: "text-emerald-700 bg-emerald-100",
  },
  createFeeLedger: {
    label: "Created Fee Entry",
    icon: IndianRupee,
    color: "text-amber-600 bg-amber-50",
  },
  recordPayment: {
    label: "Recorded Payment",
    icon: IndianRupee,
    color: "text-amber-700 bg-amber-100",
  },
  sendCommunication: {
    label: "Sent Communication",
    icon: MessageSquare,
    color: "text-blue-600 bg-blue-50",
  },
  assignTeacherToClass: {
    label: "Assigned Teacher",
    icon: Users,
    color: "text-purple-600 bg-purple-50",
  },
};

function getActionMeta(action: string) {
  return (
    ACTION_META[action] ?? {
      label: action,
      icon: Shield,
      color: "text-gray-600 bg-gray-50",
    }
  );
}

function formatDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getRenderableMetadata(metadata: Record<string, unknown>) {
  return Object.entries(metadata).filter(([, value]) => {
    if (Array.isArray(value)) return false;
    if (typeof value === "string" && value.length > 30) return false;
    return true;
  });
}

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const ctx = await getAuthContext();
  if (!ctx) redirect("/login");

  const sp = await searchParams;
  const startDate = typeof sp.startDate === "string" ? sp.startDate : undefined;
  const endDate = typeof sp.endDate === "string" ? sp.endDate : undefined;
  const userId = typeof sp.user === "string" ? sp.user : undefined;
  const parsedPage = typeof sp.page === "string" ? Number.parseInt(sp.page, 10) : 1;
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const pageSize = 100;
  const from = (page - 1) * pageSize;
  const to = page * pageSize - 1;

  const isDemo = await isDemoMode();
  let logs: Array<{
    id: string;
    action: string;
    entity_type: string | null;
    entity_id: string | null;
    metadata: Record<string, unknown> | null;
    created_at: string;
    profiles: { full_name: string; role: string } | Array<{ full_name: string; role: string }> | null;
  }> | null = null;
  let allActions: Array<{ action: string }> | null = null;
  let users: Array<{ id: string; full_name: string }> | null = null;
  let filteredCount: number | null = null;

  if (isDemo) {
    logs = [
      {
        id: "demo-audit-1",
        action: "fee.payment.recorded",
        entity_type: "fee_ledger",
        entity_id: "demo-f1",
        metadata: { amount: 12000, receipt_number: "RCP-2026-001" },
        created_at: "2026-04-01T10:00:00Z",
        profiles: { full_name: "Demo Admin", role: "school_admin" },
      },
      {
        id: "demo-audit-2",
        action: "attendance.session.finalized",
        entity_type: "attendance_session",
        entity_id: "demo-att-1",
        metadata: { class_name: "Grade 5 - A", present: 28 },
        created_at: "2026-04-01T09:00:00Z",
        profiles: { full_name: "Priya Sharma", role: "teacher" },
      },
      {
        id: "demo-audit-3",
        action: "school.profile.changed",
        entity_type: "school",
        entity_id: "demo_school",
        metadata: { field: "language", old: "en", new: "te" },
        created_at: "2026-04-01T08:00:00Z",
        profiles: { full_name: "Demo Admin", role: "school_admin" },
      },
    ];
    allActions = logs.map((l) => ({ action: l.action }));
    users = [
      { id: "demo-profile-id", full_name: "Demo Admin" },
      { id: "demo-teacher-1", full_name: "Priya Sharma" },
    ];
    filteredCount = logs.length;
  } else {
    const supabase = await createClient();

    let logsQuery = supabase
      .from("audit_log")
      .select(
        `
        id,
        action,
        entity_type,
        entity_id,
        metadata,
        created_at,
        profiles!audit_log_profile_id_fkey ( full_name, role )
      `
      )
      .eq("tenant_id", ctx.tenantId)
      .order("created_at", { ascending: false })
      .range(from, to);

    let filteredCountQuery = supabase
      .from("audit_log")
      .select("id", { count: "estimated", head: true })
      .eq("tenant_id", ctx.tenantId);

    if (startDate) {
      logsQuery = logsQuery.gte("created_at", `${startDate}T00:00:00.000Z`);
      filteredCountQuery = filteredCountQuery.gte("created_at", `${startDate}T00:00:00.000Z`);
    }
    if (endDate) {
      logsQuery = logsQuery.lte("created_at", `${endDate}T23:59:59.999Z`);
      filteredCountQuery = filteredCountQuery.lte("created_at", `${endDate}T23:59:59.999Z`);
    }
    if (userId) {
      logsQuery = logsQuery.eq("profile_id", userId);
      filteredCountQuery = filteredCountQuery.eq("profile_id", userId);
    }

    const [logsRes, allActionsRes, usersRes, countRes] = await Promise.all([
      logsQuery,
      supabase
        .from("audit_log")
        .select("action", { count: "estimated" })
        .eq("tenant_id", ctx.tenantId),
      supabase
        .from("profiles")
        .select("id, full_name")
        .eq("tenant_id", ctx.tenantId)
        .is("deleted_at", null)
        .order("full_name", { ascending: true }),
      filteredCountQuery,
    ]);
    logs = logsRes.data;
    allActions = allActionsRes.data;
    users = usersRes.data;
    filteredCount = countRes.count;
  }

  const totalFiltered = filteredCount ?? 0;
  const hasNextPage = page * pageSize < totalFiltered;
  const hasPrevPage = page > 1;

  const paginationParams = new URLSearchParams();
  if (startDate) paginationParams.set("startDate", startDate);
  if (endDate) paginationParams.set("endDate", endDate);
  if (userId) paginationParams.set("user", userId);

  const prevParams = new URLSearchParams(paginationParams.toString());
  prevParams.set("page", String(page - 1));

  const nextParams = new URLSearchParams(paginationParams.toString());
  nextParams.set("page", String(page + 1));

  // Aggregate all-time counts by action type for summary cards
  const actionCounts: Record<string, number> = {};
  for (const row of allActions ?? []) {
    actionCounts[row.action] = (actionCounts[row.action] ?? 0) + 1;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-charcoal">Audit Log</h1>
        <p className="mt-1 text-sm text-gray-inst">
          Track all administrative actions across your institution
        </p>
      </div>

      <LogFilters
        users={(users ?? []).map((u) => ({ id: u.id, full_name: u.full_name }))}
        startDate={startDate}
        endDate={endDate}
        userId={userId}
      />

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {Object.entries(actionCounts)
          .sort(([, a], [, b]) => b - a)
          .slice(0, 4)
          .map(([action, count]) => {
            const meta = getActionMeta(action);
            const Icon = meta.icon;
            return (
              <div
                key={action}
                className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="flex items-center gap-2">
                  <div className={`rounded-lg p-2 ${meta.color}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <span className="text-2xl font-bold text-charcoal">
                    {count}
                  </span>
                </div>
                <p className="mt-1 text-xs text-gray-inst">{meta.label}</p>
              </div>
            );
          })}
      </div>

      {/* Timeline */}
      <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-100 px-5 py-3">
          <h2 className="text-sm font-semibold text-charcoal">
            Recent Activity
          </h2>
        </div>
        <div className="divide-y divide-gray-50">
          {(logs ?? []).length === 0 ? (
            <div className="px-5 py-8 text-center text-sm text-gray-inst">
              No audit entries yet. Actions will appear here once recorded.
            </div>
          ) : (
            (logs ?? []).map((log) => {
              const meta = getActionMeta(log.action);
              const Icon = meta.icon;
              const profile = (
                Array.isArray(log.profiles) ? log.profiles[0] : log.profiles
              ) as { full_name: string; role: string } | null;
              const metadata = log.metadata as Record<string, unknown> | null;
              const metadataEntries = metadata ? getRenderableMetadata(metadata) : [];

              return (
                <div
                  key={log.id}
                  className="flex items-start gap-3 px-5 py-3 hover:bg-gray-50/50 transition-colors"
                >
                  <div className={`mt-0.5 rounded-lg p-2 ${meta.color}`}>
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-charcoal">
                      <span className="font-medium">
                        {profile?.full_name ?? "Unknown User"}
                      </span>{" "}
                      <span className="text-gray-inst">{meta.label}</span>
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-gray-inst">
                      <span>{formatDate(log.created_at)}</span>
                      {log.entity_type && (
                        <>
                          <span className="text-gray-300">·</span>
                          <span className="capitalize">{log.entity_type}</span>
                        </>
                      )}
                      {profile?.role && (
                        <>
                          <span className="text-gray-300">·</span>
                          <span className="rounded bg-gray-100 px-1.5 py-0.5 capitalize">
                            {profile.role.replace("_", " ")}
                          </span>
                        </>
                      )}
                    </div>
                    {metadata && Object.keys(metadata).length > 0 && (
                      <details className="mt-1">
                        <summary className="cursor-pointer text-xs font-medium text-indigo-brand">
                          View Payload
                        </summary>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {metadataEntries.length > 0 ? (
                            metadataEntries.map(([k, v]) => (
                              <span
                                key={k}
                                className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-inst"
                              >
                                {k}: {String(v)}
                              </span>
                            ))
                          ) : (
                            <span className="rounded bg-gray-100 px-1.5 py-0.5 text-xs text-gray-inst">
                              Payload hidden (large or non-compact values)
                            </span>
                          )}
                        </div>
                      </details>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
        <div className="flex items-center justify-between border-t border-gray-100 px-5 py-3">
          <p className="text-xs text-gray-inst">
            Page {page} · Showing {(logs ?? []).length} of {totalFiltered} entries
          </p>
          <div className="flex items-center gap-2">
            {hasPrevPage ? (
              <Link
                href={`/dashboard/audit?${prevParams.toString()}`}
                className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-charcoal transition-colors hover:bg-gray-50"
              >
                Previous
              </Link>
            ) : (
              <span className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-1.5 text-sm text-gray-400">
                Previous
              </span>
            )}

            {hasNextPage ? (
              <Link
                href={`/dashboard/audit?${nextParams.toString()}`}
                className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm text-charcoal transition-colors hover:bg-gray-50"
              >
                Next
              </Link>
            ) : (
              <span className="rounded-lg border border-gray-100 bg-gray-50 px-3 py-1.5 text-sm text-gray-400">
                Next
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
