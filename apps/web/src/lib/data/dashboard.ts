import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_DASHBOARD_KPIS, DEMO_RECENT_ACTIVITY, DEMO_ATTENDANCE_OVERVIEW } from "@/lib/data/demo-seed";

export async function getDashboardKPIs() {
  if (await isDemoMode()) return DEMO_DASHBOARD_KPIS;
  const supabase = await createClient();

  // Total students
  const { count: totalStudents } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "student")
    .eq("status", "ACTIVE")
    .is("deleted_at", null);

  // Total staff
  const { count: totalStaff } = await supabase
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .in("role", ["school_admin", "teacher", "staff"])
    .eq("status", "ACTIVE")
    .is("deleted_at", null);

  // Today's attendance
  const today = new Date().toISOString().slice(0, 10);
  const { data: todaySessions } = await supabase
    .from("attendance_sessions")
    .select("id")
    .eq("session_date", today);

  const sessionIds = (todaySessions ?? []).map((s) => s.id);
  let presentCount = 0;
  let totalRecords = 0;

  if (sessionIds.length > 0) {
    const { data: records } = await supabase
      .from("attendance_records")
      .select("status_id")
      .in("session_id", sessionIds);

    totalRecords = records?.length ?? 0;
    presentCount = (records ?? []).filter((r) => r.status_id === 1).length;
  }

  const attendancePct =
    totalRecords > 0 ? Math.round((presentCount / totalRecords) * 100) : 0;

  // Pending fees
  const { data: ledgers } = await supabase
    .from("fee_ledgers")
    .select("amount, paid_amount");

  const totalDemand = (ledgers ?? []).reduce(
    (s, l) => s + Number(l.amount),
    0,
  );
  const totalPaid = (ledgers ?? []).reduce(
    (s, l) => s + Number(l.paid_amount ?? 0),
    0,
  );
  const pendingFees = totalDemand - totalPaid;

  return {
    totalStudents: totalStudents ?? 0,
    totalStaff: totalStaff ?? 0,
    attendancePct,
    presentCount,
    totalRecords,
    pendingFees,
  };
}

export async function getRecentActivity() {
  if (await isDemoMode()) return DEMO_RECENT_ACTIVITY;
  const supabase = await createClient();

  const { data: logs } = await supabase
    .from("audit_log")
    .select("id, action, entity_type, metadata, created_at, profile_id")
    .order("created_at", { ascending: false })
    .limit(5);

  if (!logs || logs.length === 0) return [];

  const profileIds = [...new Set(logs.map((l) => l.profile_id))];
  const { data: profiles } = await supabase
    .from("profiles")
    .select("id, full_name")
    .in("id", profileIds);

  const profileMap = new Map(
    (profiles ?? []).map((p) => [p.id, p.full_name]),
  );

  return logs.map((log) => ({
    id: log.id,
    action: log.action,
    entity_type: log.entity_type,
    actor_name: profileMap.get(log.profile_id) ?? "Unknown",
    metadata: log.metadata as Record<string, unknown> | null,
    created_at: log.created_at,
  }));
}

export async function getAttendanceOverview() {
  if (await isDemoMode()) return DEMO_ATTENDANCE_OVERVIEW;
  const supabase = await createClient();

  const { data: classes } = await supabase
    .from("classes")
    .select("id, name, section")
    .is("deleted_at", null);

  const today = new Date().toISOString().slice(0, 10);
  const rows = [];

  for (const cls of classes ?? []) {
    const { data: session } = await supabase
      .from("attendance_sessions")
      .select("id, status, session_date")
      .eq("class_id", cls.id)
      .order("session_date", { ascending: false })
      .limit(1)
      .maybeSingle();

    let present = 0;
    let total = 0;

    if (session) {
      const { data: records } = await supabase
        .from("attendance_records")
        .select("status_id")
        .eq("session_id", session.id);

      total = records?.length ?? 0;
      present = (records ?? []).filter((r) => r.status_id === 1).length;
    }

    rows.push({
      className: `${cls.name} — ${cls.section}`,
      present,
      total,
      date: session
        ? new Date(session.session_date).toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          })
        : "Not marked",
      status: (session?.status ?? "open") as "open" | "finalized",
    });
  }

  return rows;
}
