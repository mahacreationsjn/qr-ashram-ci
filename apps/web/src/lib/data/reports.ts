import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_ATTENDANCE_REPORT, DEMO_FEE_REPORT, DEMO_ENROLLMENT_REPORT, DEMO_COMMUNICATIONS_REPORT } from "@/lib/data/demo-seed";

export async function getAttendanceReport(startDate?: string, endDate?: string) {
  if (await isDemoMode()) return DEMO_ATTENDANCE_REPORT;
  const supabase = await createClient();

  // Class-wise attendance breakdown
  const { data: classes } = await supabase
    .from("classes")
    .select("id, name, section")
    .is("deleted_at", null);

  const classStats = [];

  for (const cls of classes ?? []) {
    const { count: studentCount } = await supabase
      .from("class_students")
      .select("id", { count: "exact", head: true })
      .eq("class_id", cls.id)
      .is("deleted_at", null);

    let sessionsQuery = supabase
      .from("attendance_sessions")
      .select("id")
      .eq("class_id", cls.id);

    if (startDate) {
      sessionsQuery = sessionsQuery.gte("session_date", startDate);
    }
    if (endDate) {
      sessionsQuery = sessionsQuery.lte("session_date", endDate);
    }

    const { data: sessions } = await sessionsQuery;

    const sessionIds = (sessions ?? []).map((s) => s.id);
    let totalPresent = 0;
    let totalAbsent = 0;
    let totalLate = 0;
    let totalRecords = 0;

    if (sessionIds.length > 0) {
      const { data: records } = await supabase
        .from("attendance_records")
        .select("status_id")
        .in("session_id", sessionIds);

      for (const r of records ?? []) {
        totalRecords++;
        if (r.status_id === 1) totalPresent++;
        else if (r.status_id === 2) totalAbsent++;
        else if (r.status_id === 3) totalLate++;
      }
    }

    classStats.push({
      class_name: `${cls.name} — ${cls.section}`,
      total_sessions: sessions?.length ?? 0,
      avg_present: totalRecords > 0 ? Math.round((totalPresent / totalRecords) * 100) : 0,
      avg_absent: totalRecords > 0 ? Math.round((totalAbsent / totalRecords) * 100) : 0,
      avg_late: totalRecords > 0 ? Math.round((totalLate / totalRecords) * 100) : 0,
      students: studentCount ?? 0,
    });
  }

  // Overall stats
  const totalSessions = classStats.reduce((s, c) => s + c.total_sessions, 0);
  const avgAttendance = classStats.length > 0
    ? Math.round(classStats.reduce((s, c) => s + c.avg_present, 0) / classStats.length)
    : 0;

  return {
    classStats,
    totalSessions,
    avgAttendance,
    totalClasses: classes?.length ?? 0,
  };
}

export async function getFeeReport(startDate?: string, endDate?: string) {
  if (await isDemoMode()) return DEMO_FEE_REPORT;
  const supabase = await createClient();

  let ledgersQuery = supabase
    .from("fee_ledgers")
    .select("fee_type, amount, paid_amount, status, due_date");

  if (startDate) {
    ledgersQuery = ledgersQuery.gte("due_date", startDate);
  }
  if (endDate) {
    ledgersQuery = ledgersQuery.lte("due_date", endDate);
  }

  const { data: ledgers } = await ledgersQuery;

  const totalDemand = (ledgers ?? []).reduce((s, l) => s + Number(l.amount), 0);
  const totalCollected = (ledgers ?? []).reduce((s, l) => s + Number(l.paid_amount ?? 0), 0);
  const outstanding = totalDemand - totalCollected;
  const collectionRate = totalDemand > 0 ? Math.round((totalCollected / totalDemand) * 100) : 0;
  const overdueCount = (ledgers ?? []).filter((l) => l.status === "overdue").length;

  // By fee type
  const typeMap = new Map<string, { demand: number; collected: number }>();
  for (const l of ledgers ?? []) {
    const entry = typeMap.get(l.fee_type) ?? { demand: 0, collected: 0 };
    entry.demand += Number(l.amount);
    entry.collected += Number(l.paid_amount ?? 0);
    typeMap.set(l.fee_type, entry);
  }

  const byType = Array.from(typeMap.entries()).map(([type, v]) => ({
    type,
    demand: v.demand,
    collected: v.collected,
    outstanding: v.demand - v.collected,
  }));

  // Payment method breakdown
  let transactionsQuery = supabase
    .from("fee_transactions")
    .select("payment_method, amount, created_at");

  if (startDate) {
    transactionsQuery = transactionsQuery.gte("created_at", `${startDate}T00:00:00.000Z`);
  }
  if (endDate) {
    transactionsQuery = transactionsQuery.lte("created_at", `${endDate}T23:59:59.999Z`);
  }

  const { data: transactions } = await transactionsQuery;

  const methodMap = new Map<string, { amount: number; count: number }>();
  for (const t of transactions ?? []) {
    const entry = methodMap.get(t.payment_method) ?? { amount: 0, count: 0 };
    entry.amount += Number(t.amount);
    entry.count++;
    methodMap.set(t.payment_method, entry);
  }

  const byMethod = Array.from(methodMap.entries()).map(([method, v]) => ({
    method: method.charAt(0).toUpperCase() + method.slice(1),
    amount: v.amount,
    count: v.count,
  }));

  return {
    collection: { total_demand: totalDemand, total_collected: totalCollected, outstanding, collection_rate: collectionRate, overdue_count: overdueCount },
    byType,
    byMethod,
  };
}

