"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { validateUpload, uploadFile, storageErrorMessage } from "@/lib/storage";
import { checkIdempotency, saveIdempotencyResult } from "@/lib/idempotency";
import { z } from "zod/v4";
import {
  registerStaffSchema,
  updateStaffSchema,
  assignTeacherSchema,
  parseFormData,
} from "@/lib/validation";

// ─── Types ───

export interface StaffActionState {
  error?: string;
  success?: boolean;
  message?: string;
  profileId?: string;
}

// ─── Register Staff ───

export async function registerStaff(
  _prev: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  // Extract and validate photo before any DB operations
  const photoFile = formData.get("photo");
  const selectedPhoto = photoFile instanceof File && photoFile.size > 0 ? photoFile : null;
  if (selectedPhoto) {
    const photoValidationError = validateUpload("profile-images", selectedPhoto);
    if (photoValidationError) return { error: photoValidationError };
  }

  const parsed = parseFormData(registerStaffSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { firstName, lastName, contactPhone, contactEmail, staffRole, designation, department, joinedDate } = parsed.data;

  // Idempotency: prevent duplicate staff creation on retries/double submissions.
  const idempotencyKey = String(formData.get("_idempotency_key") ?? "").trim() || null;
  const idem = await checkIdempotency(tenantId, idempotencyKey, "registerStaff");
  if (idem.duplicate) {
    return idem.result as StaffActionState;
  }

  const persistIdempotencyResult = async (result: StaffActionState): Promise<StaffActionState> => {
    await saveIdempotencyResult(tenantId, idempotencyKey, result as Record<string, unknown>);
    return result;
  };

  const supabase = await createClient();

  // Duplicate detection: reject if another active staff member shares the same phone or email
  const orClauses: string[] = [];
  if (contactPhone) orClauses.push(`contact_phone.eq.${contactPhone}`);
  if (contactEmail) orClauses.push(`contact_email.eq.${contactEmail}`);

  if (orClauses.length > 0) {
    const { data: duplicates } = await supabase
      .from("profiles")
      .select("id")
      .eq("tenant_id", tenantId)
      .in("role", ["teacher", "school_admin", "staff"])
      .is("deleted_at", null)
      .or(orClauses.join(","))
      .limit(1);

    if (duplicates && duplicates.length > 0) {
      return persistIdempotencyResult({
        error:
          "A staff member with this email or phone number is already registered.",
      });
    }
  }

  // Map dashboard staff roles to the profile role enum stored in profiles.
  const profileRole =
    staffRole === "TEACHER"
      ? "teacher"
      : staffRole === "SCHOOL_ADMIN"
        ? "school_admin"
        : "staff";

  const { data: rpcResult, error: rpcError } = await supabase.rpc("register_staff_atomic", {
    p_tenant_id: tenantId,
    p_first_name: firstName,
    p_last_name: lastName,
    p_profile_role: profileRole,
    p_contact_phone: contactPhone || null,
    p_contact_email: contactEmail || null,
    p_designation: designation || null,
    p_department: department || null,
    p_joined_date: joinedDate || null,
    p_staff_role: staffRole,
  });

  if (rpcError) {
    return persistIdempotencyResult({ error: safeError("Failed to create staff profile", rpcError) });
  }

  const registrationResult = rpcResult as { success?: boolean; error?: string; profile_id?: string } | null;
  if (!registrationResult?.success || !registrationResult.profile_id) {
    return persistIdempotencyResult({ error: registrationResult?.error ?? "Failed to create staff profile. Please try again or contact support." });
  }

  const profileId = registrationResult.profile_id;

  // 3. Upload profile photo (if provided)
  if (selectedPhoto) {
    const ext = selectedPhoto.type === "image/jpeg" ? "jpg" : selectedPhoto.type.split("/")[1];
    const uploadResult = await uploadFile(
      ctx,
      "profile-images",
      ["users", `${profileId}.${ext}`],
      selectedPhoto
    );

    if (uploadResult.error) {
      await recordAudit(ctx, {
        action: "upload.failed",
        entityType: "storage",
        metadata: { bucket: "profile-images", reason: uploadResult.error },
      });
      actionLogger({ action: "registerStaff", tenantId, userId: ctx.userId })
        .warn({ profileId, error: uploadResult.error }, "staff created without profile photo");
      await recordAudit(ctx, {
        action: "registerStaff.photo_skipped",
        entityType: "staff",
        entityId: profileId,
        metadata: { reason: uploadResult.error },
      });
      return persistIdempotencyResult({
        success: true,
        message: `Staff member registered successfully. Photo upload was skipped: ${storageErrorMessage({ message: uploadResult.error })}`,
        profileId,
      });
    }

    const { error: photoError } = await supabase
      .from("profiles")
      .update({
        photo_path: uploadResult.path,
        updated_at: new Date().toISOString(),
      })
      .eq("id", profileId)
      .eq("tenant_id", tenantId);

    if (photoError) {
      await recordAudit(ctx, {
        action: "profile.photo.update_failed",
        entityType: "profile",
        entityId: profileId,
        metadata: { reason: photoError.message },
      });
      actionLogger({ action: "registerStaff", tenantId, userId: ctx.userId })
        .warn({ profileId, error: photoError.message }, "staff created without saved photo path");
      return persistIdempotencyResult({
        success: true,
        message: "Staff member registered successfully, but the profile photo could not be saved.",
        profileId,
      });
    }
  }

  actionLogger({ action: "registerStaff", tenantId, userId: ctx.userId })
    .info({ profileId }, "staff registered");
  await recordAudit(ctx, { action: "registerStaff", entityType: "staff", entityId: profileId });
  return persistIdempotencyResult({ success: true, message: "Staff member registered successfully!", profileId });
}

// ─── Check Staff Uniqueness ───

/**
 * Returns true when neither the phone nor email is already active in this tenant.
 * Used for optional real-time validation on the registration form.
 */
export async function checkStaffUniqueness({
  phone,
  email,
}: {
  phone?: string;
  email?: string;
}): Promise<{ available: boolean; error?: string }> {
  const access = await checkAccess("school_admin");
  if ("error" in access) return { available: false, error: access.error };
  const { ctx } = access;

  const orClauses: string[] = [];
  if (phone?.trim()) orClauses.push(`contact_phone.eq.${phone.trim()}`);
  if (email?.trim()) orClauses.push(`contact_email.eq.${email.trim()}`);

  if (orClauses.length === 0) return { available: true };

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .in("role", ["teacher", "school_admin", "staff"])
    .is("deleted_at", null)
    .or(orClauses.join(","))
    .limit(1);

  if (error) return { available: false, error: "Could not check uniqueness." };
  return { available: !data || data.length === 0 };
}

// ─── Update Staff Profile ───

export async function updateStaffProfile(
  _prev: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  // Validate input
  const parsed = parseFormData(updateStaffSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { profileId, firstName, lastName, contactPhone, contactEmail, designation, department, status } = parsed.data;

  const supabase = await createClient();

  // Update profile
  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .update({
      full_name: `${firstName} ${lastName}`,
      first_name: firstName,
      last_name: lastName,
      contact_phone: contactPhone || null,
      contact_email: contactEmail || null,
      status: status || "ACTIVE",
    })
    .eq("id", profileId)
    .eq("tenant_id", tenantId)
    .select("id")
    .single();

  if (profileError || !profileData) {
    return { error: safeError("Failed to update profile", profileError ?? { message: "No rows matched" }) };
  }

  // Update extension
  const { data: extData, error: extError } = await supabase
    .from("staff_extensions")
    .update({
      designation: designation || null,
      department: department || null,
    })
    .eq("profile_id", profileId)
    .eq("tenant_id", tenantId)
    .select("profile_id")
    .single();

  if (extError || !extData) {
    return { error: safeError("Failed to update staff record", extError ?? { message: "No rows matched" }) };
  }

  // Deactivation cascade: remove class assignments when staff is deactivated
  if (status === "INACTIVE") {
    const { data: assignments } = await supabase
      .from("class_teachers")
      .select("id, class_id")
      .eq("teacher_profile_id", profileId)
      .eq("tenant_id", tenantId);

    if (assignments && assignments.length > 0) {
      await supabase
        .from("class_teachers")
        .delete()
        .eq("teacher_profile_id", profileId)
        .eq("tenant_id", tenantId);

      actionLogger({ action: "deactivateStaff", tenantId, userId: ctx.userId })
        .info({ profileId, removedAssignments: assignments.length }, "staff deactivated, class assignments removed");
      await recordAudit(ctx, {
        action: "deactivateStaff",
        entityType: "staff",
        entityId: profileId,
        metadata: { removedClasses: assignments.map((a) => a.class_id) },
      });
    }
  }

  actionLogger({ action: "updateStaffProfile", tenantId, userId: ctx.userId })
    .info({ profileId }, "staff profile updated");
  await recordAudit(ctx, {
    action: "updateStaffProfile",
    entityType: "staff",
    entityId: profileId,
    metadata: { status },
  });
  return { success: true, profileId };
}

// ─── Assign Teacher to Class ───

export async function assignTeacherToClass(
  _prev: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  // Validate input
  const parsed = parseFormData(assignTeacherSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { teacher_id: teacherId, class_id: classId, is_class_teacher: isClassTeacher } = parsed.data;

  const supabase = await createClient();

  const { data: teacherProfile, error: teacherLookupError } = await supabase
    .from("profiles")
    .select("id")
    .eq("tenant_id", tenantId)
    .eq("id", teacherId)
    .eq("role", "teacher")
    .is("deleted_at", null)
    .single();

  if (teacherLookupError || !teacherProfile) {
    return { error: safeError("Invalid teacher assignment", teacherLookupError ?? { message: "No rows matched" }) };
  }

  // FK constraint class_teachers_tenant_id_class_id_fkey validates class existence
  const { error } = await supabase.from("class_teachers").insert({
    tenant_id: tenantId,
    class_id: classId,
    teacher_profile_id: teacherId,
    is_class_teacher: isClassTeacher,
  });

  if (error) {
    if (error.code === "23503") {
      return { error: "Invalid class assignment — class not found." };
    }
    if (error.code === "23505") {
      return { error: "This teacher is already assigned to this class." };
    }
    return { error: safeError("Failed to assign teacher", error) };
  }

  actionLogger({ action: "assignTeacherToClass", tenantId, userId: ctx.userId })
    .info({ teacherId, classId }, "teacher assigned to class");
  await recordAudit(ctx, {
    action: "assignTeacherToClass",
    entityType: "class_teacher",
    entityId: classId,
    metadata: { teacherId, classId, isClassTeacher },
  });
  return { success: true };
}

// ─── Remove Teacher from Class ───

const removeAssignmentSchema = z.object({
  assignment_id: z.string().uuid("Invalid assignment ID"),
});

export async function removeTeacherFromClass(
  _prev: StaffActionState,
  formData: FormData
): Promise<StaffActionState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;

  const parsed = parseFormData(removeAssignmentSchema, formData);
  if (!parsed.success) return { error: parsed.error };
  const { assignment_id: assignmentId } = parsed.data;

  const supabase = await createClient();

  const { data: deleted, error } = await supabase
    .from("class_teachers")
    .delete()
    .eq("id", assignmentId)
    .eq("tenant_id", tenantId)
    .select("id")
    .single();

  if (error || !deleted) {
    return { error: safeError("Failed to remove teacher assignment", error ?? { message: "No rows matched" }) };
  }

  await recordAudit(ctx, {
    action: "removeTeacherFromClass",
    entityType: "class_teacher",
    entityId: assignmentId,
    metadata: { assignmentId },
  });

  return { success: true };
}
