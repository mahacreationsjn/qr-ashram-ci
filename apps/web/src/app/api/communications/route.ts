import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const communicationSchema = z.object({
  title: z.string().trim().min(1, "title is required").max(200, "title is too long"),
  body: z.string().trim().min(1, "body is required").max(5000, "body is too long"),
  targetType: z.enum(["all", "class", "role", "individual"]),
  targetValue: z.string().trim().max(200, "targetValue is too long").optional(),
  channel: z.enum(["in_app", "sms", "email"]),
  idempotencyKey: z.string().trim().max(200, "idempotencyKey is too long").optional(),
});

function jsonError(status: number, error: string, code: string, details?: unknown) {
  return NextResponse.json(
    {
      error,
      code,
      ...(details === undefined ? {} : { details }),
    },
    { status }
  );
}

function logCommunicationsApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[COMMUNICATIONS_API] action=create status=${status} userId=${userId}`);
}

async function resolveRecipientIds(input: {
  supabase: Awaited<ReturnType<typeof createClientForRequest>>;
  tenantId: string;
  targetType: "all" | "class" | "role" | "individual";
  targetValue?: string;
}) {
  const { supabase, tenantId, targetType, targetValue } = input;

  if (
    (targetType === "class" || targetType === "role" || targetType === "individual") &&
    !targetValue
  ) {
    return { error: "Please select a target for this message." } as const;
  }

  if (targetType === "all") {
    const { data: parents, error } = await supabase
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("role", "parent")
      .is("deleted_at", null);

    if (error) {
      return { error: safeError("Failed to resolve communication recipients", error) } as const;
    }

    return { recipientIds: (parents ?? []).map((parent) => parent.id) } as const;
  }

  if (targetType === "class") {
    const { data: classStudents, error: classStudentsError } = await supabase
      .from("class_students")
      .select("student_profile_id")
      .eq("tenant_id", tenantId)
      .eq("class_id", targetValue!)
      .is("deleted_at", null);

    if (classStudentsError) {
      return { error: safeError("Invalid communication target", classStudentsError) } as const;
    }

    const studentIds = (classStudents ?? []).map((student) => student.student_profile_id);
    if (studentIds.length === 0) {
      return { recipientIds: [] } as const;
    }

    const { data: links, error: linksError } = await supabase
      .from("parent_student_links")
      .select("parent_profile_id")
      .eq("tenant_id", tenantId)
      .in("student_profile_id", studentIds)
      .is("deleted_at", null);

    if (linksError) {
      return { error: safeError("Invalid communication target", linksError) } as const;
    }

    return {
      recipientIds: [...new Set((links ?? []).map((link) => link.parent_profile_id))],
    } as const;
  }

  if (targetType === "role") {
    const { data: profiles, error } = await supabase
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .eq("role", targetValue!)
      .is("deleted_at", null);

    if (error) {
      return { error: safeError("Invalid communication target", error) } as const;
    }

    return { recipientIds: (profiles ?? []).map((profile) => profile.id) } as const;
  }

  const { data: recipientProfile, error: recipientLookupError } = await supabase
    .from("profiles")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("id", targetValue!)
    .is("deleted_at", null)
    .single();

  if (recipientLookupError || !recipientProfile) {
    return {
      error: safeError("Invalid communication target", recipientLookupError ?? { message: "No rows matched" }),
    } as const;
  }

  return { recipientIds: [recipientProfile.id] } as const;
}

export async function POST(request: NextRequest) {
  const bearerToken = extractBearerToken(request);
  if (!bearerToken) {
    return jsonError(401, "Bearer token required", "auth_bearer_required");
  }

  const demoBlock = await demoWriteGuard();
  if (demoBlock) {
    return jsonError(403, demoBlock, "demo_write_blocked");
  }

  const access = await checkAccessFromRequest(request, "school_admin");
  if ("error" in access) {
    const status = access.error === "Not authenticated." ? 401 : 403;
    return jsonError(status, access.error, status === 401 ? "not_authenticated" : "permission_denied");
  }

  const { ctx } = access;
  const headerIdempotencyKey = request.headers.get("x-idempotency-key")?.trim();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    logCommunicationsApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = communicationSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logCommunicationsApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const supabase = await createClientForRequest(request);
  const { data: actorProfile, error: actorError } = await supabase
    .from("profiles")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .eq("user_id", ctx.userId)
    .limit(1)
    .maybeSingle();

  if (actorError) {
    logCommunicationsApi("actor_lookup_error", ctx.userId, { code: actorError.code, message: actorError.message });
    return jsonError(
      500,
      safeError("Failed to send communication", { message: actorError.message, code: actorError.code }),
      "actor_lookup_failed"
    );
  }

  if (!actorProfile) {
    logCommunicationsApi("actor_not_found", ctx.userId);
    return jsonError(403, "Staff profile not found for current user", "actor_not_found");
  }

  const recipients = await resolveRecipientIds({
    supabase,
    tenantId: ctx.tenantId,
    targetType: parsed.data.targetType,
    targetValue: parsed.data.targetValue,
  });

  if ("error" in recipients) {
    logCommunicationsApi("recipient_resolution_error", ctx.userId);
    const message = recipients.error ?? "Invalid communication target";
    return jsonError(400, message, "recipient_resolution_failed");
  }

  const { data, error } = await supabase.rpc("send_communication_atomic", {
    p_tenant_id: ctx.tenantId,
    p_title: parsed.data.title,
    p_body: parsed.data.body,
    p_sent_by: actorProfile.id,
    p_target_type: parsed.data.targetType,
    p_target_value: parsed.data.targetValue ?? null,
    p_channel: parsed.data.channel,
    p_recipient_ids: recipients.recipientIds,
    p_idempotency_key:
      headerIdempotencyKey && headerIdempotencyKey.length > 0
        ? headerIdempotencyKey
        : parsed.data.idempotencyKey ?? null,
  });

  if (error || !data) {
    logCommunicationsApi("rpc_error", ctx.userId, { code: error?.code, message: error?.message });
    return jsonError(
      500,
      safeError("Failed to send communication", { message: error?.message, code: error?.code }),
      "rpc_failed"
    );
  }

  const sendResult = data as { success?: boolean; error?: string; communication_id?: string } | null;
  if (!sendResult?.success || !sendResult.communication_id) {
    logCommunicationsApi("rpc_invalid_result", ctx.userId);
    return jsonError(500, sendResult?.error ?? "Failed to send communication", "rpc_invalid_result");
  }

  logCommunicationsApi("success", ctx.userId, {
    communicationId: sendResult.communication_id,
    recipientCount: recipients.recipientIds.length,
  });
  return NextResponse.json({ success: true, communicationId: sendResult.communication_id }, { status: 201 });
}
