import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const paramsSchema = z.object({ id: z.string().uuid("Student id must be a UUID") });
const studentSchema = z.object({
  fullName: z.string().trim().min(1, "fullName is required").max(200, "fullName is too long"),
  admissionNumber: z.string().trim().min(1, "admissionNumber is required").max(50, "admissionNumber is too long"),
  rollNumber: z.string().trim().max(20, "rollNumber is too long").optional(),
  gender: z.enum(["MALE", "FEMALE", "OTHER"]).default("OTHER"),
  academicYear: z.string().trim().regex(/^\d{4}-\d{2}$/, "academicYear must be YYYY-YY").default("2025-26"),
});

function splitName(fullName: string) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) {
    return { firstName: parts[0] ?? fullName.trim(), lastName: "" };
  }

  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(" "),
  };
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

function logStudentsApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[STUDENTS_API] action=update status=${status} userId=${userId}`);
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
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
  const parsedParams = paramsSchema.safeParse(await params);
  if (!parsedParams.success) {
    const details = parsedParams.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    logStudentsApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = studentSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logStudentsApi("validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const names = splitName(parsed.data.fullName);
  const supabase = await createClientForRequest(request);

  const { error: profileError } = await supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      first_name: names.firstName,
      last_name: names.lastName,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsedParams.data.id)
    .eq("tenant_id", ctx.tenantId)
    .eq("role", "student");

  if (profileError) {
    logStudentsApi("profile_update_error", ctx.userId, { code: profileError.code, message: profileError.message });
    return jsonError(500, safeError("Failed to update student", profileError), "profile_update_failed");
  }

  const { error: extensionError } = await supabase
    .from("student_extensions")
    .update({
      admission_number: parsed.data.admissionNumber,
      roll_number: parsed.data.rollNumber || null,
      gender: parsed.data.gender,
      academic_year: parsed.data.academicYear,
      updated_at: new Date().toISOString(),
    })
    .eq("profile_id", parsedParams.data.id)
    .eq("tenant_id", ctx.tenantId);

  if (extensionError) {
    logStudentsApi("extension_update_error", ctx.userId, { code: extensionError.code, message: extensionError.message });
    return jsonError(500, safeError("Failed to update student", extensionError), "extension_update_failed");
  }

  logStudentsApi("success", ctx.userId, { studentId: parsedParams.data.id });
  return NextResponse.json({ success: true, studentId: parsedParams.data.id }, { status: 200 });
}