export async function getEnrollmentReport() {
  if (await isDemoMode()) return DEMO_ENROLLMENT_REPORT;
  const supabase = await createClient();

  const { data: students } = await supabase
    .from("profiles")
    .select(`
      id,
      status,
      student_extensions!student_extensions_profile_id_fkey ( gender )
    `)
    .eq("role", "student")
    .is("deleted_at", null);

  const total = students?.length ?? 0;
  const active = (students ?? []).filter((s) => s.status === "ACTIVE").length;
  const inactive = total - active;
  let male = 0;
  let female = 0;

  for (const s of students ?? []) {
    const ext = Array.isArray(s.student_extensions) ? s.student_extensions[0] : s.student_extensions;
    if (ext?.gender === "MALE") male++;
    else if (ext?.gender === "FEMALE") female++;
  }

  // By class
  const { data: classes } = await supabase
    .from("classes")
    .select("id, name, section")
    .is("deleted_at", null);

  const byClass = [];
  for (const cls of classes ?? []) {
    const { data: classStudents } = await supabase
      .from("class_students")
      .select("student_profile_id")
      .eq("class_id", cls.id)
      .is("deleted_at", null);

    const studentIds = (classStudents ?? []).map((cs) => cs.student_profile_id);
    let classMale = 0;
    let classFemale = 0;

    if (studentIds.length > 0) {
      const { data: exts } = await supabase
        .from("student_extensions")
        .select("gender")
        .in("profile_id", studentIds);

      for (const e of exts ?? []) {
        if (e.gender === "MALE") classMale++;
        else if (e.gender === "FEMALE") classFemale++;
      }
    }

    byClass.push({
      class_name: `${cls.name} — ${cls.section}`,
      students: studentIds.length,
      male: classMale,
      female: classFemale,
    });
  }

  return {
    enrollment: { total_students: total, active, inactive, new_this_year: total, male, female },
    byClass,
  };
}

export async function getCommunicationsReport() {
  if (await isDemoMode()) return DEMO_COMMUNICATIONS_REPORT;
  const supabase = await createClient();

  const { data: comms } = await supabase
    .from("communications")
    .select(`
      id,
      title,
      target_type,
      target_value,
      channel,
      status,
      sent_at,
      created_at
    `)
    .eq("status", "sent")
    .order("sent_at", { ascending: false });

  // Recipient stats
  const commIds = (comms ?? []).map((c) => c.id);

  const { data: recipients } = await supabase
    .from("communication_recipients")
    .select("communication_id, delivered, read_at")
    .in("communication_id", commIds.length > 0 ? commIds : ["__none__"]);

  const totalRecipients = recipients?.length ?? 0;
  const delivered = (recipients ?? []).filter((r) => r.delivered).length;
  const read = (recipients ?? []).filter((r) => r.read_at).length;
  const deliveryRate = totalRecipients > 0 ? Math.round((delivered / totalRecipients) * 100) : 0;
  const readRate = totalRecipients > 0 ? Math.round((read / totalRecipients) * 100) : 0;

  // By channel
  const channelMap = new Map<string, { sent: number; delivered: number; read: number }>();
  for (const c of comms ?? []) {
    const label = c.channel === "in_app" ? "In-App" : c.channel === "sms" ? "SMS" : "Email";
    const entry = channelMap.get(label) ?? { sent: 0, delivered: 0, read: 0 };
    entry.sent++;
    channelMap.set(label, entry);
  }

  // Distribute recipient stats by channel
  for (const r of recipients ?? []) {
    const comm = (comms ?? []).find((c) => c.id === r.communication_id);
    if (!comm) continue;
    const label = comm.channel === "in_app" ? "In-App" : comm.channel === "sms" ? "SMS" : "Email";
    const entry = channelMap.get(label);
    if (!entry) continue;
    if (r.delivered) entry.delivered++;
    if (r.read_at) entry.read++;
  }

  const byChannel = [
    channelMap.get("In-App") ?? { sent: 0, delivered: 0, read: 0 },
    channelMap.get("SMS") ?? { sent: 0, delivered: 0, read: 0 },
    channelMap.get("Email") ?? { sent: 0, delivered: 0, read: 0 },
  ].map((v, i) => ({
    channel: ["In-App", "SMS", "Email"][i],
    ...v,
  }));

  // Per-comm stats for recent messages
  const recipientsByComm = new Map<string, { total: number; delivered: number; read: number }>();
  for (const r of recipients ?? []) {
    const entry = recipientsByComm.get(r.communication_id) ?? { total: 0, delivered: 0, read: 0 };
    entry.total++;
    if (r.delivered) entry.delivered++;
    if (r.read_at) entry.read++;
    recipientsByComm.set(r.communication_id, entry);
  }

  const recent = (comms ?? []).slice(0, 10).map((c) => {
    const counts = recipientsByComm.get(c.id) ?? { total: 0, delivered: 0, read: 0 };
    return {
      title: c.title,
      target: c.target_type === "all" ? "All Parents" : (c.target_value ?? c.target_type),
      channel: c.channel === "in_app" ? "In-App" : c.channel === "sms" ? "SMS" : "Email",
      sent_at: c.sent_at,
      recipients: counts.total,
      delivered: counts.delivered,
      read: counts.read,
    };
  });

  return {
    stats: {
      total_sent: comms?.length ?? 0,
      total_recipients: totalRecipients,
      delivered,
      read,
      delivery_rate: deliveryRate,
      read_rate: readRate,
    },
    byChannel,
    recent,
  };
}
