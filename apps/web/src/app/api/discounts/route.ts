import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const applyDiscountBodySchema = z.object({
  ledgerId: z.string().uuid("ledgerId must be a UUID"),
  type: z.enum(["percentage", "fixed"]),
  value: z.coerce.number().nonnegative("value must be non-negative"),
  reason: z.string().trim().max(500, "reason is too long").optional(),
  idempotencyKey: z.string().trim().min(1, "idempotencyKey is required").optional(),
});

function logDiscountsApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[DISCOUNTS_API] action=create status=${status} userId=${userId}`);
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
    case "invalid_discount_type":
    case "invalid_discount_value":
      return 400;
    case "fee_not_found":
      return 404;
    case "student_lifecycle_blocked":
    case "fee_cancelled":
    case "discount_not_allowed_after_full_payment":
    case "idempotency_conflict":
    case "request_in_progress":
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
    logDiscountsApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = applyDiscountBodySchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logDiscountsApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const idempotencyKey = parsed.data.idempotencyKey ?? request.headers.get("x-idempotency-key")?.trim();
  if (!idempotencyKey) {
    logDiscountsApi("validation_error", ctx.userId, { reason: "missing idempotency key" });
    return jsonError(400, "Idempotency key is required", "idempotency_key_required");
  }

  const supabase = await createClientForRequest(request);
  const { data, error } = await supabase.rpc("apply_fee_discount", {
    p_ledger_id: parsed.data.ledgerId,
    p_type: parsed.data.type,
    p_value: parsed.data.value,
    p_reason: parsed.data.reason ?? null,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    logDiscountsApi("rpc_error", ctx.userId, { code: error.code, message: error.message });
    return jsonError(
      500,
      safeError("Failed to apply fee discount", { message: error.message, code: error.code }),
      "rpc_failed"
    );
  }

  const payload = data as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") {
    logDiscountsApi("invalid_rpc_response", ctx.userId);
    return jsonError(502, "Invalid RPC response", "invalid_rpc_response");
  }

  if (payload.success !== true) {
    const code = typeof payload.code === "string" ? payload.code : "rpc_failed";
    const message = typeof payload.error === "string" ? payload.error : "Failed to apply fee discount";
    logDiscountsApi(code, ctx.userId, { payload });
    return jsonError(mapRpcErrorStatus(code), message, code, payload);
  }

  const duplicate = payload.duplicate === true;
  logDiscountsApi(duplicate ? "duplicate" : "success", ctx.userId, {
    ledgerId: payload.ledger_id,
    discountId: payload.discount_id,
  });

  return NextResponse.json(
    {
      success: true,
      discountId: payload.discount_id,
      ledgerId: payload.ledger_id,
      status: payload.new_status,
      finalAmount: payload.final_amount,
      duplicate,
    },
    { status: duplicate ? 200 : 201 }
  );
}
