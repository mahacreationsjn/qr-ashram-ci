import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_ATTENDANCE_SESSIONS, DEMO_ATTENDANCE_SUMMARY } from "@/lib/data/demo-seed";

export interface AttendanceSessionDetail {
  id: string;
  class_name: string;
  section: string;
  session_date: string;
  session_type: "regular" | "exam" | "event";
  status: "open" | "finalized";
  marked_by_name: string;
  marked_at: string | null;
  records: Array<{
    id: string;
    student_name: string;
    roll_number: string | null;
    status_id: number;
    marked_at: string | null;
    remarks: string | null;
  }>;
  logs: Array<{
    id: string;
    record_student: string;
    previous_status: number;
    new_status: number;
    changed_by_name: string;
    changed_at: string;
    reason: string | null;
  }>;
}

export interface AttendanceClassOption {
  id: string;
  label: string;
}

export async function getAttendanceClasses(): Promise<AttendanceClassOption[]> {
  if (await isDemoMode()) {
    const seen = new Set<string>();
    return DEMO_ATTENDANCE_SESSIONS
      .filter((s) => { const hit = seen.has(s.class_name); seen.add(s.class_name); return !hit; })
      .map((s) => ({ id: s.class_name, label: s.section ? `${s.class_name} — ${s.section}` : s.class_name }));
  }

  const supabase = await createClient();
  const { data } = await supabase
    .from("classes")
    .select("id, name, section")
    .order("name");

  return (data ?? []).map((c) => ({
    id: c.id,
    label: c.section ? `${c.name} — ${c.section}` : c.name,
  }));
}

export interface GetAttendanceSessionsParams {
  date?: string;
  classId?: string;
  status?: string;
}

export async function getAttendanceSessions(params: GetAttendanceSessionsParams = {}) {
  const { date, classId, status } = params;

  if (await isDemoMode()) {
    let sessions = DEMO_ATTENDANCE_SESSIONS.map(s => ({
      ...s,
      class_name: s.class_name,
      session_date: s.session_date,
      session_type: "regular" as const,
      marked_by_name: s.marker_name,
      marked_at: new Date().toISOString(),
      total_students: s.total,
      present: s.present,
    }));
    if (date) sessions = sessions.filter((s) => s.session_date === date);
    if (classId) sessions = sessions.filter((s) => s.class_name === classId);
    if (status) sessions = sessions.filter((s) => s.status === status);
    return sessions;
  }

  const supabase = await createClient();

  let query = supabase
    .from("attendance_sessions")
    .select(`
      id,
      session_date,
      session_type,
      status,
      marked_at,
      class_id,
      classes (
        name,
        section
      ),
      marker:marked_by (
        full_name
      )
    `)
    .order("session_date", { ascending: false })
    .limit(100);

  if (date) query = query.eq("session_date", date);
  if (classId) query = query.eq("class_id", classId);
  if (status) query = query.eq("status", status);

  const { data, error } = await query;

  if (error) throw error;

  // Get attendance counts per session
  const sessionIds = (data ?? []).map((s) => s.id);

  const { data: records } = await supabase
    .from("attendance_records")
    .select("session_id, status_id")
    .in("session_id", sessionIds.length > 0 ? sessionIds : ["__none__"]);

  const countMap = new Map<string, { total: number; present: number }>();
  for (const r of records ?? []) {
    const entry = countMap.get(r.session_id) ?? { total: 0, present: 0 };
    entry.total++;
    if (r.status_id === 1) entry.present++; // status_id 1 = Present
    countMap.set(r.session_id, entry);
  }

  return (data ?? []).map((s) => {
    const cls = s.classes as unknown as { name: string; section: string } | null;
    const marker = s.marker as unknown as { full_name: string } | null;
    const counts = countMap.get(s.id) ?? { total: 0, present: 0 };

    return {
      id: s.id,
      class_name: cls?.name ?? "",
      section: cls?.section ?? "",
      session_date: s.session_date,
      session_type: s.session_type as "regular" | "exam" | "event",
      status: s.status as "open" | "finalized",
      marked_by_name: marker?.full_name ?? "",
      marked_at: s.marked_at,
      total_students: counts.total,
      present: counts.present,
    };
  });
}

export async function getAttendanceSummary() {
  if (await isDemoMode()) return { sessionsToday: DEMO_ATTENDANCE_SUMMARY.totalSessions, presentPct: `${DEMO_ATTENDANCE_SUMMARY.presentPct}%`, absentToday: DEMO_ATTENDANCE_SUMMARY.absentCount, pendingSessions: DEMO_ATTENDANCE_SUMMARY.pendingSessions };
  const supabase = await createClient();
  const today = new Date().toISOString().split("T")[0];

  // Today's sessions
  const { count: sessionsToday } = await supabase
    .from("attendance_sessions")
    .select("id", { count: "exact", head: true })
    .eq("session_date", today);

  // Today's records
  const { data: todaySessions } = await supabase
    .from("attendance_sessions")
    .select("id")
    .eq("session_date", today);

  const todayIds = (todaySessions ?? []).map((s) => s.id);

  let presentToday = 0;
  let absentToday = 0;

  if (todayIds.length > 0) {
    const { data: todayRecords } = await supabase
      .from("attendance_records")
      .select("status_id")
      .in("session_id", todayIds);

    for (const r of todayRecords ?? []) {
      if (r.status_id === 1) presentToday++;
      else absentToday++;
    }
  }

  const totalToday = presentToday + absentToday;
  const presentPct = totalToday > 0 ? Math.round((presentToday / totalToday) * 100) : 0;

  // Pending (open) sessions
  const { count: pendingSessions } = await supabase
    .from("attendance_sessions")
    .select("id", { count: "exact", head: true })
    .eq("status", "open");

  return {
    sessionsToday: sessionsToday ?? 0,
    presentPct: `${presentPct}%`,
    absentToday,
    pendingSessions: pendingSessions ?? 0,
  };
}

