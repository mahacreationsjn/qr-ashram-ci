import {
  createClient as createSupabaseClient,
  type PostgrestError,
  type SupabaseClient,
} from "@supabase/supabase-js";
import { safeError } from "@/lib/rbac";
import { getSupabaseServiceRoleKey, getSupabaseUrl } from "@/lib/supabase/env";
import { serviceKeyFetch } from "@/lib/supabase/admin";

export type EnrollmentStatus = "ACTIVE" | "LEFT" | "SUSPENDED";

export interface ChangeStudentLifecycleResult {
  previousStatus: EnrollmentStatus;
  currentStatus: EnrollmentStatus;
  effectiveDate: string;
  classAssignmentCleared: boolean;
  duplicate?: boolean;
}

interface ChangeStudentLifecycleRpcResult {
  success?: boolean;
  code?: string;
  error?: string;
  duplicate?: boolean;
  previous_status?: string;
  current_status?: string;
  effective_date?: string;
  class_assignment_cleared?: boolean;
}

interface IdempotencyRow {
  action: string;
  result: ChangeStudentLifecycleRpcResult | null;
}

const LIFECYCLE_ACTION = "changeEnrollmentStatus";

let cachedServiceClient: SupabaseClient | null | undefined;

const ALLOWED_TRANSITIONS: Record<EnrollmentStatus, EnrollmentStatus[]> = {
  ACTIVE: ["SUSPENDED", "LEFT"],
  SUSPENDED: ["ACTIVE"],
  LEFT: [],
};

const NON_ACTIVE_STATUSES = new Set<EnrollmentStatus>(["LEFT", "SUSPENDED"]);

function isEnrollmentStatus(value: unknown): value is EnrollmentStatus {
  return value === "ACTIVE" || value === "LEFT" || value === "SUSPENDED";
}

function statusFromCode(code?: string): number {
  if (!code) return 500;
  if (code === "auth_required") return 401;
  if (code === "forbidden") return 403;
  if (code === "student_not_found") return 404;
  if (
    code === "invalid_target_status" ||
    code === "invalid_transition" ||
    code === "reason_required" ||
    code === "invalid_effective_date"
  ) {
    return 422;
  }
  if (code === "request_in_progress" || code === "idempotency_conflict") {
    return 409;
  }
  return 500;
}

function isMissingLifecycleRpcError(error: PostgrestError): boolean {
  return (
    error.code === "PGRST202" ||
    /could not find the function/i.test(error.message) ||
    /change_student_lifecycle_atomic/i.test(error.message)
  );
}

function toIsoDateOrToday(input?: string): string {
  if (!input) {
    return new Date().toISOString().slice(0, 10);
  }

  const trimmed = input.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return new Date().toISOString().slice(0, 10);
  }

  return trimmed;
}

function isMissingColumnError(
  error: { code?: string; message?: string } | null | undefined,
  column: string
) {
  if (!error) {
    return false;
  }

  if (error.code === "42703") {
    return true;
  }

  const normalizedMessage = (error.message ?? "").toLowerCase();
  return normalizedMessage.includes(column.toLowerCase()) && normalizedMessage.includes("does not exist");
}

function toSuccessResult(
  result: ChangeStudentLifecycleRpcResult,
  duplicate: boolean
): ChangeStudentLifecycleResult {
  if (!isEnrollmentStatus(result.previous_status) || !isEnrollmentStatus(result.current_status)) {
    throw new StudentLifecycleError(
      "invalid_response",
      "Lifecycle change completed but response payload was invalid.",
      500
    );
  }

  const effectiveDate = toIsoDateOrToday(result.effective_date);

  return {
    previousStatus: result.previous_status,
    currentStatus: result.current_status,
    effectiveDate,
    classAssignmentCleared: Boolean(result.class_assignment_cleared),
    duplicate,
  };
}

function getServiceRoleClient(): SupabaseClient | null {
  if (cachedServiceClient !== undefined) {
    return cachedServiceClient;
  }

  try {
    cachedServiceClient = createSupabaseClient(
      getSupabaseUrl(),
      getSupabaseServiceRoleKey(),
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
        global: { fetch: serviceKeyFetch },
      }
    );
  } catch {
    cachedServiceClient = null;
  }

  return cachedServiceClient;
}

async function fetchIdempotencyRow(
  tenantId: string,
  key: string
): Promise<IdempotencyRow | null> {
  const serviceClient = getServiceRoleClient();
  if (!serviceClient) {
    return null;
  }

  const { data, error } = await serviceClient
    .from("idempotency_keys")
    .select("action, result")
    .eq("tenant_id", tenantId)
    .eq("key", key)
    .maybeSingle();

  if (error) {
    throw new StudentLifecycleError(
      "server_error",
      safeError("Failed to check lifecycle idempotency key", error),
      500
    );
  }

  if (!data) {
    return null;
  }

  return {
    action: (data.action ?? "") as string,
    result: (data.result ?? null) as ChangeStudentLifecycleRpcResult | null,
  };
}

