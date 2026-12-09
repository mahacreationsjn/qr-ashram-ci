import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const recordPaymentBodySchema = z.object({
  ledgerId: z.string().uuid("ledgerId must be a UUID"),
  amount: z.coerce.number().positive("amount must be positive"),
  paymentMethod: z.string().trim().min(1, "paymentMethod is required").max(50, "paymentMethod is too long"),
  transactionRef: z.string().trim().max(100, "transactionRef is too long").optional(),
  idempotencyKey: z.string().trim().min(1, "idempotencyKey is required").optional(),
});

function logPaymentsApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[PAYMENTS_API] action=create status=${status} userId=${userId}`);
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
    case "invalid_amount":
    case "invalid_payment_method":
      return 400;
    case "fee_not_found":
      return 404;
    case "fee_cancelled":
    case "request_in_progress":
    case "idempotency_conflict":
      return 409;
    case "actor_not_found":
      return 403;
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
    logPaymentsApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = recordPaymentBodySchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logPaymentsApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const idempotencyKey = parsed.data.idempotencyKey ?? request.headers.get("x-idempotency-key")?.trim();
  if (!idempotencyKey) {
    logPaymentsApi("validation_error", ctx.userId, { reason: "missing idempotency key" });
    return jsonError(400, "Idempotency key is required", "idempotency_key_required");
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
    logPaymentsApi("actor_lookup_error", ctx.userId, { code: actorError.code, message: actorError.message });
    return jsonError(
      500,
      safeError("Failed to record payment", { message: actorError.message, code: actorError.code }),
      "actor_lookup_failed"
    );
  }

  if (!actorProfile) {
    logPaymentsApi("actor_not_found", ctx.userId, { tenantId: ctx.tenantId });
    return jsonError(403, "Staff profile not found for current user", "actor_not_found");
  }

  const { data, error } = await supabase.rpc("record_fee_payment", {
    p_tenant_id: ctx.tenantId,
    p_ledger_id: parsed.data.ledgerId,
    p_amount: parsed.data.amount,
    p_payment_method: parsed.data.paymentMethod,
    p_transaction_ref: parsed.data.transactionRef ?? "",
    p_received_by: actorProfile.id,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    logPaymentsApi("rpc_error", ctx.userId, { code: error.code, message: error.message });
    return jsonError(
      500,
      safeError("Failed to record payment", { message: error.message, code: error.code }),
      "rpc_failed"
    );
  }

  const payload = data as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") {
    logPaymentsApi("invalid_rpc_response", ctx.userId);
    return jsonError(502, "Invalid RPC response", "invalid_rpc_response");
  }

  if (payload.success !== true) {
    const code = typeof payload.code === "string" ? payload.code : "rpc_failed";
    const message = typeof payload.error === "string" ? payload.error : "Failed to record payment";
    logPaymentsApi(code, ctx.userId, { payload });
    return jsonError(mapRpcErrorStatus(code), message, code, payload);
  }

  const duplicate = payload.duplicate === true;
  logPaymentsApi(duplicate ? "duplicate" : "success", ctx.userId, {
    ledgerId: payload.ledger_id,
    transactionId: payload.transaction_id,
  });

  return NextResponse.json(
    {
      success: true,
      ledgerId: payload.ledger_id,
      transactionId: payload.transaction_id,
      duplicate,
    },
    { status: duplicate ? 200 : 201 }
  );
}
