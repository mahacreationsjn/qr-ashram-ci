"use server";

import { z } from "zod";
import { checkAccess, safeError } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { parseFormData } from "@/lib/validation";
import { createAdminClient } from "@/lib/supabase/admin";

// ─── Schema ─────────────────────────────────────────────────────────────────

export const onboardSchoolSchema = z.object({
  school_name: z.string().trim().min(2, "School name is required").max(120),
  admin_email: z.string().email("Invalid email"),
  admin_full_name: z.string().trim().min(2, "Admin name is required").max(120),
  plan: z.enum(["trial", "standard", "premium"] as const, {
    message: "Select a valid plan",
  }),
  default_classes: z.string().trim().optional(),
});

export type OnboardSchoolState =
  | { status: "idle" }
  | { status: "success"; schoolId: string; schoolName: string }
  | { status: "error"; error: string };

// ─── Action ─────────────────────────────────────────────────────────────────

export async function onboardSchool(
  _prev: OnboardSchoolState,
  formData: FormData
): Promise<OnboardSchoolState> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { status: "error", error: access.error };
  const { ctx } = access;

  const parsed = parseFormData(onboardSchoolSchema, formData);
  if (!parsed.success) return { status: "error", error: parsed.error };

  const { school_name, admin_email, admin_full_name, plan, default_classes } =
    parsed.data;

  const supabase = createAdminClient();

  // 1. Create school record
  const { data: school, error: schoolErr } = await supabase
    .from("schools")
    .insert({
      name: school_name,
      subscription_status: plan === "trial" ? "trial" : "pending",
    })
    .select("id, name")
    .single();

  if (schoolErr || !school) {
    return {
      status: "error",
      error: safeError("Failed to create school", schoolErr ?? { message: "No data returned" }),
    };
  }

  // 2. Create default classes if provided (comma-separated names)
  if (default_classes) {
    const classNames = default_classes
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20); // max 20 default classes

    if (classNames.length > 0) {
      const classRows = classNames.map((name) => ({
        tenant_id: school.id,
        name,
      }));
      const { error: classesErr } = await supabase.from("classes").insert(classRows);

      if (classesErr) {
        return {
          status: "error",
          error: safeError("onboarding:classes-insert", classesErr),
        };
      }
    }
  }

  // 3. Audit the onboarding action
  await recordAudit(ctx, {
    action: "onboardSchool",
    entityType: "school",
    entityId: school.id,
    metadata: {
      school_name,
      admin_email,
      admin_full_name,
      plan,
      default_classes: default_classes ?? null,
    },
  });

  return { status: "success", schoolId: school.id, schoolName: school.name };
}
