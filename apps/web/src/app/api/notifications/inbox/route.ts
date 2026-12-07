import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { checkAccessFromRequest, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const inboxPaginationSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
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

export async function GET(request: NextRequest) {
  const requestUrl = (request as { nextUrl?: URL }).nextUrl ?? new URL(request.url);
  const paginationResult = inboxPaginationSchema.safeParse({
    limit: requestUrl.searchParams.get("limit") ?? undefined,
    offset: requestUrl.searchParams.get("offset") ?? undefined,
  });

  if (!paginationResult.success) {
    return jsonError(400, "Invalid pagination parameters", "invalid_pagination");
  }

  const { limit, offset } = paginationResult.data;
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
      safeError("Failed to load notification inbox", { message: actorError.message, code: actorError.code }),
      "actor_lookup_failed"
    );
  }

  if (!actorProfile) {
    return jsonError(403, "Profile not found for current user", "actor_not_found");
  }

  const { data, error } = await supabase
    .from("notification_recipients")
    .select(
      "id, read_at, route_target, notification_events!inner(event_type, event_version, payload, created_at)"
    )
    .eq("tenant_id", ctx.tenantId)
    .eq("recipient_profile_id", actorProfile.id)
    .order("created_at", { ascending: false, referencedTable: "notification_events" })
    .range(offset, offset + limit - 1);

  if (error) {
    return jsonError(
      500,
      safeError("Failed to load notification inbox", { message: error.message, code: error.code }),
      "inbox_query_failed"
    );
  }

  const items = (data ?? []).map((row) => {
    const event = Array.isArray(row.notification_events)
      ? row.notification_events[0]
      : row.notification_events;

    return {
      notificationRecipientId: row.id,
      eventType: event?.event_type ?? "unknown",
      eventVersion: event?.event_version ?? 1,
      payload: event?.payload ?? {},
      createdAt: event?.created_at ?? null,
      readAt: row.read_at ?? null,
      routeTarget: row.route_target ?? null,
    };
  });

  return NextResponse.json({ success: true, items }, { status: 200 });
}
