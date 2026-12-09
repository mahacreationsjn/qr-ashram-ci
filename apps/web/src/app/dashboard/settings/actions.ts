"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { validateUpload, uploadFile, deleteFile } from "@/lib/storage";
import { z } from "zod/v4";
import { revalidatePath } from "next/cache";

const updateSchoolSchema = z.object({
  name: z.string().trim().min(2, "Enter a legal name of at least two characters.").max(200),
  telugu_name: z.string().trim().max(200).nullable(),
  address: z.string().trim().max(500).nullable(),
  udise_code: z.string().trim().regex(/^([0-9]{11})?$/, "Enter an 11-digit UDISE code.").nullable(),
  recognition_number: z.string().trim().max(100).nullable(),
  board_affiliation: z.string().trim().max(100).nullable(),
  medium: z.string().trim().max(100).nullable(),
  principal_name: z.string().trim().max(200).nullable(),
  contact_email: z.string().trim().max(254).pipe(z.email("Invalid email address.").or(z.literal(""))).nullable(),
  contact_phone: z.string().trim().max(20).nullable(),
});

const schoolLanguageSchema = z.enum(["en", "te"]);

export interface UpdateSchoolState {
  error?: string;
  success?: boolean;
}

export async function updateSchoolSettings(
  _prevState: UpdateSchoolState,
  formData: FormData
): Promise<UpdateSchoolState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  if (access.ctx.role !== "school_admin") return { error: "School admin access required." };

  const raw = Object.fromEntries(updateSchoolSchema.keyof().options.map((field) => [
    field,
    formData.get(field),
  ]));
  const parsed = updateSchoolSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues.map((issue) => issue.message).join(" ") };
  }

  const profile = Object.fromEntries(
    Object.entries(parsed.data).filter(([, value]) => value !== null)
      .map(([field, value]) => [field, value || null])
  );
  const version = formData.get("profile_version");
  if (version !== null && !z.iso.datetime({ offset: true }).safeParse(version).success) {
    return { error: "Refresh settings before saving the profile." };
  }

  const supabase = await createClient();
  const update = supabase.from("schools")
    .update({ ...profile, updated_at: new Date().toISOString() })
    .eq("id", access.ctx.tenantId)
    .is("deleted_at", null);
  if (typeof version === "string") update.eq("updated_at", version);

  const { data, error } = await update.select("id").maybeSingle();
  if (error) return { error: safeError("Failed to update school settings", error) };
  if (!data) return { error: "The school profile changed. Refresh settings before saving again." };

  revalidatePath("/dashboard/settings");
  return { success: true };
}

export async function updateSchoolLanguage(
  _prevState: UpdateSchoolState,
  formData: FormData
): Promise<UpdateSchoolState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  if (access.ctx.role !== "school_admin") return { error: "School admin access required." };

  const parsed = schoolLanguageSchema.safeParse(formData.get("language"));
  if (!parsed.success) return { error: "Choose English or Telugu." };

  const supabase = await createClient();
  const { error } = await supabase.from("school_settings").upsert({
    tenant_id: access.ctx.tenantId,
    section: "language",
    value: parsed.data,
  });
  if (error) return { error: safeError("Failed to update the school language", error) };

  revalidatePath("/dashboard/settings");
  return { success: true };
}

// ─── Profile Photo Upload ───

// @validator:skip-zod
export async function uploadProfilePhoto(
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin", "teacher", "staff");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const file = formData.get("file") as File | null;
  const profileId = formData.get("profileId") as string | null;
  if (!file || !profileId) return { error: "Missing file or profile ID." };

  // IDOR gate: non-admin roles may only upload to their own profile or to student profiles.
  // Teachers and staff cannot overwrite another staff/teacher's photo.
  if (ctx.role !== "platform_admin" && ctx.role !== "school_admin" && profileId !== ctx.profileId) {
    const supabaseIdo = await createClient();
    const { data: target } = await supabaseIdo
      .from("profiles")
      .select("role")
      .eq("id", profileId)
      .eq("tenant_id", ctx.tenantId)
      .single();
    if (!target || target.role !== "student") {
      return { error: "Unauthorized" };
    }
  }

  // Validate file against bucket limits (covers size + MIME type)
  const mimeError = validateUpload("profile-images", file);
  if (mimeError) return { error: mimeError };

  const ext = file.type.split("/")[1] === "jpeg" ? "jpg" : file.type.split("/")[1];
  const result = await uploadFile(ctx, "profile-images", ["users", `${profileId}.${ext}`], file);
  if (result.error) return { error: safeError("Photo upload failed", { message: result.error }) };

  // Update profile record
  const supabase = await createClient();
  const { error } = await supabase
    .from("profiles")
    .update({ photo_path: result.path, updated_at: new Date().toISOString() })
    .eq("id", profileId)
    .eq("tenant_id", ctx.tenantId);

  if (error) return { error: safeError("Failed to save photo", error) };

  await recordAudit(ctx, {
    action: "profile.photo.uploaded",
    entityType: "profile",
    entityId: profileId,
  });

  revalidatePath("/dashboard/settings");
  revalidatePath(`/dashboard/students/${profileId}`);
  return {};
}

