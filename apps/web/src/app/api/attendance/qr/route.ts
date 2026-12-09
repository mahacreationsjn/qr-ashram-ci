import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const attendanceQrSchema = z.object({
  classId: z.string().uuid("classId must be a UUID"),
  sessionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "sessionDate must be YYYY-MM-DD"),
  sessionType: z.enum(["regular", "exam", "event"]),
  qrHash: z.string().trim().min(1, "qrHash is required"),
  statusCode: z.string().trim().min(1, "statusCode is required").max(10, "statusCode is too long"),
  recordedAt: z.string().datetime("recordedAt must be an ISO datetime"),
  idempotencyKey: z.string().trim().min(1, "idempotencyKey is required").optional(),
  payloadHash: z.string().trim().min(1, "payloadHash is required"),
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

function mapRpcErrorStatus(code: string | undefined) {
  switch (code) {
    case "idempotency_key_required":
    case "invalid_status_code":
      return 400;
    case "student_not_found":
    case "class_not_found":
      return 404;
    case "request_in_progress":
    case "idempotency_conflict":
    case "already_marked":
      return 409;
    default:
      return 500;
  }
}

function logAttendanceApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[ATTENDANCE_API] action=submitQr status=${status} userId=${userId}`);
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

  const access = await checkAccessFromRequest(request, "school_admin", "teacher");
  if ("error" in access) {
    const status = access.error === "Not authenticated." ? 401 : 403;
    return jsonError(status, access.error, status === 401 ? "not_authenticated" : "permission_denied");
  }

  const { ctx } = access;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    logAttendanceApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = attendanceQrSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logAttendanceApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const idempotencyKey = parsed.data.idempotencyKey ?? request.headers.get("x-idempotency-key")?.trim();
  if (!idempotencyKey) {
    logAttendanceApi("validation_error", ctx.userId, { reason: "missing idempotency key" });
    return jsonError(400, "Idempotency key is required", "idempotency_key_required");
  }

  const supabase = await createClientForRequest(request);
  const { data, error } = await supabase.rpc("mark_mobile_attendance_by_qr", {
    p_class_id: parsed.data.classId,
    p_session_date: parsed.data.sessionDate,
    p_session_type: parsed.data.sessionType,
    p_qr_hash: parsed.data.qrHash,
    p_status_code: parsed.data.statusCode,
    p_recorded_at: parsed.data.recordedAt,
    p_idempotency_key: idempotencyKey,
    p_payload_hash: parsed.data.payloadHash,
  });

  if (error) {
    logAttendanceApi("rpc_error", ctx.userId, { code: error.code, message: error.message });
    return jsonError(
      500,
      safeError("Failed to submit attendance", { message: error.message, code: error.code }),
      "rpc_failed"
    );
  }

  const payload = data as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") {
    logAttendanceApi("invalid_rpc_response", ctx.userId);
    return jsonError(502, "Invalid RPC response", "invalid_rpc_response");
  }

  if (payload.success !== true) {
    const code = typeof payload.code === "string" ? payload.code : "rpc_failed";
    const message = typeof payload.error === "string" ? payload.error : "Failed to submit attendance";
    logAttendanceApi(code, ctx.userId, { payload });
    return jsonError(mapRpcErrorStatus(code), message, code, payload);
  }

  const duplicate = payload.duplicate === true;
  logAttendanceApi(duplicate ? "duplicate" : "success", ctx.userId, {
    sessionId: payload.session_id,
    recordId: payload.record_id,
    studentId: payload.student_id,
  });

  return NextResponse.json(payload, { status: duplicate ? 200 : 201 });
}
