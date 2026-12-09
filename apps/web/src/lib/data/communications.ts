import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_COMMUNICATIONS, DEMO_COMM_SUMMARY } from "@/lib/data/demo-seed";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface GetCommunicationsParams {
  channel?: string;
  status?: string;
  target?: string;
}

type CommunicationRecipientSummary = {
  total: number;
  delivered: number;
  read: number;
};

function getTargetLabel(targetType: string, targetValue: string | null): string {
  if (targetType === "all") return "All Parents";
  if (targetType === "class") return targetValue ?? "Class";
  if (targetType === "role") return targetValue ?? "Role";
  if (targetType === "individual") return targetValue ?? "Individual";
  return targetType;
}

async function resolveTargetLabels(
  supabase: Awaited<ReturnType<typeof createClient>>,
  communications: Array<{
    id: string;
    target_type: string;
    target_value: string | null;
  }>
) {
  const classIds = [...new Set(
    communications
      .filter(
        (communication) =>
          communication.target_type === "class" &&
          communication.target_value !== null &&
          UUID_PATTERN.test(communication.target_value)
      )
      .map((communication) => communication.target_value as string)
  )];
  const profileIds = [...new Set(
    communications
      .filter(
        (communication) =>
          communication.target_type === "individual" &&
          communication.target_value !== null &&
          UUID_PATTERN.test(communication.target_value)
      )
      .map((communication) => communication.target_value as string)
  )];

  const [classesResult, profilesResult] = await Promise.all([
    classIds.length > 0
      ? supabase
        .from("classes")
        .select("id, name, section")
        .in("id", classIds)
      : Promise.resolve({ data: [], error: null }),
    profileIds.length > 0
      ? supabase
        .from("profiles")
        .select("id, full_name")
        .in("id", profileIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (classesResult.error) throw classesResult.error;
  if (profilesResult.error) throw profilesResult.error;

  const classMap = new Map(
    (classesResult.data ?? []).map((cls) => [cls.id, cls.section ? `${cls.name} — ${cls.section}` : cls.name])
  );
  const profileMap = new Map(
    (profilesResult.data ?? []).map((profile) => [profile.id, profile.full_name])
  );

  return new Map(
    communications.map((communication) => {
      if (communication.target_type === "class") {
        return [communication.id, classMap.get(communication.target_value ?? "") ?? getTargetLabel(communication.target_type, communication.target_value)] as const;
      }

      if (communication.target_type === "individual") {
        return [communication.id, profileMap.get(communication.target_value ?? "") ?? getTargetLabel(communication.target_type, communication.target_value)] as const;
      }

      return [communication.id, getTargetLabel(communication.target_type, communication.target_value)] as const;
    })
  );
}

function countRecipients(
  recipients: Array<{ communication_id: string; delivered: boolean | null; read_at: string | null }>
): Map<string, CommunicationRecipientSummary> {
  const recipientMap = new Map<string, CommunicationRecipientSummary>();

  for (const recipient of recipients) {
    const entry = recipientMap.get(recipient.communication_id) ?? { total: 0, delivered: 0, read: 0 };
    entry.total += 1;
    if (recipient.delivered) entry.delivered += 1;
    if (recipient.read_at) entry.read += 1;
    recipientMap.set(recipient.communication_id, entry);
  }

  return recipientMap;
}

export async function getCommunications({
  channel,
  status,
  target,
}: GetCommunicationsParams = {}) {
  if (await isDemoMode()) {
    const allComms = DEMO_COMMUNICATIONS.map((c) => ({
      ...c,
      sent_by_name: "Dr. Priya Mehta",
      target_label: c.target_type === "all" ? "All Parents" : (c.target_value ?? "Class"),
      recipient_count: c.total_recipients,
      delivered_count: c.delivered,
      read_count: c.read,
    }));
    return allComms.filter((c) => {
      if (channel && c.channel !== channel) return false;
      if (status && c.status !== status) return false;
      if (target && c.target_type !== target) return false;
      return true;
    });
  }

  const supabase = await createClient();

  let queryBuilder = supabase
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
    `);

  if (channel) queryBuilder = queryBuilder.eq("channel", channel);
  if (status) queryBuilder = queryBuilder.eq("status", status);
  if (target) queryBuilder = queryBuilder.eq("target_type", target);

  const { data, error } = await queryBuilder.order("created_at", { ascending: false });

  if (error) throw error;

  // Get recipient counts per communication
  const commIds = (data ?? []).map((c) => c.id);

  const { data: recipients } = await supabase
    .from("communication_recipients")
    .select("communication_id, delivered, read_at")
    .in("communication_id", commIds.length > 0 ? commIds : ["__none__"]);

  const recipientMap = countRecipients(recipients ?? []);
  const targetLabelMap = await resolveTargetLabels(supabase, data ?? []);

  return (data ?? []).map((c) => {
    const sender = c.sent_by as unknown as { full_name: string } | null;
    const counts = recipientMap.get(c.id) ?? { total: 0, delivered: 0, read: 0 };

    return {
      id: c.id,
      title: c.title,
      body: c.body,
      sent_by_name: sender?.full_name ?? "",
      target_type: c.target_type as "all" | "class" | "role" | "individual",
      target_label: targetLabelMap.get(c.id) ?? getTargetLabel(c.target_type, c.target_value),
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
    .select("delivered, read_at")
    .in("communication_id", sentIds.length > 0 ? sentIds : ["__none__"]);

  const totalRecipients = recipients?.length ?? 0;
  const deliveredCount = (recipients ?? []).filter((r) => r.delivered).length;
  const readCount = (recipients ?? []).filter((r) => r.read_at).length;
  const deliveryRate = totalRecipients > 0 ? Math.round((deliveredCount / totalRecipients) * 100) : 0;
  const readRate = totalRecipients > 0 ? Math.round((readCount / totalRecipients) * 100) : 0;

  return {
    totalSent: String(totalSent),
    draftCount: String(draftCount),
    totalRecipients: String(totalRecipients),
    deliveryRate: `${deliveryRate}%`,
    readRate: `${readRate}%`,
  };
}

export async function getCommunicationDetail(commId: string) {
  if (await isDemoMode()) {
    const communication = DEMO_COMMUNICATIONS.find((item) => item.id === commId) ?? DEMO_COMMUNICATIONS[0];
    if (!communication) return null;

    const recipients = [
      {
        id: "demo-recipient-1",
        name: "Rajesh Sharma",
        role: "parent",
        delivered: true,
        read_at: communication.status === "sent" ? "2024-03-06T11:30:00Z" : null,
      },
      {
        id: "demo-recipient-2",
        name: "Suresh Patel",
        role: "parent",
        delivered: communication.status === "sent",
        read_at: null,
      },
    ];

    return {
      id: communication.id,
      title: communication.title,
      body: communication.body,
      sent_by_name: "Dr. Priya Mehta",
      target_type: communication.target_type,
      target_label: getTargetLabel(communication.target_type, communication.target_value),
      channel: communication.channel,
      status: communication.status,
      sent_at: communication.sent_at,
      created_at: communication.sent_at,
      recipients,
    };
  }

  const supabase = await createClient();
  const { data: communication, error } = await supabase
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
    .eq("id", commId)
    .maybeSingle();

  if (error || !communication) {
    return null;
  }

  const { data: recipients, error: recipientError } = await supabase
    .from("communication_recipients")
    .select(`
      id,
      delivered,
      read_at,
      recipient:profiles!communication_recipients_recipient_id_fkey (
        full_name,
        role
      )
    `)
    .eq("communication_id", communication.id)
    .order("id", { ascending: true });

  if (recipientError) {
    return null;
  }

  const sender = communication.sent_by as unknown as { full_name: string } | null;
  const targetLabelMap = await resolveTargetLabels(supabase, [communication]);

  return {
    id: communication.id,
    title: communication.title,
    body: communication.body,
    sent_by_name: sender?.full_name ?? "",
    target_type: communication.target_type as "all" | "class" | "role" | "individual",
    target_label: targetLabelMap.get(communication.id) ?? getTargetLabel(communication.target_type, communication.target_value),
    channel: communication.channel as "in_app" | "sms" | "email",
    status: communication.status as "sent" | "draft" | "failed",
    sent_at: communication.sent_at,
    created_at: communication.created_at,
    recipients: (recipients ?? []).map((recipient) => {
      const profile = recipient.recipient as unknown as { full_name: string; role: string } | null;
      return {
        id: recipient.id,
        name: profile?.full_name ?? "Unknown recipient",
        role: profile?.role ?? "unknown",
        delivered: Boolean(recipient.delivered),
        read_at: recipient.read_at,
      };
    }),
  };
}
