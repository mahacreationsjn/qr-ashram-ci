import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STAFF, getDemoStaffById } from "@/lib/data/demo-seed";

export interface StaffListItem {
  id: string;
  full_name: string;
  role: string;
  qr_hash: string;
  status: string;
  contact_phone: string;
  contact_email: string;
  staff_role: string;
  designation: string;
  department: string;
  joined_date: string;
  classes: string[];
}

export interface GetStaffParams {
  query?: string;
  role?: string;
  status?: string;
  page?: number;
  limit?: number;
}

export interface GetStaffResult {
  staff: StaffListItem[];
  totalCount: number;
}

function escapeLike(value: string) {
  return value.replace(/[%_]/g, (m) => `\\${m}`);
}

export async function getStaff({
  query,
  role,
  status,
  page = 1,
  limit = 20,
}: GetStaffParams = {}): Promise<GetStaffResult> {
  const normalizedQuery = (query ?? "").trim();
  const normalizedRole = (role ?? "").trim().toUpperCase();
  const normalizedStatus = (status ?? "").trim().toUpperCase();
  const currentPage = Math.max(page, 1);
  const pageSize = Math.max(limit, 1);

  if (await isDemoMode()) {
    const filtered = DEMO_STAFF.filter((m) => {
      const roleUpper = (m.staff_role ?? "").toUpperCase();
      const matchQ =
        !normalizedQuery ||
        m.full_name.toLowerCase().includes(normalizedQuery.toLowerCase()) ||
        (m.designation ?? "").toLowerCase().includes(normalizedQuery.toLowerCase()) ||
        (m.contact_phone ?? "").toLowerCase().includes(normalizedQuery.toLowerCase()) ||
        (m.contact_email ?? "").toLowerCase().includes(normalizedQuery.toLowerCase()) ||
        (m.qr_hash ?? "").toLowerCase().includes(normalizedQuery.toLowerCase());
      const matchRole =
        !normalizedRole ||
        roleUpper === normalizedRole ||
        // STAFF_OPERATOR covers legacy "staff" entries in demo seed
        (normalizedRole === "STAFF_OPERATOR" && roleUpper === "STAFF");
      const matchStatus =
        !normalizedStatus || (m.status ?? "ACTIVE").toUpperCase() === normalizedStatus;
      return matchQ && matchRole && matchStatus;
    });
    const start = (currentPage - 1) * pageSize;
    return {
      staff: filtered.slice(start, start + pageSize).map((m) => ({
        id: m.id,
        full_name: m.full_name,
        role: m.role,
        qr_hash: m.qr_hash ?? "",
        status: m.status ?? "ACTIVE",
        contact_phone: m.contact_phone ?? "",
        contact_email: m.contact_email ?? "",
        staff_role: m.staff_role ?? "",
        designation: m.designation ?? "",
        department: m.department ?? "",
        joined_date: m.joined_date ?? "",
        classes: m.classes ?? [],
      })),
      totalCount: filtered.length,
    };
  }

  const supabase = await createClient();

  // Pre-filter profile IDs by staff_role (stored in staff_extensions)
  let staffIdFilter: string[] | null = null;
  if (normalizedRole) {
    const roleValue =
      normalizedRole === "STAFF_OPERATOR" ? "STAFF_OPERATOR" : normalizedRole;
    const { data: extMatches } = await supabase
      .from("staff_extensions")
      .select("profile_id")
      .eq("staff_role", roleValue);
    staffIdFilter = (extMatches ?? []).map((e) => e.profile_id);
    if (staffIdFilter.length === 0) return { staff: [], totalCount: 0 };
  }

  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize - 1;

  let queryBuilder = supabase
    .from("profiles")
    .select(
      `
      id,
      full_name,
      role,
      qr_hash,
      status,
      contact_phone,
      contact_email,
      created_at,
      staff_extensions!staff_extensions_profile_id_fkey (
        staff_role,
        designation,
        department,
        joined_date
      )
    `,
      { count: "exact" }
    )
    .in("role", ["school_admin", "teacher", "staff"])
    .is("deleted_at", null);

  if (staffIdFilter) {
    queryBuilder = queryBuilder.in("id", staffIdFilter);
  }

  if (normalizedStatus) {
    queryBuilder = queryBuilder.eq("status", normalizedStatus);
  }

  if (normalizedQuery) {
    const likeQ = `%${escapeLike(normalizedQuery)}%`;
    queryBuilder = queryBuilder.or(
      `full_name.ilike.${likeQ},qr_hash.ilike.${likeQ},contact_phone.ilike.${likeQ},contact_email.ilike.${likeQ}`
    );
  }

  const { data, error, count } = await queryBuilder
    .order("created_at", { ascending: false })
    .range(start, end);

  if (error) throw error;

  // Get class assignments for returned staff
  const staffIds = (data ?? []).map((s) => s.id);

  const { data: classTeachers } = await supabase
    .from("class_teachers")
    .select(`
      teacher_profile_id,
      is_class_teacher,
      classes (
        name,
        section
      )
    `)
    .in("teacher_profile_id", staffIds.length > 0 ? staffIds : ["__none__"]);

  const classMap = new Map<string, string[]>();
  for (const ct of classTeachers ?? []) {
    const cls = ct.classes as unknown as { name: string; section: string } | null;
    if (!cls) continue;
    const label = `${cls.name} — ${cls.section}${ct.is_class_teacher ? " (CT)" : ""}`;
    const existing = classMap.get(ct.teacher_profile_id) ?? [];
    existing.push(label);
    classMap.set(ct.teacher_profile_id, existing);
  }

  const staff = (data ?? []).map((s) => {
    const ext = Array.isArray(s.staff_extensions) ? s.staff_extensions[0] : s.staff_extensions;
    return {
      id: s.id,
      full_name: s.full_name,
      role: s.role,
      qr_hash: s.qr_hash ?? "",
      status: s.status ?? "ACTIVE",
      contact_phone: s.contact_phone ?? "",
      contact_email: s.contact_email ?? "",
      staff_role: ext?.staff_role ?? "",
      designation: ext?.designation ?? "",
      department: ext?.department ?? "",
      joined_date: ext?.joined_date ?? "",
      classes: classMap.get(s.id) ?? [],
    };
  });

  return { staff, totalCount: count ?? 0 };
}

