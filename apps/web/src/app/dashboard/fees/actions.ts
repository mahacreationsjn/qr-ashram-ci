"use server";

import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { isFeatureEnabled } from "@/lib/feature-flags";
import { getServerApiBaseUrl } from "@/lib/api-base-url";
import { z } from "zod/v4";
import {
  createFeeLedgerSchema,
  recordPaymentSchema,
  parseFormData,
} from "@/lib/validation";

// ─── Types ───

export interface FeeActionState {
  error?: string;
  success?: boolean;
  ledgerId?: string;
}

export interface FeeDiscountActionState {
  error?: string;
  success?: boolean;
  ledgerId?: string;
  discountId?: string;
}

export interface FeeInstallmentActionState {
  error?: string;
  success?: boolean;
  ledgerId?: string;
}

async function resolveApiUrl(path: string) {
  // The user's token is sent to this address, so it comes only from
  // configuration, never from the request's Host / X-Forwarded-Host headers.
  const base = getServerApiBaseUrl();
  if (!base) {
    throw new Error("API address is not configured (set INTERNAL_API_BASE_URL).");
  }
  return `${base}${path}`;
}

async function getAccessToken() {
  const supabase = await createClient();
  // Verify the session first (S2): never forward an unverified token.
  const { data: claimsData, error } = await supabase.auth.getClaims();
  if (error || !claimsData?.claims) return null;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  return session?.access_token ?? null;
}