async function saveIdempotencyResult(
  tenantId: string,
  key: string,
  result: ChangeStudentLifecycleRpcResult
): Promise<void> {
  const serviceClient = getServiceRoleClient();
  if (!serviceClient) {
    return;
  }

  const { error } = await serviceClient
    .from("idempotency_keys")
    .update({ result })
    .eq("tenant_id", tenantId)
    .eq("key", key)
    .eq("action", LIFECYCLE_ACTION);

  if (error) {
    console.error("[student-lifecycle] failed to persist idempotency result", error.message);
  }
}

async function reserveIdempotencyKey(tenantId: string, key: string): Promise<void> {
  const serviceClient = getServiceRoleClient();
  if (!serviceClient) {
    return;
  }

  const { error } = await serviceClient
    .from("idempotency_keys")
    .insert({
      tenant_id: tenantId,
      key,
      action: LIFECYCLE_ACTION,
    });

  if (!error) {
    return;
  }

  if (error.code === "23505") {
    return;
  }

  throw new StudentLifecycleError(
    "server_error",
    safeError("Failed to reserve lifecycle idempotency key", error),
    500
  );
}

async function runFallbackChangeLifecycle(
  studentId: string,
  targetStatus: EnrollmentStatus,
  reason: string,
  effectiveDate: string,
  supabase: SupabaseClient,
  tenantId: string,
  idempotencyKey?: string
): Promise<ChangeStudentLifecycleResult> {
  const normalizedReason = reason.trim();
  const normalizedDate = toIsoDateOrToday(effectiveDate);
  const trimmedIdempotency = idempotencyKey?.trim() ?? "";
  const hasIdempotency = trimmedIdempotency.length > 0;

  let idempotencyReserved = false;

  const fail = async (code: string, message: string): Promise<never> => {
    if (hasIdempotency && idempotencyReserved) {
      await saveIdempotencyResult(tenantId, trimmedIdempotency, {
        success: false,
        code,
        error: message,
      });
    }
    throw new StudentLifecycleError(code, message, statusFromCode(code));
  };

  if (hasIdempotency) {
    const existing = await fetchIdempotencyRow(tenantId, trimmedIdempotency);
    if (existing) {
      if (existing.action !== LIFECYCLE_ACTION) {
        throw new StudentLifecycleError(
          "idempotency_conflict",
          "This idempotency key is already used for a different action.",
          409
        );
      }

      if (!existing.result) {
        throw new StudentLifecycleError(
          "request_in_progress",
          "This request is already being processed.",
          409
        );
      }

      if (existing.result.success) {
        return toSuccessResult(existing.result, true);
      }

      throw new StudentLifecycleError(
        existing.result.code ?? "lifecycle_change_failed",
        existing.result.error ?? "Failed to change enrollment status.",
        statusFromCode(existing.result.code)
      );
    }

    await reserveIdempotencyKey(tenantId, trimmedIdempotency);
    idempotencyReserved = true;

    const raceWinner = await fetchIdempotencyRow(tenantId, trimmedIdempotency);
    if (raceWinner && raceWinner.action !== LIFECYCLE_ACTION) {
      throw new StudentLifecycleError(
        "idempotency_conflict",
        "This idempotency key is already used for a different action.",
        409
      );
    }

    if (raceWinner?.result) {
      if (raceWinner.result.success) {
        return toSuccessResult(raceWinner.result, true);
      }

      throw new StudentLifecycleError(
        raceWinner.result.code ?? "lifecycle_change_failed",
        raceWinner.result.error ?? "Failed to change enrollment status.",
        statusFromCode(raceWinner.result.code)
      );
    }
  }

  if (!isEnrollmentStatus(targetStatus)) {
    await fail("invalid_target_status", "Invalid enrollment status.");
  }

  if (NON_ACTIVE_STATUSES.has(targetStatus) && normalizedReason.length === 0) {
    await fail("reason_required", "Reason is required for this lifecycle change.");
  }

  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .select("id")
    .eq("id", studentId)
    .eq("tenant_id", tenantId)
    .eq("role", "student")
    .is("deleted_at", null)
    .maybeSingle();

  if (profileError) {
    await fail("server_error", safeError("Failed to read student profile", profileError));
  }

  if (!profileData) {
    await fail("student_not_found", "Student not found.");
  }

  const { data: extensionData, error: extensionError } = await supabase
    .from("student_extensions")
    .select("enrollment_status")
    .eq("profile_id", studentId)
    .eq("tenant_id", tenantId)
    .maybeSingle();

  if (extensionError) {
    await fail("server_error", safeError("Failed to read student enrollment status", extensionError));
  }

  if (!extensionData) {
    await fail("student_not_found", "Student enrollment record not found.");
  }

  const extensionStatus = extensionData?.enrollment_status;
  const previousStatus = isEnrollmentStatus(extensionStatus)
    ? extensionStatus
    : "ACTIVE";

  const allowedTargets = ALLOWED_TRANSITIONS[previousStatus];
  if (!allowedTargets.includes(targetStatus)) {
    await fail(
      "invalid_transition",
      `Cannot transition enrollment status from ${previousStatus} to ${targetStatus}.`
    );
  }

  let classAssignmentCleared = false;

  if (previousStatus === "ACTIVE" && targetStatus === "LEFT") {
    let retiredCount = 0;
    const now = new Date().toISOString();

    let { data: retiredRows, error: retireError } = await supabase
      .from("class_students")
      .update({ deleted_at: now })
      .eq("tenant_id", tenantId)
      .eq("student_profile_id", studentId)
      .is("deleted_at", null)
      .select("id");

    if (isMissingColumnError(retireError, "deleted_at")) {
      const { data: deletedRows, error: legacyDeleteError } = await supabase
        .from("class_students")
        .delete()
        .eq("tenant_id", tenantId)
        .eq("student_profile_id", studentId)
        .select("id");

      retiredRows = deletedRows;
      retireError = legacyDeleteError;
    }

    if (retireError) {
      await fail("server_error", safeError("Failed to retire class assignment", retireError));
    }

    retiredCount = retiredRows?.length ?? 0;
    classAssignmentCleared = retiredCount > 0;
  }

  const { error: extensionUpdateError } = await supabase
    .from("student_extensions")
    .update({
      enrollment_status: targetStatus,
      enrollment_status_reason: normalizedReason.length > 0 ? normalizedReason : null,
      enrollment_status_date: normalizedDate,
    })
    .eq("profile_id", studentId)
    .eq("tenant_id", tenantId);

  if (extensionUpdateError) {
    await fail(
      "server_error",
      safeError("Failed to update student enrollment status", extensionUpdateError)
    );
  }

  const profileStatus = targetStatus === "ACTIVE" ? "ACTIVE" : "INACTIVE";
  const { error: profileUpdateError } = await supabase
    .from("profiles")
    .update({ status: profileStatus })
    .eq("id", studentId)
    .eq("tenant_id", tenantId);

  if (profileUpdateError) {
    await fail("server_error", safeError("Failed to sync profile status", profileUpdateError));
  }

  const successResult: ChangeStudentLifecycleRpcResult = {
    success: true,
    previous_status: previousStatus,
    current_status: targetStatus,
    effective_date: normalizedDate,
    class_assignment_cleared: classAssignmentCleared,
  };

  if (hasIdempotency && idempotencyReserved) {
    await saveIdempotencyResult(tenantId, trimmedIdempotency, successResult);
  }

  return toSuccessResult(successResult, false);
}