export async function getAttendanceSessionDetail(
  sessionId: string
): Promise<AttendanceSessionDetail | null> {
  if (await isDemoMode()) {
    const demoSession = DEMO_ATTENDANCE_SESSIONS.find((session) => session.id === sessionId)
      ?? DEMO_ATTENDANCE_SESSIONS[0];

    if (!demoSession) {
      return null;
    }

    return {
      id: demoSession.id,
      class_name: demoSession.class_name,
      section: demoSession.section,
      session_date: demoSession.session_date,
      session_type: "regular",
      status: demoSession.status,
      marked_by_name: demoSession.marker_name,
      marked_at: new Date().toISOString(),
      records: [
        {
          id: `${demoSession.id}-record-1`,
          student_name: "Demo Student",
          roll_number: "D-001",
          status_id: 1,
          marked_at: new Date().toISOString(),
          remarks: null,
        },
      ],
      logs: [],
    };
  }

  const supabase = await createClient();

  const { data: session, error: sessionError } = await supabase
    .from("attendance_sessions")
    .select(`
      id,
      session_date,
      session_type,
      status,
      marked_at,
      class_id,
      marked_by,
      classes (
        name,
        section
      )
    `)
    .eq("id", sessionId)
    .maybeSingle();

  if (sessionError || !session) {
    return null;
  }

  const classInfo = session.classes as unknown as { name: string; section: string | null } | null;

  const { data: records, error: recordsError } = await supabase
    .from("attendance_records")
    .select("id, student_id, status_id, marked_at, remarks")
    .eq("session_id", sessionId)
    .order("created_at", { ascending: true });

  if (recordsError) {
    throw recordsError;
  }

  const studentIds = [...new Set((records ?? []).map((record) => record.student_id))];
  const markerIds = [session.marked_by, ...(records ?? []).map(() => null)]
    .filter(Boolean) as string[];

  const [studentProfilesResult, studentExtensionsResult, logRowsResult, markerProfilesResult] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", studentIds.length > 0 ? studentIds : ["__none__"]),
    supabase
      .from("student_extensions")
      .select("profile_id, roll_number")
      .in("profile_id", studentIds.length > 0 ? studentIds : ["__none__"]),
    supabase
      .from("attendance_logs")
      .select("id, record_id, previous_status, new_status, changed_by, changed_at, reason")
      .in("record_id", (records ?? []).map((record) => record.id).length > 0 ? (records ?? []).map((record) => record.id) : ["__none__"])
      .order("changed_at", { ascending: false }),
    supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", markerIds.length > 0 ? markerIds : ["__none__"]),
  ]);

  if (studentProfilesResult.error) throw studentProfilesResult.error;
  if (studentExtensionsResult.error) throw studentExtensionsResult.error;
  if (logRowsResult.error) throw logRowsResult.error;
  if (markerProfilesResult.error) throw markerProfilesResult.error;

  const profileMap = new Map(
    (studentProfilesResult.data ?? []).map((profile) => [profile.id, profile.full_name])
  );
  const rollMap = new Map(
    (studentExtensionsResult.data ?? []).map((extension) => [extension.profile_id, extension.roll_number])
  );
  const markerMap = new Map(
    (markerProfilesResult.data ?? []).map((profile) => [profile.id, profile.full_name])
  );

  const logs = logRowsResult.data ?? [];
  const changedByIds = [...new Set(logs.map((log) => log.changed_by).filter(Boolean))] as string[];

  let changedByMap = new Map<string, string>();
  if (changedByIds.length > 0) {
    const { data: changedByProfiles, error: changedByError } = await supabase
      .from("profiles")
      .select("id, full_name")
      .in("id", changedByIds);

    if (changedByError) {
      throw changedByError;
    }

    changedByMap = new Map(
      (changedByProfiles ?? []).map((profile) => [profile.id, profile.full_name])
    );
  }

  const recordNameMap = new Map(
    (records ?? []).map((record) => [record.id, profileMap.get(record.student_id) ?? "Student"])
  );

  return {
    id: session.id,
    class_name: classInfo?.name ?? "",
    section: classInfo?.section ?? "",
    session_date: session.session_date,
    session_type: session.session_type as "regular" | "exam" | "event",
    status: session.status as "open" | "finalized",
    marked_by_name: markerMap.get(session.marked_by) ?? "Unknown",
    marked_at: session.marked_at,
    records: (records ?? []).map((record) => ({
      id: record.id,
      student_name: profileMap.get(record.student_id) ?? "Student",
      roll_number: rollMap.get(record.student_id) ?? null,
      status_id: record.status_id,
      marked_at: record.marked_at,
      remarks: record.remarks,
    })),
    logs: logs.map((log) => ({
      id: log.id,
      record_student: recordNameMap.get(log.record_id) ?? "Student",
      previous_status: log.previous_status,
      new_status: log.new_status,
      changed_by_name: changedByMap.get(log.changed_by) ?? "Unknown",
      changed_at: log.changed_at,
      reason: log.reason,
    })),
  };
}
