import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_COMMUNICATIONS, DEMO_COMM_SUMMARY } from "@/lib/data/demo-seed";

export async function getCommunications() {
  if (await isDemoMode()) return DEMO_COMMUNICATIONS.map(c => ({ ...c, sent_by_name: "Dr. Priya Mehta", target_label: c.target_type === "all" ? "All Parents" : (c.target_value ?? "Class"), recipient_count: c.total_recipients, delivered_count: c.delivered, read_count: c.read }));
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("communications")
    .select(`
      id,
      title,
      body,
      target_type,
      target_value,
      channel,
      status,
      sent_at,
      created_at,
      sent_by:profiles!communications_sent_by_fkey (
        full_name
      )
    `)
    .order("created_at", { ascending: false });

  if (error) throw error;

  // Get recipient counts per communication
  const commIds = (data ?? []).map((c) => c.id);

  const { data: recipients } = await supabase
    .from("communication_recipients")
    .select("communication_id, delivered_at, read_at")
    .in("communication_id", commIds.length > 0 ? commIds : ["__none__"]);

  const recipientMap = new Map<string, { total: number; delivered: number; read: number }>();
  for (const r of recipients ?? []) {
    const entry = recipientMap.get(r.communication_id) ?? { total: 0, delivered: 0, read: 0 };
    entry.total++;
    if (r.delivered_at) entry.delivered++;
    if (r.read_at) entry.read++;
    recipientMap.set(r.communication_id, entry);
  }

  // Resolve target labels
  function getTargetLabel(targetType: string, targetValue: string | null): string {
    if (targetType === "all") return "All Parents";
    if (targetType === "class") return targetValue ?? "Class";
    if (targetType === "role") return targetValue ?? "Role";
    if (targetType === "individual") return targetValue ?? "Individual";
    return targetType;
  }

  return (data ?? []).map((c) => {
    const sender = c.sent_by as unknown as { full_name: string } | null;
    const counts = recipientMap.get(c.id) ?? { total: 0, delivered: 0, read: 0 };

    return {
      id: c.id,
      title: c.title,
      body: c.body,
      sent_by_name: sender?.full_name ?? "",
      target_type: c.target_type as "all" | "class" | "role" | "individual",
      target_label: getTargetLabel(c.target_type, c.target_value),
      channel: c.channel as "in_app" | "sms" | "email",
      status: c.status as "sent" | "draft" | "failed",
      sent_at: c.sent_at,
      recipient_count: counts.total,
      delivered_count: counts.delivered,
      read_count: counts.read,
    };
  });
}

export async function getCommunicationSummary() {
  if (await isDemoMode()) return { totalSent: String(DEMO_COMM_SUMMARY.totalSent), draftCount: String(DEMO_COMM_SUMMARY.drafts), totalRecipients: String(DEMO_COMM_SUMMARY.totalRecipients), readRate: `${DEMO_COMM_SUMMARY.readRate}%` };
  const supabase = await createClient();

  const { data: comms } = await supabase
    .from("communications")
    .select("id, status");

  const totalSent = (comms ?? []).filter((c) => c.status === "sent").length;
  const draftCount = (comms ?? []).filter((c) => c.status === "draft").length;

  const sentIds = (comms ?? []).filter((c) => c.status === "sent").map((c) => c.id);

  const { data: recipients } = await supabase
    .from("communication_recipients")
    .select("delivered_at, read_at")
    .in("communication_id", sentIds.length > 0 ? sentIds : ["__none__"]);

  const totalRecipients = recipients?.length ?? 0;
  const readCount = (recipients ?? []).filter((r) => r.read_at).length;
  const readRate = totalRecipients > 0 ? Math.round((readCount / totalRecipients) * 100) : 0;

  return {
    totalSent: String(totalSent),
    draftCount: String(draftCount),
    totalRecipients: String(totalRecipients),
    readRate: `${readRate}%`,
  };
}