async function callFeesApi<T>(
  path: string,
  options?: {
    method?: "GET" | "POST" | "DELETE";
    body?: Record<string, unknown>;
  }
) {
  const accessToken = await getAccessToken();
  if (!accessToken) {
    return {
      ok: false,
      status: 401,
      payload: { error: "Not authenticated.", code: "not_authenticated" } as T,
    };
  }

  const method = options?.method ?? "POST";
  const body = options?.body;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${accessToken}`,
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  let url: string;
  try {
    url = await resolveApiUrl(path);
  } catch (err) {
    console.error("[QR-Ashram] fees API address:", err instanceof Error ? err.message : err);
    return {
      ok: false,
      status: 500,
      payload: {
        error: "The fees service is not configured. Please try again or contact support.",
        code: "api_not_configured",
      } as T,
    };
  }

  const response = await fetch(url, {
    method,
    cache: "no-store",
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  let payload: T | { error: string; code?: string };
  try {
    payload = (await response.json()) as T;
  } catch {
    payload = {
      error: "Invalid API response.",
      code: "invalid_api_response",
    };
  }

  return {
    ok: response.ok,
    status: response.status,
    payload,
  };
}

// ─── Create Fee Ledger ───

export async function createFeeLedger(
  _prev: FeeActionState,
  formData: FormData
): Promise<FeeActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  const parsed = parseFormData(createFeeLedgerSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { student_id: studentId, fee_type: feeType, amount, due_date: dueDate, academic_year: academicYear } = parsed.data;

  const idempotencyKey = crypto.randomUUID();
  const response = await callFeesApi<{
    success?: boolean;
    error?: string;
    code?: string;
    ledgerId?: string;
    duplicate?: boolean;
  }>("/api/fees", {
    body: {
      studentId,
      feeType,
      amount,
      dueDate,
      academicYear,
      idempotencyKey,
    },
  });

  if (!response.ok) {
    const payload = response.payload as { error?: string; code?: string };
    return {
      error:
        payload.error ??
        safeError("Failed to create fee entry", {
          message: payload.error ?? `HTTP ${response.status}`,
          code: payload.code,
        }),
    };
  }

  const data = response.payload as {
    success?: boolean;
    error?: string;
    ledgerId?: string;
    duplicate?: boolean;
  };

  if (!data.success || !data.ledgerId) {
    return { error: data.error ?? "Failed to create fee entry." };
  }

  actionLogger({ action: "createFeeLedger", tenantId, userId: ctx.userId })
    .info({ ledgerId: data.ledgerId, amount, feeType, duplicate: data.duplicate ?? false }, "fee ledger created");
  await recordAudit(ctx, { action: "createFeeLedger", entityType: "fee_ledger", entityId: data.ledgerId, metadata: { amount, feeType } });
  return { success: true, ledgerId: data.ledgerId };
}

export async function cancelFeeLedger(
	_prev: FeeActionState,
	formData: FormData
): Promise<FeeActionState> {
	const demoBlock = await demoWriteGuard();
	if (demoBlock) return { error: demoBlock };
	const access = await checkAccess("school_admin");
	if ("error" in access) return { error: access.error };
	const { ctx } = access;

	const ledgerId = String(formData.get("ledger_id") ?? "").trim();
	if (!z.string().uuid().safeParse(ledgerId).success) {
		return { error: "Invalid ledger ID." };
	}

	const response = await callFeesApi<{
		success?: boolean;
		error?: string;
		code?: string;
		ledgerId?: string;
		duplicate?: boolean;
  }>(`/api/fees/${ledgerId}/cancel`, { body: {} });

	if (!response.ok) {
		const payload = response.payload as { error?: string; code?: string };
		return {
			error:
				payload.error ??
				safeError("Failed to cancel fee entry", {
					message: payload.error ?? `HTTP ${response.status}`,
					code: payload.code,
				}),
		};
	}

	const data = response.payload as {
		success?: boolean;
		error?: string;
		ledgerId?: string;
		duplicate?: boolean;
	};

	if (!data.success || !data.ledgerId) {
		return { error: data.error ?? "Failed to cancel fee entry." };
	}

	actionLogger({ action: "cancelFeeLedger", tenantId: ctx.tenantId, userId: ctx.userId })
		.info({ ledgerId: data.ledgerId, duplicate: data.duplicate ?? false }, "fee ledger cancelled");
	await recordAudit(ctx, {
		action: "cancelFeeLedger",
		entityType: "fee_ledger",
		entityId: data.ledgerId,
		metadata: { duplicate: data.duplicate ?? false },
	});

	return { success: true, ledgerId: data.ledgerId };
}

// ─── Record Payment (Atomic via RPC) ───

export async function recordPayment(
  _prev: FeeActionState,
  formData: FormData
): Promise<FeeActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  const parsed = parseFormData(recordPaymentSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { ledger_id: ledgerId, amount, payment_method: paymentMethod, transaction_ref: transactionRef } = parsed.data;

  const idempotencyKey = String(formData.get("_idempotency_key") ?? "").trim() || null;
  if (!idempotencyKey) {
    return { error: "Missing idempotency key" };
  }

  const supabase = await createClient();

  const { data, error } = await supabase.rpc("record_fee_payment", {
    p_tenant_id: tenantId,
    p_ledger_id: ledgerId,
    p_amount: amount,
    p_payment_method: paymentMethod,
    p_transaction_ref: transactionRef ?? "",
    p_received_by: ctx.profileId,
    p_idempotency_key: idempotencyKey,
  });

  if (error) {
    return { error: safeError("Failed to record payment", error) };
  }

  // RPC returns JSONB — check for application-level errors
  const result = data as { success?: boolean; error?: string; transaction_id?: string; duplicate?: boolean };
  if (result.error) {
    return { error: result.error };
  }

  const transactionId = typeof result.transaction_id === "string" ? result.transaction_id : ledgerId;

  actionLogger({ action: "recordPayment", tenantId, userId: ctx.userId })
    .info({ ledgerId, transactionId, amount, paymentMethod, duplicate: result.duplicate ?? false }, "payment recorded");
  await recordAudit(ctx, { action: "recordPayment", entityType: "fee_transaction", entityId: transactionId, metadata: { ledgerId, amount, paymentMethod, transactionId } });
  redirect(`/dashboard/fees/${ledgerId}`);
}

// ─── Refund Payment (Atomic via RPC, feature-flag gated) ───

const refundPaymentSchema = z.object({
  ledger_id: z.string().uuid("Invalid ledger ID"),
  amount: z.coerce.number().positive("Amount must be positive").max(1_000_000, "Amount exceeds limit"),
  reason: z.string().max(500, "Reason too long").optional(),
});

export async function refundPayment(
  _prev: FeeActionState,
  formData: FormData
): Promise<FeeActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  // Feature flag gate
  const refundsEnabled = await isFeatureEnabled(tenantId, "fee_partial_refunds");
  if (!refundsEnabled) {
    return { error: "Refunds are not enabled for this school. Contact support." };
  }

  const parsed = parseFormData(refundPaymentSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { ledger_id: ledgerId, amount, reason } = parsed.data;

  const supabase = await createClient();

  const { data, error } = await supabase.rpc("record_fee_refund", {
    p_tenant_id: tenantId,
    p_ledger_id: ledgerId,
    p_amount: amount,
    p_reason: reason || "Staff correction",
    p_refunded_by: ctx.profileId,
  });

  if (error) {
    return { error: safeError("Failed to process refund", error) };
  }

  const result = data as { success?: boolean; error?: string };
  if (result.error) {
    return { error: result.error };
  }

  actionLogger({ action: "refundPayment", tenantId, userId: ctx.userId })
    .info({ ledgerId, amount, reason }, "payment refunded");
  await recordAudit(ctx, {
    action: "refundPayment",
    entityType: "fee_transaction",
    entityId: ledgerId,
    metadata: { ledgerId, amount, reason },
  });
  return { success: true, ledgerId };
}

const applyDiscountSchema = z.object({
  ledger_id: z.string().uuid("Invalid ledger ID"),
  type: z.enum(["percentage", "fixed"]),
  value: z.coerce.number().nonnegative("Value must be non-negative"),
  reason: z.string().max(500, "Reason too long").optional(),
});

export async function applyDiscount(
  _prev: FeeDiscountActionState,
  formData: FormData
): Promise<FeeDiscountActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(applyDiscountSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const idempotencyKey = crypto.randomUUID();
  const { ledger_id: ledgerId, type, value, reason } = parsed.data;
  const response = await callFeesApi<{
    success?: boolean;
    error?: string;
    code?: string;
    ledgerId?: string;
    discountId?: string;
    duplicate?: boolean;
    finalAmount?: number;
  }>(`/api/fees/${ledgerId}/discount`, {
    body: {
      type,
      value,
      reason,
      idempotencyKey,
    },
  });

  if (!response.ok) {
    const payload = response.payload as { error?: string; code?: string };
    return {
      error:
        payload.error ??
        safeError("Failed to apply discount", {
          message: payload.error ?? `HTTP ${response.status}`,
          code: payload.code,
        }),
    };
  }

  const data = response.payload as {
    success?: boolean;
    error?: string;
    ledgerId?: string;
    discountId?: string;
    duplicate?: boolean;
  };

  if (!data.success || !data.ledgerId) {
    return { error: data.error ?? "Failed to apply discount." };
  }

  actionLogger({ action: "applyDiscount", tenantId: ctx.tenantId, userId: ctx.userId })
    .info({ ledgerId: data.ledgerId, discountId: data.discountId, duplicate: data.duplicate ?? false, type, value }, "fee discount applied");
  await recordAudit(ctx, {
    action: "applyFeeDiscount",
    entityType: "fee_discount",
    entityId: data.discountId ?? data.ledgerId,
    metadata: { ledgerId: data.ledgerId, type, value, duplicate: data.duplicate ?? false },
  });

  return { success: true, ledgerId: data.ledgerId, discountId: data.discountId };
}

const removeDiscountSchema = z.object({
  discount_id: z.string().uuid("Invalid discount ID"),
  ledger_id: z.string().uuid("Invalid ledger ID"),
});

const installmentScheduleItemSchema = z.object({
  sequence: z.number().int().positive("Sequence must be positive"),
  amount: z.number().positive("Amount must be positive"),
  dueDate: z.string().refine((value) => !Number.isNaN(Date.parse(value)), "Invalid due date"),
});

const createInstallmentScheduleSchema = z.object({
  ledger_id: z.string().uuid("Invalid ledger ID"),
  schedule_json: z.string().min(1, "Installment schedule is required"),
});

export async function createInstallmentSchedule(
  _prev: FeeInstallmentActionState,
  formData: FormData
): Promise<FeeInstallmentActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(createInstallmentScheduleSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  let schedulePayload: unknown;
  try {
    schedulePayload = JSON.parse(parsed.data.schedule_json);
  } catch {
    return { error: "Installment schedule must be valid JSON." };
  }

  const scheduleResult = z.array(installmentScheduleItemSchema).min(1, "At least one installment is required").safeParse(schedulePayload);
  if (!scheduleResult.success) {
    const firstIssue = scheduleResult.error.issues[0];
    return { error: `${firstIssue.path.join(".")}: ${firstIssue.message}` };
  }

  const response = await callFeesApi<{
    success?: boolean;
    error?: string;
    code?: string;
    ledgerId?: string;
  }>(`/api/fees/${parsed.data.ledger_id}/installments`, {
    body: {
      installments: scheduleResult.data,
    },
  });

  if (!response.ok) {
    const payload = response.payload as { error?: string; code?: string };
    return {
      error:
        payload.error ??
        safeError("Failed to create installment schedule", {
          message: payload.error ?? `HTTP ${response.status}`,
          code: payload.code,
        }),
    };
  }

  const data = response.payload as {
    success?: boolean;
    error?: string;
    ledgerId?: string;
  };

  if (!data.success || !data.ledgerId) {
    return { error: data.error ?? "Failed to create installment schedule." };
  }

  actionLogger({ action: "createInstallmentSchedule", tenantId: ctx.tenantId, userId: ctx.userId })
    .info({ ledgerId: data.ledgerId, installmentCount: scheduleResult.data.length }, "fee installment schedule created");
  await recordAudit(ctx, {
    action: "createInstallmentSchedule",
    entityType: "fee_installment",
    entityId: data.ledgerId,
    metadata: { ledgerId: data.ledgerId, installmentCount: scheduleResult.data.length },
  });

  return { success: true, ledgerId: data.ledgerId };
}

export async function removeDiscount(
  _prev: FeeDiscountActionState,
  formData: FormData
): Promise<FeeDiscountActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(removeDiscountSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { discount_id: discountId, ledger_id: ledgerId } = parsed.data;
  const response = await callFeesApi<{
    success?: boolean;
    error?: string;
    code?: string;
    ledgerId?: string;
    discountId?: string;
  }>(`/api/fees/discount/${discountId}`, {
    method: "DELETE",
  });

  if (!response.ok) {
    const payload = response.payload as { error?: string; code?: string };
    return {
      error:
        payload.error ??
        safeError("Failed to remove discount", {
          message: payload.error ?? `HTTP ${response.status}`,
          code: payload.code,
        }),
    };
  }

  const data = response.payload as {
    success?: boolean;
    error?: string;
    ledgerId?: string;
    discountId?: string;
  };

  if (!data.success) {
    return { error: data.error ?? "Failed to remove discount." };
  }

  actionLogger({ action: "removeDiscount", tenantId: ctx.tenantId, userId: ctx.userId })
    .info({ ledgerId, discountId }, "fee discount removed");
  await recordAudit(ctx, {
    action: "removeFeeDiscount",
    entityType: "fee_discount",
    entityId: discountId,
    metadata: { ledgerId, discountId },
  });

  return { success: true, ledgerId, discountId };
}
