import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const installmentInputSchema = z.object({
  sequence: z.coerce.number().int("sequence must be an integer").positive("sequence must be positive"),
  amount: z.coerce.number().positive("amount must be positive"),
  dueDate: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "dueDate must be a valid ISO datetime"),
});

const createInstallmentsBodySchema = z.object({
  ledgerId: z.string().uuid("ledgerId must be a UUID"),
  installments: z.array(installmentInputSchema).min(1, "At least one installment is required"),
});

function logInstallmentsApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[INSTALLMENTS_API] action=create status=${status} userId=${userId}`);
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

function mapInstallmentErrorStatus(code: string | undefined) {
  switch (code) {
    case "validation_failed":
    case "invalid_json":
    case "installment_total_mismatch":
    case "duplicate_installment_sequence":
      return 400;
    case "fee_not_found":
      return 404;
    case "fee_cancelled":
    case "installments_already_exist":
      return 409;
    default:
      return 500;
  }
}

function sumInstallmentAmounts(installments: Array<{ amount: number }>) {
  return Number(installments.reduce((sum, installment) => sum + installment.amount, 0).toFixed(2));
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
    logInstallmentsApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = createInstallmentsBodySchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logInstallmentsApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const uniqueSequences = new Set(parsed.data.installments.map((installment) => installment.sequence));
  if (uniqueSequences.size != parsed.data.installments.length) {
    logInstallmentsApi("duplicate_installment_sequence", ctx.userId, { ledgerId: parsed.data.ledgerId });
    return jsonError(400, "Installment sequences must be unique", "duplicate_installment_sequence");
  }

  const supabase = await createClientForRequest(request);
  const { data: ledger, error: ledgerError } = await supabase
    .from("fee_ledgers")
    .select("id, status")
    .eq("id", parsed.data.ledgerId)
    .limit(1)
    .maybeSingle();

  if (ledgerError) {
    logInstallmentsApi("ledger_lookup_error", ctx.userId, { code: ledgerError.code, message: ledgerError.message });
    return jsonError(
      500,
      safeError("Failed to validate installment schedule", { message: ledgerError.message, code: ledgerError.code }),
      "ledger_lookup_failed"
    );
  }

  if (!ledger) {
    logInstallmentsApi("fee_not_found", ctx.userId, { ledgerId: parsed.data.ledgerId });
    return jsonError(404, "Fee ledger not found", "fee_not_found");
  }

  if (ledger.status === "cancelled") {
    logInstallmentsApi("fee_cancelled", ctx.userId, { ledgerId: parsed.data.ledgerId });
    return jsonError(409, "Cancelled fee ledgers cannot receive installments", "fee_cancelled");
  }

  const { data: finalAmount, error: finalAmountError } = await supabase.rpc("compute_final_amount", {
    p_ledger_id: parsed.data.ledgerId,
  });

  if (finalAmountError) {
    logInstallmentsApi("rpc_error", ctx.userId, { code: finalAmountError.code, message: finalAmountError.message });
    return jsonError(
      500,
      safeError("Failed to validate installment schedule", {
        message: finalAmountError.message,
        code: finalAmountError.code,
      }),
      "rpc_failed"
    );
  }

  const computedFinalAmount = Number(finalAmount ?? 0);
  const totalScheduled = sumInstallmentAmounts(parsed.data.installments);
  if (Number(computedFinalAmount.toFixed(2)) !== totalScheduled) {
    logInstallmentsApi("installment_total_mismatch", ctx.userId, {
      ledgerId: parsed.data.ledgerId,
      computedFinalAmount,
      totalScheduled,
    });
    return jsonError(
      400,
      "Installment total must equal final amount",
      "installment_total_mismatch",
      { finalAmount: computedFinalAmount, totalScheduled }
    );
  }

  const schedulePayload = parsed.data.installments.map((installment) => ({
    sequence: installment.sequence,
    amount: Number(installment.amount.toFixed(2)),
    dueDate: new Date(installment.dueDate).toISOString(),
  }));

  const { data, error: rpcError } = await supabase.rpc("create_fee_installment_schedule", {
    p_ledger_id: parsed.data.ledgerId,
    p_installments: schedulePayload,
  });

  if (rpcError) {
    logInstallmentsApi("rpc_error", ctx.userId, {
      code: rpcError.code,
      details: rpcError.details,
      message: rpcError.message,
    });
    return jsonError(
      500,
      safeError("Failed to create installment schedule", {
        message: rpcError.message,
        code: rpcError.code,
      }),
      "rpc_failed"
    );
  }

  const payload = data as Record<string, unknown> | null;
  if (!payload || typeof payload !== "object") {
    logInstallmentsApi("invalid_rpc_response", ctx.userId);
    return jsonError(502, "Invalid RPC response", "invalid_rpc_response");
  }

  if (payload.success !== true) {
    const code = typeof payload.code === "string" ? payload.code : "rpc_failed";
    const message = typeof payload.error === "string" ? payload.error : "Failed to create installment schedule";
    logInstallmentsApi(code, ctx.userId, { payload });
    return jsonError(mapInstallmentErrorStatus(code), message, code, payload);
  }

  const items = Array.isArray(payload.items) ? payload.items : [];

  logInstallmentsApi("success", ctx.userId, {
    ledgerId: parsed.data.ledgerId,
    count: items.length,
    finalAmount: computedFinalAmount,
  });

  return NextResponse.json(
    {
      success: true,
      ledgerId: parsed.data.ledgerId,
      finalAmount: computedFinalAmount,
      items,
    },
    { status: 201 }
  );
}
