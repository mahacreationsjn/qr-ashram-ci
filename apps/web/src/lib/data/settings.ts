import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";

export interface SchoolSettings {
  id: string;
  name: string;
  slug: string;
  address: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  logo_path: string | null;
  subscription_status: string;
  created_at: string;
  updated_at: string;
  /** Current admin's profile photo path */
  profile_photo_path: string | null;
  /** Computed stats */
  total_students: number;
  total_staff: number;
  total_classes: number;
  academic_year: string;
}

const DEMO_SCHOOL: SchoolSettings = {
  id: "demo-school",
  name: "Demo School",
  slug: "demo-school",
  address: "123 Demo Lane, Demo City",
  contact_email: "admin@demo-school.example",
  contact_phone: "+91 99999 00000",
  logo_path: null,
  subscription_status: "active",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  profile_photo_path: null,
  total_students: 12,
  total_staff: 4,
  total_classes: 8,
  academic_year: "2025-26",
};

export async function getSchoolSettings(): Promise<SchoolSettings> {
  if (await isDemoMode()) return DEMO_SCHOOL;

  const supabase = await createClient();

  // Get school for the current tenant
  const { data: school, error } = await supabase
    .from("schools")
    .select("id, name, slug, address, contact_email, contact_phone, logo_path, subscription_status, created_at, updated_at")
    .limit(1)
    .single();

  if (error) throw error;

  // Get current user's profile photo
  const {
    data: { user },
  } = await supabase.auth.getUser();
  let profilePhotoPath: string | null = null;
  if (user) {
    const { data: profile } = await supabase
      .from("profiles")
      .select("photo_path")
      .eq("user_id", user.id)
      .maybeSingle();
    profilePhotoPath = profile?.photo_path ?? null;
  }

  // Fetch counts in parallel
  const [studentsRes, staffRes, classesRes] = await Promise.all([
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "student")
      .is("deleted_at", null),
    supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .in("role", ["school_admin", "teacher", "staff"])
      .is("deleted_at", null),
    supabase
      .from("classes")
      .select("id", { count: "exact", head: true })
      .is("deleted_at", null),
  ]);

  // Determine current academic year from most recent class
  const { data: latestClass } = await supabase
    .from("classes")
    .select("academic_year")
    .is("deleted_at", null)
    .order("academic_year", { ascending: false })
    .limit(1)
    .maybeSingle();

  return {
    ...school,
    profile_photo_path: profilePhotoPath,
    total_students: studentsRes.count ?? 0,
    total_staff: staffRes.count ?? 0,
    total_classes: classesRes.count ?? 0,
    academic_year: latestClass?.academic_year ?? "—",
  };
}