export async function removeProfilePhoto(
  profileId: string
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  // Get current photo path
  const supabase = await createClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("photo_path")
    .eq("id", profileId)
    .eq("tenant_id", ctx.tenantId)
    .single();

  if (profile?.photo_path) {
    await deleteFile(ctx, "profile-images", profile.photo_path);
  }

  const { error } = await supabase
    .from("profiles")
    .update({ photo_path: null, updated_at: new Date().toISOString() })
    .eq("id", profileId)
    .eq("tenant_id", ctx.tenantId);

  if (error) return { error: safeError("Failed to remove photo", error) };

  await recordAudit(ctx, {
    action: "profile.photo.removed",
    entityType: "profile",
    entityId: profileId,
  });

  revalidatePath("/dashboard/settings");
  revalidatePath(`/dashboard/students/${profileId}`);
  return {};
}

// ─── School Logo Upload ───

// @validator:skip-zod
export async function uploadSchoolLogo(
  formData: FormData
): Promise<{ error?: string }> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  if (access.ctx.role !== "school_admin") return { error: "School admin access required." };
  const { ctx } = access;

  const file = formData.get("file");
  if (!(file instanceof File)) return { error: "Missing file." };

  const mimeError = validateUpload("school-assets", file);
  if (mimeError) return { error: mimeError };

  const ext = file.type.split("/")[1] === "jpeg" ? "jpg" : file.type.split("/")[1];
  const result = await uploadFile(ctx, "school-assets", ["logo", `${crypto.randomUUID()}.${ext}`], file);
  if (result.error) return { error: safeError("Logo upload failed", { message: result.error }) };

  const supabase = await createClient();
  const { data, error, status } = await supabase
    .from("schools")
    .update({ logo_path: result.path, updated_at: new Date().toISOString() })
    .eq("id", ctx.tenantId)
    .is("deleted_at", null)
    .select("id")
    .single();

  if (error || !data) {
    if (status >= 400 && status < 500) await deleteFile(ctx, "school-assets", result.path);
    return { error: safeError("Failed to save logo", error ?? { message: "School unavailable" }) };
  }

  revalidatePath("/dashboard/settings");
  return {};
}

async function uploadSchoolDocumentMark(
  kind: "signature" | "seal",
  formData: FormData
): Promise<UpdateSchoolState> {
  const demoBlock = await demoWriteGuard();
  if (demoBlock) return { error: demoBlock };

  const access = await checkAccess("school_admin");
  if ("error" in access) return { error: access.error };
  if (access.ctx.role !== "school_admin") return { error: "School admin access required." };

  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Choose an image to upload." };
  const bucket = "school-document-marks";
  const validationError = validateUpload(bucket, file);
  if (validationError) return { error: validationError };

  const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
  const uploaded = await uploadFile(access.ctx, bucket, [kind, `${crypto.randomUUID()}.${extension}`], file);
  if (uploaded.error) return { error: safeError("Failed to upload document image", { message: uploaded.error }) };

  const supabase = await createClient();
  const { error, status } = await supabase.rpc("register_school_document_mark", {
    p_kind: kind,
    p_path: uploaded.path,
  });
  if (error) {
    if (status >= 400 && status < 500) await deleteFile(access.ctx, bucket, uploaded.path);
    return { error: safeError("Failed to save document image", error) };
  }

  revalidatePath("/dashboard/settings");
  return { success: true };
}

// @validator:skip-zod
export async function uploadSchoolSignature(
  _prevState: UpdateSchoolState,
  formData: FormData
): Promise<UpdateSchoolState> {
  return uploadSchoolDocumentMark("signature", formData);
}

// @validator:skip-zod
export async function uploadSchoolSeal(
  _prevState: UpdateSchoolState,
  formData: FormData
): Promise<UpdateSchoolState> {
  return uploadSchoolDocumentMark("seal", formData);
}
