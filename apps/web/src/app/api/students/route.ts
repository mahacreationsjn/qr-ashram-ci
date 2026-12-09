import { randomUUID } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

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

function logStudentsApi(action: string, status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[STUDENTS_API] action=${action} status=${status} userId=${userId}`);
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
    logStudentsApi("create", "invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = studentSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logStudentsApi("create", "validation_error", ctx.userId, { details });
    return jsonError(400, "Validation failed", "validation_failed", details);
  }

  const supabase = await createClientForRequest(request);
  const { data: existing, error: existingError } = await supabase
    .from("student_extensions")
    .select("profile_id")
    .eq("tenant_id", ctx.tenantId)
    .eq("admission_number", parsed.data.admissionNumber)
    .limit(1)
    .maybeSingle();

  if (existingError) {
    logStudentsApi("create", "lookup_error", ctx.userId, { code: existingError.code, message: existingError.message });
    return jsonError(500, safeError("Failed to create student", existingError), "lookup_failed");
  }

  if (existing) {
    return jsonError(409, "Admission number is already in use", "duplicate_admission_number");
  }

  const names = splitName(parsed.data.fullName);
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .insert({
      tenant_id: ctx.tenantId,
      full_name: parsed.data.fullName,
      first_name: names.firstName,
      last_name: names.lastName,
      role: "student",
      qr_hash: randomUUID(),
      status: "ACTIVE",
    })
    .select("id")
    .single();

  if (profileError || !profile) {
    logStudentsApi("create", "profile_insert_error", ctx.userId, { code: profileError?.code, message: profileError?.message });
    return jsonError(500, safeError("Failed to create student", profileError), "profile_insert_failed");
  }

  const { error: extensionError } = await supabase.from("student_extensions").insert({
    profile_id: profile.id,
    tenant_id: ctx.tenantId,
    admission_number: parsed.data.admissionNumber,
    roll_number: parsed.data.rollNumber || null,
    gender: parsed.data.gender,
    academic_year: parsed.data.academicYear,
  });

  if (extensionError) {
    await supabase.from("profiles").delete().eq("id", profile.id).eq("tenant_id", ctx.tenantId);
    logStudentsApi("create", "extension_insert_error", ctx.userId, { code: extensionError.code, message: extensionError.message });
    return jsonError(500, safeError("Failed to create student", extensionError), "extension_insert_failed");
  }

  logStudentsApi("create", "success", ctx.userId, { studentId: profile.id });
  return NextResponse.json({ success: true, studentId: profile.id }, { status: 201 });
}
