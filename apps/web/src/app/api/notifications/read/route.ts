import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const notificationReadSchema = z.object({
  notification_recipient_ids: z
    .array(z.string().uuid("Notification recipient id must be a UUID"))
    .min(1, "At least one notification recipient id is required")
    .max(50, "A maximum of 50 notification recipient ids may be acknowledged at once"),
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

export async function PATCH(request: NextRequest) {
  const bearerToken = extractBearerToken(request);
  if (!bearerToken) {
    return jsonError(401, "Bearer token required", "auth_bearer_required");
  }

  const demoBlock = await demoWriteGuard();
  if (demoBlock) {
    return jsonError(403, demoBlock, "demo_write_blocked");
  }

  const access = await checkAccessFromRequest(request);
  if ("error" in access) {
    const status = access.error === "Not authenticated." ? 401 : 403;
    return jsonError(status, access.error, status === 401 ? "not_authenticated" : "permission_denied");
  }

  const { ctx } = access;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = notificationReadSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const notificationRecipientIds = [...new Set(parsed.data.notification_recipient_ids)];
  const supabase = await createClientForRequest(request);

  const { data: actorProfile, error: actorError } = await supabase
    .from("profiles")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .eq("user_id", ctx.userId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  if (actorError) {
    return jsonError(
      500,
      safeError("Failed to acknowledge notifications", { message: actorError.message, code: actorError.code }),
      "actor_lookup_failed"
    );
  }

  if (!actorProfile) {
    return jsonError(403, "Profile not found for current user", "actor_not_found");
  }

  const { data: ownedRecipients, error: ownershipError } = await supabase
    .from("notification_recipients")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .eq("recipient_profile_id", actorProfile.id)
    .in("id", notificationRecipientIds);

  if (ownershipError) {
    return jsonError(
      500,
      safeError("Failed to acknowledge notifications", {
        message: ownershipError.message,
        code: ownershipError.code,
      }),
      "ownership_check_failed"
    );
  }

  if ((ownedRecipients ?? []).length !== notificationRecipientIds.length) {
    return jsonError(403, "One or more notifications do not belong to the current profile", "notification_ownership_mismatch");
  }

  const nowIso = new Date().toISOString();
  const { data: updatedRecipients, error: updateError } = await supabase
    .from("notification_recipients")
    .update({
      read_at: nowIso,
      inbox_status: "read",
    })
    .eq("tenant_id", ctx.tenantId)
    .eq("recipient_profile_id", actorProfile.id)
    .in("id", notificationRecipientIds)
    .is("read_at", null)
    .select("id");

  if (updateError) {
    return jsonError(
      500,
      safeError("Failed to acknowledge notifications", { message: updateError.message, code: updateError.code }),
      "notification_read_update_failed"
    );
  }

  return NextResponse.json(
    {
      success: true,
      acknowledgedCount: updatedRecipients?.length ?? 0,
    },
    { status: 200 }
  );
}
