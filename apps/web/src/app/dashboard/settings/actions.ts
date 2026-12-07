"use server";

import { createClient } from "@/lib/supabase/server";
import { checkAccess, safeError, demoWriteGuard } from "@/lib/rbac";
import { validateUpload } from "@/lib/storage";
import { actionLogger } from "@/lib/logger";
import { recordAudit } from "@/lib/audit";
import { uploadFile, deleteFile, storagePath } from "@/lib/storage";
import { z } from "zod/v4";
import { revalidatePath } from "next/cache";

const updateSchoolSchema = z.object({
  name: z.string().min(2, "School name is required").max(200),
  address: z.string().max(500).optional(),
  contact_email: z.email("Invalid email").optional().or(z.literal("")),
  contact_phone: z.string().max(20).optional(),
});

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
  const { ctx } = access;

  const log = actionLogger({ action: "updateSchoolSettings", tenantId: ctx.tenantId, userId: ctx.userId });

  const raw = {
    name: formData.get("name"),
    address: formData.get("address"),
    contact_email: formData.get("contact_email"),
    contact_phone: formData.get("contact_phone"),
  };

  const parsed = updateSchoolSchema.safeParse(raw);
  if (!parsed.success) {
    return { error: parsed.error.issues.map((i) => i.message).join(", ") };
  }
  const { name, address, contact_email, contact_phone } = parsed.data;

  const supabase = await createClient();

  const { error } = await supabase
    .from("schools")
    .update({
      name,
      address: address || null,
      contact_email: contact_email || null,
      contact_phone: contact_phone || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", ctx.tenantId);

  if (error) {
    log.error({ error: error.message }, "Failed to update school settings");
    return { error: safeError("Failed to update school settings", error) };
  }

  await recordAudit(ctx, {
    action: "school.settings.updated",
    entityType: "school",
    entityId: ctx.tenantId,
    metadata: { fields_updated: Object.keys(parsed.data) },
  });

  log.info({ tenantId: ctx.tenantId }, "School settings updated");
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
  const { ctx } = access;

  const file = formData.get("file") as File | null;
  if (!file) return { error: "Missing file." };

  const mimeError = validateUpload("school-assets", file);
  if (mimeError) return { error: mimeError };

  const ext = file.type.split("/")[1] === "jpeg" ? "jpg" : file.type.split("/")[1];
  const result = await uploadFile(ctx, "school-assets", [`logo.${ext}`], file);
  if (result.error) return { error: safeError("Logo upload failed", { message: result.error }) };

  const supabase = await createClient();
  const { error } = await supabase
    .from("schools")
    .update({ logo_path: result.path, updated_at: new Date().toISOString() })
    .eq("id", ctx.tenantId);

  if (error) return { error: safeError("Failed to save logo", error) };

  await recordAudit(ctx, {
    action: "school.logo.uploaded",
    entityType: "school",
    entityId: ctx.tenantId,
  });

  revalidatePath("/dashboard/settings");
  return {};
}
