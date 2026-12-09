import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const createFeeBodySchema = z.object({
  studentId: z.string().uuid("studentId must be a UUID"),
  feeType: z.string().trim().min(1, "feeType is required").max(100, "feeType is too long"),
  amount: z.coerce.number().positive("amount must be positive"),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "dueDate must be YYYY-MM-DD"),
  academicYear: z.string().trim().regex(/^\d{4}-\d{2}$/, "academicYear must be YYYY-YY"),
  idempotencyKey: z.string().trim().min(1, "idempotencyKey is required").optional(),
});

function logFeesApi(action: string, status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[FEES_API] action=${action} status=${status} userId=${userId}`);
}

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
    case "invalid_request":
    case "invalid_amount":
      return 400;
    case "fee_not_found":
      return 404;
    case "student_lifecycle_blocked":
    case "fee_already_exists":
    case "idempotency_conflict":
    case "request_in_progress":
      return 409;
    default:
      return 500;
  }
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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    logFeesApi("create", "invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = createFeeBodySchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logFeesApi("create", "validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const idempotencyKey = parsed.data.idempotencyKey ?? request.headers.get("x-idempotency-key")?.trim();
  if (!idempotencyKey) {
    logFeesApi("create", "validation_error", ctx.userId, { reason: "missing idempotency key" });
    return jsonError(400, "Idempotency key is required", "idempotency_key_required");
  }

  const supabase = await createClientForRequest(request);
  const { data, error } = await supabase.rpc("create_fee_ledger_atomic", {
    p_tenant_id: ctx.tenantId,
    p_student_id: parsed.data.studentId,
    p_fee_type: parsed.data.feeType,
    p_amount: parsed.data.amount,
    p_due_date: parsed.data.dueDate,
    p_academic_year: parsed.data.academicYear,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    logFeesApi("create", "rpc_error", ctx.userId, { code: error.code, message: error.message });
    return jsonError(
      500,
      safeError("Failed to create fee ledger", { message: error.message, code: error.code }),
      "rpc_failed"
    );
  }

  const payload = data as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") {
    logFeesApi("create", "invalid_rpc_response", ctx.userId);
    return jsonError(502, "Invalid RPC response", "invalid_rpc_response");
  }

  if (payload.success !== true) {
    const code = typeof payload.code === "string" ? payload.code : "rpc_failed";
    const message = typeof payload.error === "string" ? payload.error : "Failed to create fee ledger";
    logFeesApi("create", code, ctx.userId, { payload });
    return jsonError(mapRpcErrorStatus(code), message, code, payload);
  }

  const duplicate = payload.duplicate === true;
  logFeesApi("create", duplicate ? "duplicate" : "success", ctx.userId, {
    ledgerId: payload.ledger_id,
  });

  return NextResponse.json(
    {
      success: true,
      ledgerId: payload.ledger_id,
      status: payload.status,
      duplicate,
    },
    { status: duplicate ? 200 : 201 }
  );
}