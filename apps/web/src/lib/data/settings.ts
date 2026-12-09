import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import type { AuthContext } from "@/lib/rbac";

export interface SchoolSettings {
  name: string;
  address: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  logo_path: string | null;
  subscription_status: string;
  current_plan: string | null;
  language: "en" | "te";
  updated_at: string;
  /** School profile fields (school_admin may change these) */
  telugu_name: string | null;
  udise_code: string | null;
  recognition_number: string | null;
  board_affiliation: string | null;
  medium: string | null;
  principal_name: string | null;
  signature_image_path: string | null;
  seal_image_path: string | null;
  /** Current admin's profile photo path */
  profile_photo_path: string | null;
  academic_year: string;
}

const DEMO_SCHOOL: SchoolSettings = {
  name: "Demo School",
  address: "123 Demo Lane, Demo City",
  contact_email: "admin@demo-school.example",
  contact_phone: "+91 99999 00000",
  logo_path: null,
  subscription_status: "active",
  current_plan: null,
  language: "en",
  updated_at: new Date().toISOString(),
  telugu_name: null,
  udise_code: null,
  recognition_number: null,
  board_affiliation: null,
  medium: null,
  principal_name: null,
  signature_image_path: null,
  seal_image_path: null,
  profile_photo_path: null,
  academic_year: "2025-26",
};

export async function getSchoolSettings(ctx: AuthContext): Promise<SchoolSettings> {
  if (await isDemoMode()) return DEMO_SCHOOL;

  const supabase = await createClient();

  // Get school for the current tenant
  const { data: school, error } = await supabase
    .from("schools")
    .select("name, address, contact_email, contact_phone, logo_path, telugu_name, udise_code, recognition_number, board_affiliation, medium, principal_name, signature_image_path, seal_image_path, subscription_status, current_plan, updated_at")
    .eq("id", ctx.tenantId)
    .single();

  if (error) throw error;

  const [profile, latestClass, language] = await Promise.all([
    supabase.from("profiles").select("photo_path").eq("id", ctx.profileId).maybeSingle(),
    supabase.from("classes").select("academic_year").eq("tenant_id", ctx.tenantId)
      .is("deleted_at", null).order("academic_year", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("school_settings").select("value").eq("tenant_id", ctx.tenantId)
      .eq("section", "language").maybeSingle(),
  ]);
  if (language.error) throw language.error;

  return {
    ...school,
    profile_photo_path: profile.data?.photo_path ?? null,
    language: language.data?.value === "te" ? "te" : "en",
    academic_year: latestClass.data?.academic_year ?? "—",
  };
}

export async function getSchoolSettingsHistory(ctx: AuthContext) {
  if (await isDemoMode()) return [];

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_log")
    .select("id, profile_id, created_at, metadata, actor:profiles!audit_log_profile_id_fkey(full_name)")
    .eq("tenant_id", ctx.tenantId)
    .eq("entity_id", ctx.tenantId)
    .in("action", ["school.profile.changed", "school.language.changed"])
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(50);

  if (error) throw error;
  return data.map(({ actor, ...entry }) => ({
    ...entry,
    actor: (Array.isArray(actor) ? actor[0] : actor)?.full_name ?? entry.profile_id,
  }));
}
