import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { logger } from "@/lib/logger";
import { checkAccessFromRequest, demoWriteGuard, safeError } from "@/lib/rbac";
import { createClientForRequest, extractBearerToken } from "@/lib/supabase/server";

const paramsSchema = z.object({ id: z.string().uuid("Staff id must be a UUID") });
const staffSchema = z.object({
  fullName: z.string().trim().min(1, "fullName is required").max(200, "fullName is too long"),
  staffRole: z.enum(["teacher", "staff", "school_admin"]),
  designation: z.string().trim().max(200, "designation is too long").optional(),
  department: z.string().trim().max(200, "department is too long").optional(),
  contactPhone: z.string().trim().max(30, "contactPhone is too long").optional(),
  contactEmail: z.string().trim().max(200, "contactEmail is too long").optional(),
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

function toProfileRole(staffRole: string) {
  if (staffRole === "teacher") return "teacher";
  if (staffRole === "school_admin") return "school_admin";
  return "staff";
}

function toStaffExtensionRole(staffRole: string) {
  if (staffRole === "teacher") return "TEACHER";
  if (staffRole === "school_admin") return "SCHOOL_ADMIN";
  return "STAFF_OPERATOR";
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

function logStaffApi(status: string, userId: string, extra?: Record<string, unknown>) {
  logger.info(extra ?? {}, `[STAFF_API] action=update status=${status} userId=${userId}`);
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
    logStaffApi("invalid_json", ctx.userId);
    return jsonError(400, "Invalid JSON body", "invalid_json");
  }

  const parsed = staffSchema.safeParse(body);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    logStaffApi("validation_error", ctx.userId, { details });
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
      role: toProfileRole(parsed.data.staffRole),
      contact_phone: parsed.data.contactPhone || null,
      contact_email: parsed.data.contactEmail || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsedParams.data.id)
    .eq("tenant_id", ctx.tenantId);

  if (profileError) {
    logStaffApi("profile_update_error", ctx.userId, { code: profileError.code, message: profileError.message });
    return jsonError(500, safeError("Failed to update staff", profileError), "profile_update_failed");
  }

  const { error: extensionError } = await supabase
    .from("staff_extensions")
    .update({
      staff_role: toStaffExtensionRole(parsed.data.staffRole),
      designation: parsed.data.designation || null,
      department: parsed.data.department || null,
      updated_at: new Date().toISOString(),
    })
    .eq("profile_id", parsedParams.data.id)
    .eq("tenant_id", ctx.tenantId);

  if (extensionError) {
    logStaffApi("extension_update_error", ctx.userId, { code: extensionError.code, message: extensionError.message });
    return jsonError(500, safeError("Failed to update staff", extensionError), "extension_update_failed");
  }

  logStaffApi("success", ctx.userId, { staffId: parsedParams.data.id });
  return NextResponse.json({ success: true, staffId: parsedParams.data.id }, { status: 200 });
}