interface StaffDetail {
  id: string;
  full_name: string;
  first_name: string | null;
  last_name: string | null;
  role: string;
  qr_hash: string;
  status: string;
  contact_phone: string;
  contact_email: string;
  created_at: string;
  photo_path: string | null;
  staff_role: string;
  designation: string;
  department: string;
  joined_date: string;
  classes: {
    assignment_id: string;
    class_id: string;
    class_name: string;
    section: string;
    is_class_teacher: boolean;
  }[];
}

export async function getStaffById(staffId: string): Promise<StaffDetail | null> {
  if (await isDemoMode()) return getDemoStaffById(staffId);
  const supabase = await createClient();

  const { data: profile, error } = await supabase
    .from("profiles")
    .select(`
      id,
      full_name,
      first_name,
      last_name,
      role,
      qr_hash,
      status,
      contact_phone,
      contact_email,
      created_at,
      photo_path,
      staff_extensions!staff_extensions_profile_id_fkey (
        staff_role,
        designation,
        department,
        joined_date
      )
    `)
    .eq("id", staffId)
    .in("role", ["school_admin", "teacher", "staff"])
    .single();

  if (error) throw error;

  // Get class assignments
  const { data: classTeachers } = await supabase
    .from("class_teachers")
    .select(`
      id,
      is_class_teacher,
      classes (
        id,
        name,
        section
      )
    `)
    .eq("teacher_profile_id", staffId);

  const ext = Array.isArray(profile.staff_extensions)
    ? profile.staff_extensions[0]
    : profile.staff_extensions;

  return {
    id: profile.id,
    full_name: profile.full_name,
    first_name: profile.first_name,
    last_name: profile.last_name,
    role: profile.role,
    qr_hash: profile.qr_hash ?? "",
    status: profile.status ?? "ACTIVE",
    contact_phone: profile.contact_phone ?? "",
    contact_email: profile.contact_email ?? "",
    created_at: profile.created_at,
    photo_path: profile.photo_path ?? null,
    staff_role: ext?.staff_role ?? "",
    designation: ext?.designation ?? "",
    department: ext?.department ?? "",
    joined_date: ext?.joined_date ?? "",
    classes: (classTeachers ?? []).map((ct): {
      assignment_id: string;
      class_id: string;
      class_name: string;
      section: string;
      is_class_teacher: boolean;
    } => {
      const cls = ct.classes as unknown as { id: string; name: string; section: string };
      return {
        assignment_id: ct.id,
        class_id: cls?.id ?? "",
        class_name: cls?.name ?? "",
        section: cls?.section ?? "",
        is_class_teacher: ct.is_class_teacher,
      };
    }),
  };
}
