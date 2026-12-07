import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const routeParamsSchema = z.object({
  discount_id: z.string().uuid("Discount id must be a UUID"),
});

function logDiscountApi(action: string, status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[DISCOUNT_API] action=${action} status=${status} userId=${userId}`);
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
    case "discount_not_found":
      return 404;
    case "student_lifecycle_blocked":
    case "fee_cancelled":
    case "discount_removal_not_allowed":
      return 409;
    default:
      return 500;
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ discount_id: string }> }
) {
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
  const parsedParams = routeParamsSchema.safeParse(await params);
  if (!parsedParams.success) {
    const details = parsedParams.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logDiscountApi("remove", "validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const supabase = await createClientForRequest(request);
  const { data, error } = await supabase.rpc("remove_fee_discount", {
    p_discount_id: parsedParams.data.discount_id,
  });

  if (error) {
    logDiscountApi("remove", "rpc_error", ctx.userId, { code: error.code, message: error.message });
    return jsonError(
      500,
      safeError("Failed to remove fee discount", { message: error.message, code: error.code }),
      "rpc_failed"
    );
  }

  const payload = data as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") {
    logDiscountApi("remove", "invalid_rpc_response", ctx.userId);
    return jsonError(502, "Invalid RPC response", "invalid_rpc_response");
  }

  if (payload.success !== true) {
    const code = typeof payload.code === "string" ? payload.code : "rpc_failed";
    const message = typeof payload.error === "string" ? payload.error : "Failed to remove fee discount";
    logDiscountApi("remove", code, ctx.userId, { payload });
    return jsonError(mapRpcErrorStatus(code), message, code, payload);
  }

  logDiscountApi("remove", "success", ctx.userId, {
    discountId: payload.removed_discount_id,
    ledgerId: payload.ledger_id,
  });

  return NextResponse.json(
    {
      success: true,
      discountId: payload.removed_discount_id,
      ledgerId: payload.ledger_id,
      status: payload.new_status,
      finalAmount: payload.final_amount,
    },
    { status: 200 }
  );
}