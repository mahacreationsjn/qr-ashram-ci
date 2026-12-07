"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { registerStudentSchema, updateStudentSchema, updateParentDirectSchema, changeClassSchema, changeEnrollmentStatusSchema, parseFormData } from "@/lib/validation";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { uploadFile, storageErrorMessage, validateUpload } from "@/lib/storage";
import { changeStudentLifecycle, StudentLifecycleError } from "@/lib/data/student-lifecycle";
import { redirect } from "next/navigation";
import { deriveNextAdmissionNumber } from "./admission-number";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STUDENTS } from "@/lib/data/demo-seed";

export interface RegisterStudentState {
  error?: string;
  message?: string;
  success?: boolean;
  studentId?: string;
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

export async function checkAdmissionAvailability(number: string): Promise<boolean> {
  const trimmedNumber = number.trim();
  if (!trimmedNumber) {
    return false;
  }

  if (await isDemoMode()) {
    return !DEMO_STUDENTS.some(
      (student) => student.admission_number.trim().toUpperCase() === trimmedNumber.toUpperCase()
    );
  }

  const access = await checkAccess("school_admin");
  if ("error" in access) {
    return false;
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("student_extensions")
    .select("profile_id")
    .eq("tenant_id", access.ctx.tenantId)
    .eq("admission_number", trimmedNumber)
    .limit(1);

  if (error) {
    return false;
  }

  return !data || data.length === 0;
}

export async function generateNextAdmissionNumber(): Promise<string> {
  if (await isDemoMode()) {
    return deriveNextAdmissionNumber(DEMO_STUDENTS.map((student) => student.admission_number));
  }

  const access = await checkAccess("school_admin");
  if ("error" in access) {
    throw new Error(access.error);
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("student_extensions")
    .select("admission_number")
    .eq("tenant_id", access.ctx.tenantId)
    .order("admission_number", { ascending: false })
    .limit(50);

  if (error) {
    throw new Error(safeError("Failed to generate admission number", error));
  }

  const existingNumbers = (data ?? [])
    .map((row) => row.admission_number)
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0);

  return deriveNextAdmissionNumber(existingNumbers);
}

export async function registerStudent(
  _prevState: RegisterStudentState,
  formData: FormData
): Promise<RegisterStudentState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  // Auth + authorization
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const tenantId = ctx.tenantId;
  const log = actionLogger({ action: "registerStudent", tenantId, userId: ctx.userId });

  const photoFile = formData.get("photo");
  const selectedPhoto = photoFile instanceof File && photoFile.size > 0 ? photoFile : null;

  if (selectedPhoto) {
    const photoValidationError = validateUpload("profile-images", selectedPhoto);
    if (photoValidationError) {
      return { error: photoValidationError };
    }
  }

  // Validate input
  const parsed = parseFormData(registerStudentSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const {
    firstName, lastName, admissionNumber, rollNumber, gender, dob,
    classId, academicYear, contactPhone, contactEmail,
    aadhaarLast4, religion, category, emergencyContact,
    parents,
    bloodGroup, allergies, chronicConditions, medications, learningAccommodations,
    specialInstructions, alertFlag,
  } = parsed.data;

  const supabase = await createClient();

  // Duplicate detection: check for existing student with same name + phone in this tenant
  const fullName = `${firstName} ${lastName}`;
  const { data: duplicates } = await supabase
    .from("profiles")
    .select("id, full_name, contact_phone")
    .eq("tenant_id", tenantId)
    .eq("role", "student")
    .ilike("full_name", fullName)
    .is("deleted_at", null)
    .limit(1);

  if (duplicates && duplicates.length > 0) {
    const dup = duplicates[0];
    return {
      error: `Possible duplicate: "${dup.full_name}" already exists${dup.contact_phone ? ` (Phone: ${dup.contact_phone})` : ""}. If this is a different student, please modify the name slightly to distinguish them.`,
    };
  }

  // Also check admission number uniqueness (DB constraint exists, but give a better error)
  const { data: existingAdmission } = await supabase
    .from("student_extensions")
    .select("profile_id")
    .eq("tenant_id", tenantId)
    .eq("admission_number", admissionNumber)
    .limit(1);

  if (existingAdmission && existingAdmission.length > 0) {
    return { error: `Admission number "${admissionNumber}" is already in use.` };
  }

  const { data: rpcResult, error: rpcError } = await supabase.rpc("register_student_atomic", {
    p_tenant_id: tenantId,
    p_first_name: firstName,
    p_last_name: lastName,
    p_admission_number: admissionNumber,
    p_roll_number: rollNumber || null,
    p_gender: gender,
    p_dob: dob || null,
    p_academic_year: academicYear,
    p_contact_phone: contactPhone || null,
    p_contact_email: contactEmail || null,
    p_aadhaar_number: aadhaarLast4 || null,
    p_religion: religion || null,
    p_social_category: category || null,
    p_emergency_contact: emergencyContact || null,
    p_class_id: classId || null,
    p_blood_group: bloodGroup || null,
    p_allergies: allergies,
    p_special_instructions: specialInstructions || null,
    p_alert_flag: alertFlag ?? false,
    p_parents: parents,
  });

  if (rpcError) {
    return { error: safeError("Failed to create student profile", rpcError) };
  }

  const registrationResult = rpcResult as { success?: boolean; error?: string; student_id?: string } | null;
  if (!registrationResult?.success || !registrationResult.student_id) {
    return { error: registrationResult?.error ?? "Failed to create student profile. Please try again or contact support." };
  }

  const studentId = registrationResult.student_id;

  let partialWarning: string | null = null;

  const { error: extendedHealthError } = await supabase
    .from("student_health_records")
    .update({
      chronic_conditions: chronicConditions || null,
      medications: medications || null,
      learning_accommodations: learningAccommodations || null,
    })
    .eq("student_profile_id", studentId)
    .eq("tenant_id", tenantId);

  if (extendedHealthError) {
    partialWarning = "Additional health details were not saved. You can update them from Edit Student.";
    log.warn({ studentId, error: extendedHealthError.code ?? "error" }, "student registered without extended health fields");
    await recordAudit(ctx, {
      action: "registerStudent.health_extended_update_failed",
      entityType: "student",
      entityId: studentId,
      metadata: { reason: extendedHealthError.code ?? "error" },
    });
  }

  if (selectedPhoto) {
    const ext = selectedPhoto.type.split("/")[1] === "jpeg"
      ? "jpg"
      : selectedPhoto.type.split("/")[1];
    const uploadResult = await uploadFile(
      ctx,
      "profile-images",
      ["users", `${studentId}.${ext}`],
      selectedPhoto
    );

    if (uploadResult.error) {
      await recordAudit(ctx, {
        action: "upload.failed",
        entityType: "storage",
        metadata: { bucket: "profile-images", reason: "upload_failed" },
      });
      log.warn({ studentId, error: "upload_failed" }, "student registered without profile photo");
      await recordAudit(ctx, {
        action: "registerStudent.photo_skipped",
        entityType: "student",
        entityId: studentId,
        metadata: { reason: "upload_failed" },
      });
      return {
        success: true,
        studentId,
        message: `Student registered successfully. The profile photo was not saved: ${storageErrorMessage({ message: uploadResult.error })} You can retry from the student profile.${partialWarning ? ` ${partialWarning}` : ""}`,
      };
    }

    const { error: photoError } = await supabase
      .from("profiles")
      .update({
        photo_path: uploadResult.path,
        updated_at: new Date().toISOString(),
      })
      .eq("id", studentId)
      .eq("tenant_id", tenantId);

    if (photoError) {
      await recordAudit(ctx, {
        action: "profile.photo.update_failed",
        entityType: "profile",
        entityId: studentId,
        metadata: { reason: photoError.code ?? "error" },
      });
      log.warn({ studentId, error: photoError.code ?? "error" }, "student registered without saved photo path");
      return {
        success: true,
        studentId,
        message: `Student registered successfully, but the profile photo could not be saved. You can retry from the student profile.${partialWarning ? ` ${partialWarning}` : ""}`,
      };
    }
  }

  log.info({ studentId }, "student registered");
  await recordAudit(ctx, { action: "registerStudent", entityType: "student", entityId: studentId });
  return {
    success: true,
    message: `Student registered successfully!${partialWarning ? ` ${partialWarning}` : ""}`,
    studentId,
  };
}

// ─── Update Student ───

export interface UpdateStudentState {
  error?: string;
  success?: boolean;
}

export async function updateStudent(
  _prevState: UpdateStudentState,
  formData: FormData
): Promise<UpdateStudentState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const log = actionLogger({ action: "updateStudent", tenantId: ctx.tenantId, userId: ctx.userId });

  const parsed = parseFormData(updateStudentSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const actionIntent = formData.get("actionIntent");
  const classUpdateRequested = actionIntent === "changeClass";
  const hasParentsInput = formData.has("parents");

  const {
    profileId, firstName, lastName, rollNumber, gender, dob,
    contactPhone, contactEmail, aadhaarLast4, clearAadhaar, religion, category, emergencyContact,
    previousSchool, transportMode, transportRoute, transportPickupPoint,
    classId, academicYear, parents,
    bloodGroup, allergies, chronicConditions, medications, learningAccommodations,
    specialInstructions, alertFlag, status,
  } = parsed.data;

  const supabase = await createClient();

  // 1. Update profile
  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .update({
      full_name: `${firstName} ${lastName}`,
      first_name: firstName,
      last_name: lastName,
      contact_phone: contactPhone || null,
      contact_email: contactEmail || null,
      status,
    })
    .eq("id", profileId)
    .eq("tenant_id", ctx.tenantId)
    .select("id")
    .single();

  if (profileError || !profileData) {
    return { error: safeError("Failed to update student profile", profileError ?? { message: "No rows matched" }) };
  }

  // 2. Update student extension
  const { data: extData, error: extError } = await supabase
    .from("student_extensions")
    .update({
      roll_number: rollNumber || null,
      gender,
      dob: dob || null,
      ...(clearAadhaar
        ? { aadhaar_last4: null, aadhaar_verified_at: null, aadhaar_verified_by: null }
        : aadhaarLast4 ? { aadhaar_last4: aadhaarLast4 } : {}),
      religion: religion || null,
      social_category: category || null,
      emergency_contact: emergencyContact || null,
      previous_school: previousSchool || null,
      transport_mode: transportMode || null,
      transport_route: transportRoute || null,
      transport_pickup_point: transportPickupPoint || null,
    })
    .eq("profile_id", profileId)
    .eq("tenant_id", ctx.tenantId)
    .select("profile_id")
    .single();

  if (extError || !extData) {
    return { error: safeError("Failed to update student record", extError ?? { message: "No rows matched" }) };
  }

  // 3. Update health record
  const { data: healthData, error: healthError } = await supabase
    .from("student_health_records")
    .update({
      blood_group: bloodGroup || null,
      allergies: allergies,
      chronic_conditions: chronicConditions || null,
      medications: medications || null,
      learning_accommodations: learningAccommodations || null,
      special_instructions: specialInstructions || null,
      alert_flag: alertFlag ?? false,
    })
    .eq("student_profile_id", profileId)
    .eq("tenant_id", ctx.tenantId)
    .select("student_profile_id")
    .single();

  if (healthError || !healthData) {
    return { error: safeError("Failed to update health record", healthError ?? { message: "No rows matched" }) };
  }

  if (classUpdateRequested) {
    const now = new Date().toISOString();

    if (classId) {
      const { data: classRecord, error: classValidationError } = await supabase
        .from("classes")
        .select("id")
        .eq("id", classId)
        .eq("tenant_id", ctx.tenantId)
        .is("deleted_at", null)
        .maybeSingle();

      if (classValidationError || !classRecord) {
        return {
          error: safeError(
            "Invalid class assignment",
            classValidationError ?? { message: "Class not found" }
          ),
        };
      }
    }

    let { error: retireClassError } = await supabase
      .from("class_students")
      .update({ deleted_at: now })
      .eq("tenant_id", ctx.tenantId)
      .eq("student_profile_id", profileId)
      .is("deleted_at", null);

    if (isMissingColumnError(retireClassError, "deleted_at")) {
      const { error: legacyDeleteError } = await supabase
        .from("class_students")
        .delete()
        .eq("tenant_id", ctx.tenantId)
        .eq("student_profile_id", profileId);
      retireClassError = legacyDeleteError;
    }

    if (retireClassError) {
      return { error: safeError("Failed to update class assignment", retireClassError) };
    }

    if (classId && academicYear) {
      // Remove any soft-deleted rows for same key to avoid unique constraint violation
      await supabase
        .from("class_students")
        .delete()
        .eq("tenant_id", ctx.tenantId)
        .eq("class_id", classId)
        .eq("student_profile_id", profileId)
        .eq("academic_year", academicYear)
        .not("deleted_at", "is", null);

      const { error: assignClassError } = await supabase
        .from("class_students")
        .insert({
          tenant_id: ctx.tenantId,
          class_id: classId,
          student_profile_id: profileId,
          academic_year: academicYear,
        });

      if (assignClassError) {
        return { error: safeError("Failed to assign class", assignClassError) };
      }
    }
  }

  if (hasParentsInput) {
    const now = new Date().toISOString();
    const submittedParents = parents ?? [];

    const { data: existingLinks, error: existingLinksError } = await supabase
      .from("parent_student_links")
      .select("id, parent_profile_id, relation, is_emergency_contact")
      .eq("tenant_id", ctx.tenantId)
      .eq("student_profile_id", profileId)
      .is("deleted_at", null);

    if (existingLinksError) {
      return { error: safeError("Failed to read parent links", existingLinksError) };
    }

    const existingParentIds = new Set((existingLinks ?? []).map((link) => link.parent_profile_id));
    const existingLinkByParentId = new Map(
      (existingLinks ?? []).map((link) => [link.parent_profile_id, link])
    );
    const retainedParentIds = new Set<string>();

    for (const guardian of submittedParents) {
      const providedParentId = (guardian.parentProfileId ?? "").trim();
      const parentProfileId =
        providedParentId.length > 0 && existingParentIds.has(providedParentId)
          ? providedParentId
          : null;

      if (parentProfileId) {
        const { data: updatedParent, error: updateParentError } = await supabase
          .from("profiles")
          .update({
            full_name: `${guardian.firstName} ${guardian.lastName}`,
            first_name: guardian.firstName,
            last_name: guardian.lastName,
            contact_phone: guardian.phone || null,
            contact_email: guardian.email || null,
            status: "ACTIVE",
          })
          .eq("id", parentProfileId)
          .eq("tenant_id", ctx.tenantId)
          .eq("role", "parent")
          .is("deleted_at", null)
          .select("id")
          .maybeSingle();

        if (updateParentError || !updatedParent) {
          return {
            error: safeError(
              "Failed to update parent profile",
              updateParentError ?? { message: "Parent not found" }
            ),
          };
        }

        const existingLink = existingLinkByParentId.get(parentProfileId);
        const emergencyContact = guardian.isEmergencyContact ?? false;

        if (
          !existingLink ||
          existingLink.relation !== guardian.relation ||
          Boolean(existingLink.is_emergency_contact) !== emergencyContact
        ) {
          const { error: updateLinkError } = await supabase
            .from("parent_student_links")
            .update({
              relation: guardian.relation,
              is_emergency_contact: emergencyContact,
            })
            .eq("tenant_id", ctx.tenantId)
            .eq("student_profile_id", profileId)
            .eq("parent_profile_id", parentProfileId);

          if (updateLinkError) {
            return { error: safeError("Failed to update parent relation", updateLinkError) };
          }
        }

        retainedParentIds.add(parentProfileId);
        continue;
      }

      const { data: createdParent, error: createParentError } = await supabase
        .from("profiles")
        .insert({
          tenant_id: ctx.tenantId,
          full_name: `${guardian.firstName} ${guardian.lastName}`,
          first_name: guardian.firstName,
          last_name: guardian.lastName,
          role: "parent",
          qr_hash: "",
          status: "ACTIVE",
          contact_phone: guardian.phone || null,
          contact_email: guardian.email || null,
        })
        .select("id")
        .single();

      if (createParentError || !createdParent) {
        return {
          error: safeError(
            "Failed to create parent profile",
            createParentError ?? { message: "Insert failed" }
          ),
        };
      }

      const { error: createLinkError } = await supabase
        .from("parent_student_links")
        .insert({
          tenant_id: ctx.tenantId,
          parent_profile_id: createdParent.id,
          student_profile_id: profileId,
          relation: guardian.relation,
          is_emergency_contact: guardian.isEmergencyContact ?? false,
        });

      if (createLinkError) {
        return { error: safeError("Failed to link parent profile", createLinkError) };
      }

      retainedParentIds.add(createdParent.id);
    }

    const linksToRetire = (existingLinks ?? [])
      .filter((link) => !retainedParentIds.has(link.parent_profile_id))
      .map((link) => link.id);

    if (linksToRetire.length > 0) {
      let { error: retireLinksError } = await supabase
        .from("parent_student_links")
        .update({ deleted_at: now })
        .eq("tenant_id", ctx.tenantId)
        .in("id", linksToRetire);

      if (isMissingColumnError(retireLinksError, "deleted_at")) {
        const { error: legacyDeleteLinksError } = await supabase
          .from("parent_student_links")
          .delete()
          .eq("tenant_id", ctx.tenantId)
          .in("id", linksToRetire);
        retireLinksError = legacyDeleteLinksError;
      }

      if (retireLinksError) {
        return { error: safeError("Failed to remove parent relation", retireLinksError) };
      }
    }
  }

  log.info({ profileId }, "student updated");
  await recordAudit(ctx, { action: "updateStudent", entityType: "student", entityId: profileId });
  redirect(`/dashboard/students/${profileId}`);
}

// ─── Sibling Link/Unlink ───

export async function linkSibling(_prev: { error?: string }, formData: FormData) {
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const supabase = await createClient();

  const studentId = (formData.get("studentId") as string)?.trim();
  const siblingId = (formData.get("siblingId") as string)?.trim();
  if (!studentId || !siblingId || studentId === siblingId) {
    return { error: "Invalid sibling selection" };
  }

  // Enforce ordered pair for the symmetric constraint
  const [a, b] = studentId < siblingId ? [studentId, siblingId] : [siblingId, studentId];

  const { error } = await supabase
    .from("sibling_links")
    .insert({ tenant_id: ctx.tenantId, student_a: a, student_b: b });

  if (error) {
    if (error.code === "23505") return { error: "Already linked as siblings" };
    return { error: safeError("Failed to link sibling", error) };
  }

  await recordAudit(ctx, { action: "linkSibling", entityType: "student", entityId: studentId });
  redirect(`/dashboard/students/${studentId}`);
}

export async function unlinkSibling(_prev: { error?: string }, formData: FormData) {
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;
  const supabase = await createClient();

  const studentId = (formData.get("studentId") as string)?.trim();
  const siblingId = (formData.get("siblingId") as string)?.trim();
  if (!studentId || !siblingId) return { error: "Missing student IDs" };

  const [a, b] = studentId < siblingId ? [studentId, siblingId] : [siblingId, studentId];

  const { error } = await supabase
    .from("sibling_links")
    .delete()
    .eq("tenant_id", ctx.tenantId)
    .eq("student_a", a)
    .eq("student_b", b);

  if (error) return { error: safeError("Failed to unlink sibling", error) };

  await recordAudit(ctx, { action: "unlinkSibling", entityType: "student", entityId: studentId });
  redirect(`/dashboard/students/${studentId}`);
}

// ─── Direct Parent Update (from detail page) ───

export async function updateParentDirect(
  _prev: { error?: string },
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(updateParentDirectSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { parentProfileId, studentId, firstName, lastName, relation, phone, email, isEmergencyContact } = parsed.data;
  const supabase = await createClient();

  const { error: updateError } = await supabase
    .from("profiles")
    .update({
      full_name: `${firstName} ${lastName}`,
      first_name: firstName,
      last_name: lastName,
      contact_phone: phone || null,
      contact_email: email || null,
    })
    .eq("id", parentProfileId)
    .eq("tenant_id", ctx.tenantId)
    .eq("role", "parent")
    .is("deleted_at", null);

  if (updateError) return { error: safeError("Failed to update parent", updateError) };

  const { error: linkError } = await supabase
    .from("parent_student_links")
    .update({
      relation,
      is_emergency_contact: isEmergencyContact ?? false,
    })
    .eq("tenant_id", ctx.tenantId)
    .eq("student_profile_id", studentId)
    .eq("parent_profile_id", parentProfileId)
    .is("deleted_at", null);

  if (linkError) return { error: safeError("Failed to update parent link", linkError) };

  await recordAudit(ctx, { action: "updateParentDirect", entityType: "student", entityId: studentId });
  redirect(`/dashboard/students/${studentId}`);
}

// ─── Remove Parent (from detail page) ───

export async function removeParentDirect(
  _prev: { error?: string },
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const studentId = (formData.get("studentId") as string)?.trim();
  const parentProfileId = (formData.get("parentProfileId") as string)?.trim();
  if (!studentId || !parentProfileId) return { error: "Missing required fields" };

  const supabase = await createClient();
  const now = new Date().toISOString();

  let { error: retireError } = await supabase
    .from("parent_student_links")
    .update({ deleted_at: now })
    .eq("tenant_id", ctx.tenantId)
    .eq("student_profile_id", studentId)
    .eq("parent_profile_id", parentProfileId)
    .is("deleted_at", null);

  if (isMissingColumnError(retireError, "deleted_at")) {
    const { error: legacyDeleteError } = await supabase
      .from("parent_student_links")
      .delete()
      .eq("tenant_id", ctx.tenantId)
      .eq("student_profile_id", studentId)
      .eq("parent_profile_id", parentProfileId);
    retireError = legacyDeleteError;
  }

  if (retireError) return { error: safeError("Failed to remove parent", retireError) };

  await recordAudit(ctx, { action: "removeParent", entityType: "student", entityId: studentId });
  redirect(`/dashboard/students/${studentId}`);
}

// ─── Direct Class Change (from detail page) ───

export async function changeClassDirect(
  _prev: { error?: string },
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(changeClassSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { profileId, classId, academicYear } = parsed.data;
  const supabase = await createClient();
  const now = new Date().toISOString();

  // Validate target class exists
  const { data: classRecord, error: classValidationError } = await supabase
    .from("classes")
    .select("id")
    .eq("id", classId)
    .eq("tenant_id", ctx.tenantId)
    .is("deleted_at", null)
    .maybeSingle();

  if (classValidationError || !classRecord) {
    return { error: safeError("Invalid class", classValidationError ?? { message: "Class not found" }) };
  }

  // Soft-delete existing class assignment
  let { error: retireError } = await supabase
    .from("class_students")
    .update({ deleted_at: now })
    .eq("tenant_id", ctx.tenantId)
    .eq("student_profile_id", profileId)
    .is("deleted_at", null);

  if (isMissingColumnError(retireError, "deleted_at")) {
    const { error: legacyDeleteError } = await supabase
      .from("class_students")
      .delete()
      .eq("tenant_id", ctx.tenantId)
      .eq("student_profile_id", profileId);
    retireError = legacyDeleteError;
  }

  if (retireError) return { error: safeError("Failed to update class", retireError) };

  // Remove soft-deleted rows for same key to avoid unique constraint violation
  await supabase
    .from("class_students")
    .delete()
    .eq("tenant_id", ctx.tenantId)
    .eq("class_id", classId)
    .eq("student_profile_id", profileId)
    .eq("academic_year", academicYear)
    .not("deleted_at", "is", null);

  const { error: assignError } = await supabase
    .from("class_students")
    .insert({
      tenant_id: ctx.tenantId,
      class_id: classId,
      student_profile_id: profileId,
      academic_year: academicYear,
    });

  if (assignError) return { error: safeError("Failed to assign class", assignError) };

  await recordAudit(ctx, { action: "changeClass", entityType: "student", entityId: profileId });
  redirect(`/dashboard/students/${profileId}`);
}

// ─── Enrollment Status Change ───

export async function changeEnrollmentStatus(
  _prev: { error?: string },
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };
  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(changeEnrollmentStatusSchema, formData);
  if (!parsed.success) return { error: parsed.error };

  const { profileId, enrollmentStatus, reason, statusDate } = parsed.data;
  const supabase = await createClient();

  const effectiveDate = statusDate ?? new Date().toISOString().slice(0, 10);

  try {
    await changeStudentLifecycle(
      profileId,
      enrollmentStatus,
      reason ?? "",
      effectiveDate,
      supabase,
      ctx.tenantId
    );
  } catch (error) {
    if (error instanceof StudentLifecycleError) {
      return { error: error.message };
    }

    return {
      error: safeError(
        "Failed to update enrollment status",
        error as { message?: string; code?: string }
      ),
    };
  }

  await recordAudit(ctx, { action: "changeEnrollmentStatus", entityType: "student", entityId: profileId });
  redirect(`/dashboard/students/${profileId}`);
}
