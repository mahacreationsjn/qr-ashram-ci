"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { sendCommunicationSchema, parseFormData } from "@/lib/validation";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { redirect } from "next/navigation";

export interface CommunicationActionState {
  error?: string;
  success?: boolean;
}

export async function sendCommunication(
  _prevState: CommunicationActionState,
  formData: FormData
): Promise<CommunicationActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  // Validate input
  const parsed = parseFormData(sendCommunicationSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { title, body, target_type: targetType, target_value: targetValue, channel } = parsed.data;

  if ((targetType === "class" || targetType === "individual") && !targetValue) {
    return { error: "Please select a target for this message." };
  }

  const supabase = await createClient();

  // Deduplication: warn if a similar message was sent in the last 5 minutes
  const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  const { data: recentDups } = await supabase
    .from("communications")
    .select("id, title, sent_at")
    .eq("tenant_id", tenantId)
    .eq("sent_by", ctx.profileId)
    .eq("target_type", targetType)
    .eq("status", "sent")
    .gte("sent_at", fiveMinAgo)
    .ilike("title", title)
    .limit(1);

  // If a forced send flag is NOT set and a duplicate exists, return a warning
  const forceSend = formData.get("_force_send") === "true";
  if (!forceSend && recentDups && recentDups.length > 0) {
    return {
      error: `A similar message "${recentDups[0].title}" was sent ${Math.round((Date.now() - new Date(recentDups[0].sent_at).getTime()) / 1000)}s ago. Resubmit to send anyway.`,
    };
  }

  // 1. Resolve recipients based on target_type
  let recipientIds: string[] = [];

  if (targetType === "all") {
    // All parents in the tenant
    const { data: parents } = await supabase
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("role", "parent")
      .is("deleted_at", null);
    recipientIds = (parents ?? []).map((p) => p.id);
  } else if (targetType === "class") {
    // Validate class via class_students (allowed table) — FK guarantees class_id references a valid class
    const { data: classStudents, error: classStudentsError } = await supabase
      .from("class_students")
      .select("student_profile_id")
      .eq("tenant_id", tenantId)
      .eq("class_id", targetValue!)
      .is("deleted_at", null);

    if (classStudentsError) {
      return { error: safeError("Invalid communication target", classStudentsError) };
    }

    const studentIds = (classStudents ?? []).map((cs) => cs.student_profile_id);

    if (studentIds.length > 0) {
      const { data: links } = await supabase
        .from("parent_student_links")
        .select("parent_profile_id")
        .eq("tenant_id", tenantId)
        .in("student_profile_id", studentIds)
        .is("deleted_at", null);
      recipientIds = [...new Set((links ?? []).map((l) => l.parent_profile_id))];
    }
  } else if (targetType === "role") {
    // All profiles with a specific role
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("role", targetValue!)
      .is("deleted_at", null);
    recipientIds = (profiles ?? []).map((p) => p.id);
  } else if (targetType === "individual") {
    const { data: recipientProfile, error: recipientLookupError } = await supabase
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("id", targetValue!)
      .is("deleted_at", null)
      .single();

    if (recipientLookupError || !recipientProfile) {
      return { error: safeError("Invalid communication target", recipientLookupError ?? { message: "No rows matched" }) };
    }

    recipientIds = [targetValue!];
  }

  const { data: rpcResult, error: rpcError } = await supabase.rpc("send_communication_atomic", {
    p_tenant_id: tenantId,
    p_title: title,
    p_body: body,
    p_sent_by: ctx.profileId,
    p_target_type: targetType,
    p_target_value: targetValue || null,
    p_channel: channel,
    p_recipient_ids: recipientIds,
  });

  if (rpcError) {
    return { error: safeError("Failed to send communication", rpcError) };
  }

  const sendResult = rpcResult as { success?: boolean; error?: string; communication_id?: string } | null;
  if (!sendResult?.success || !sendResult.communication_id) {
    return { error: sendResult?.error ?? "Failed to send communication. Please try again or contact support." };
  }

  const communicationId = sendResult.communication_id;

  actionLogger({ action: "sendCommunication", tenantId, userId: ctx.userId })
    .info({ commId: communicationId, targetType, recipientCount: recipientIds.length }, "communication sent");
  await recordAudit(ctx, { action: "sendCommunication", entityType: "communication", entityId: communicationId, metadata: { targetType, recipientCount: recipientIds.length } });
  redirect("/dashboard/communications");
}
