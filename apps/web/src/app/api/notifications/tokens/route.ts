import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { logger } from "@/lib/logger";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const pushTokenSchema = z.object({
  token: z.string().trim().min(1, "token is required").max(4096, "token is too long"),
  deviceId: z.string().trim().min(1, "deviceId is required").max(200, "deviceId is too long"),
  platform: z.enum(["android", "ios", "macos", "linux", "windows", "web", "unknown"]),
  permissionState: z.enum(["granted", "denied", "provisional", "not_determined"]),
  appVersion: z.string().trim().max(50, "appVersion is too long").optional(),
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

function logPushTokenApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[PUSH_TOKEN_API] action=register status=${status} userId=${userId}`);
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
    logPushTokenApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = pushTokenSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logPushTokenApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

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
    logPushTokenApi("actor_lookup_error", ctx.userId, { code: actorError.code, message: actorError.message });
    return jsonError(
      500,
      safeError("Failed to register push token", { message: actorError.message, code: actorError.code }),
      "actor_lookup_failed"
    );
  }

  if (!actorProfile) {
    logPushTokenApi("actor_not_found", ctx.userId);
    return jsonError(403, "Profile not found for current user", "actor_not_found");
  }

  const metadata = {
    appVersion: parsed.data.appVersion ?? null,
    userAgent: request.headers.get("user-agent") ?? null,
  };

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from("push_device_tokens")
    .upsert(
      {
        tenant_id: ctx.tenantId,
        profile_id: actorProfile.id,
        device_id: parsed.data.deviceId,
        platform: parsed.data.platform,
        fcm_token: parsed.data.token,
        permission_state: parsed.data.permissionState,
        metadata,
        last_seen_at: nowIso,
        stale_at: null,
        revoked_at: null,
      },
      { onConflict: "tenant_id,profile_id,device_id" }
    )
    .select("id, device_id, platform, permission_state")
    .single();

  if (error || !data) {
    logPushTokenApi("upsert_error", ctx.userId, { code: error?.code, message: error?.message });
    return jsonError(
      500,
      safeError("Failed to register push token", { message: error?.message, code: error?.code }),
      "upsert_failed"
    );
  }

  logPushTokenApi("success", ctx.userId, { tokenId: data.id, platform: data.platform });
  return NextResponse.json(
    {
      success: true,
      tokenId: data.id,
      deviceId: data.device_id,
      platform: data.platform,
      permissionState: data.permission_state,
    },
    { status: 200 }
  );
}
