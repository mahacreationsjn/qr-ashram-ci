import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const notificationEventTypes = [
  "fee.created",
  "fee.discount_applied",
  "fee.installment_due",
  "fee.installment_overdue",
  "fee.payment_recorded",
  "fee.payment_completed",
  "communication.sent",
] as const;

const notificationChannels = ["push"] as const;

const preferenceUpdateSchema = z.object({
  preferences: z
    .array(
      z.object({
        eventType: z.enum(notificationEventTypes),
        channel: z.enum(notificationChannels),
        enabled: z.boolean(),
      })
    )
    .min(1, "At least one preference update is required")
    .max(50, "A maximum of 50 preferences may be updated at once"),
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

function buildPreferenceResponse(
  rows: Array<{ event_type: string; channel: string; enabled: boolean }> | null
) {
  const preferenceMap = new Map<string, boolean>();
  for (const row of rows ?? []) {
    preferenceMap.set(`${row.event_type}:${row.channel}`, row.enabled);
  }

  const preferences = notificationEventTypes.map((eventType) => {
    const key = `${eventType}:push`;
    return {
      eventType,
      channel: "push",
      enabled: preferenceMap.get(key) ?? true,
    };
  });

  return { success: true, preferences };
}

async function resolveActorProfile(
  request: NextRequest,
  tenantId: string,
  userId: string
) {
  const supabase = await createClientForRequest(request);
  const { data: actorProfile, error: actorError } = await supabase
    .from("profiles")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  if (actorError) {
    return {
      errorResponse: jsonError(
        500,
        safeError("Failed to load notification preferences", {
          message: actorError.message,
          code: actorError.code,
        }),
        "actor_lookup_failed"
      ),
      supabase: null,
      actorProfileId: null,
    };
  }

  if (!actorProfile) {
    return {
      errorResponse: jsonError(403, "Profile not found for current user", "actor_not_found"),
      supabase: null,
      actorProfileId: null,
    };
  }

  return {
    errorResponse: null,
    supabase,
    actorProfileId: actorProfile.id,
  };
}

export async function GET(request: NextRequest) {
  const bearerToken = extractBearerToken(request);
  if (!bearerToken) {
    return jsonError(401, "Bearer token required", "auth_bearer_required");
  }

  const access = await checkAccessFromRequest(request);
  if ("error" in access) {
    const status = access.error === "Not authenticated." ? 401 : 403;
    return jsonError(status, access.error, status === 401 ? "not_authenticated" : "permission_denied");
  }

  const { ctx } = access;
  const { errorResponse, supabase, actorProfileId } = await resolveActorProfile(
    request,
    ctx.tenantId,
    ctx.userId
  );

  if (errorResponse) {
    return errorResponse;
  }
  if (!supabase || !actorProfileId) {
    return jsonError(500, "Failed to resolve actor profile", "actor_lookup_failed");
  }

  const { data, error } = await supabase
    .from("notification_preferences")
    .select("event_type, channel, enabled")
    .eq("tenant_id", ctx.tenantId)
    .eq("profile_id", actorProfileId)
    .in("channel", [...notificationChannels]);

  if (error) {
    return jsonError(
      500,
      safeError("Failed to load notification preferences", {
        message: error.message,
        code: error.code,
      }),
      "preferences_query_failed"
    );
  }

  return NextResponse.json(buildPreferenceResponse(data), { status: 200 });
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = preferenceUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const { ctx } = access;
  const { errorResponse, supabase, actorProfileId } = await resolveActorProfile(
    request,
    ctx.tenantId,
    ctx.userId
  );

  if (errorResponse) {
    return errorResponse;
  }
  if (!supabase || !actorProfileId) {
    return jsonError(500, "Failed to resolve actor profile", "actor_lookup_failed");
  }

  const uniqueUpdates = new Map<string, { eventType: string; channel: string; enabled: boolean }>();
  for (const preference of parsed.data.preferences) {
    uniqueUpdates.set(`${preference.eventType}:${preference.channel}`, preference);
  }

  const upserts = [...uniqueUpdates.values()].map((preference) => ({
    tenant_id: ctx.tenantId,
    profile_id: actorProfileId,
    event_type: preference.eventType,
    channel: preference.channel,
    enabled: preference.enabled,
    updated_at: new Date().toISOString(),
  }));

  const { error } = await supabase
    .from("notification_preferences")
    .upsert(upserts, { onConflict: "tenant_id,profile_id,event_type,channel" });

  if (error) {
    return jsonError(
      500,
      safeError("Failed to update notification preferences", {
        message: error.message,
        code: error.code,
      }),
      "preferences_update_failed"
    );
  }

  const { data: updatedRows, error: fetchError } = await supabase
    .from("notification_preferences")
    .select("event_type, channel, enabled")
    .eq("tenant_id", ctx.tenantId)
    .eq("profile_id", actorProfileId)
    .in("channel", [...notificationChannels]);

  if (fetchError) {
    return jsonError(
      500,
      safeError("Failed to load notification preferences", {
        message: fetchError.message,
        code: fetchError.code,
      }),
      "preferences_query_failed"
    );
  }

  return NextResponse.json(buildPreferenceResponse(updatedRows), { status: 200 });
}