export class StudentLifecycleError extends Error {
  status: number;
  code: string;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function changeStudentLifecycle(
  studentId: string,
  targetStatus: EnrollmentStatus,
  reason: string,
  effectiveDate: string,
  supabase: SupabaseClient,
  tenantId: string,
  idempotencyKey?: string
): Promise<ChangeStudentLifecycleResult> {
  const { data, error } = await supabase.rpc("change_student_lifecycle_atomic", {
    p_student_id: studentId,
    p_target_status: targetStatus,
    p_reason: reason,
    p_effective_date: effectiveDate,
    p_idempotency_key: idempotencyKey ?? null,
  });

  if (error) {
    if (isMissingLifecycleRpcError(error)) {
      return runFallbackChangeLifecycle(
        studentId,
        targetStatus,
        reason,
        effectiveDate,
        supabase,
        tenantId,
        idempotencyKey
      );
    }

    throw new StudentLifecycleError(
      "server_error",
      safeError("Failed to change student lifecycle", error),
      500
    );
  }

  const result = (data ?? null) as ChangeStudentLifecycleRpcResult | null;

  if (!result?.success) {
    throw new StudentLifecycleError(
      result?.code ?? "lifecycle_change_failed",
      result?.error ?? "Failed to change enrollment status.",
      statusFromCode(result?.code)
    );
  }

  return toSuccessResult(result, Boolean(result.duplicate));
}