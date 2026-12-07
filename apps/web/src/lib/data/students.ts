import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STUDENTS, getDemoStudentById } from "@/lib/data/demo-seed";

export interface StudentListItem {
  id: string;
  full_name: string;
  admission_number: string;
  roll_number: string;
  class_id: string;
  class_name: string;
  section: string;
  qr_hash: string;
  status: string;
  parent_name: string;
  parent_phone: string;
  alert_flag: boolean;
}

export interface StudentClassOption {
  id: string;
  name: string;
  section: string;
}

export interface GetStudentsParams {
  classId?: string;
  page?: number;
  pageSize?: number;
  query?: string;
  status?: string;
}

export interface GetStudentsResult {
  students: StudentListItem[];
  totalCount: number;
}

function escapeLikeQuery(value: string) {
  return value.replace(/[%_]/g, (match) => `\\${match}`);
}

function demoClassId(name: string, section: string) {
  return `${name}::${section}`;
}

export async function getStudents({
  classId,
  page = 1,
  pageSize = 10,
  query,
  status,
}: GetStudentsParams = {}): Promise<GetStudentsResult> {
  if (await isDemoMode()) {
    const normalizedQuery = (query ?? "").trim().toLowerCase();
    const normalizedStatus = (status ?? "").trim().toUpperCase();
    const filteredStudents = DEMO_STUDENTS
      .map((student) => ({
        ...student,
        class_id: demoClassId(student.class_name, student.section),
      }))
      .filter((student) => {
        const matchesQuery =
          normalizedQuery.length === 0 ||
          student.full_name.toLowerCase().includes(normalizedQuery) ||
          student.admission_number.toLowerCase().includes(normalizedQuery);
        const matchesClass = !classId || student.class_id === classId;
        const matchesStatus = !normalizedStatus || student.status.toUpperCase() === normalizedStatus;

        return matchesQuery && matchesClass && matchesStatus;
      });

    const start = (Math.max(page, 1) - 1) * Math.max(pageSize, 1);
    const end = start + Math.max(pageSize, 1);

    return {
      students: filteredStudents.slice(start, end),
      totalCount: filteredStudents.length,
    };
  }

  const supabase = await createClient();
  const currentPage = Math.max(page, 1);
  const currentPageSize = Math.max(pageSize, 1);
  const start = (currentPage - 1) * currentPageSize;
  const end = start + currentPageSize - 1;
  const normalizedQuery = (query ?? "").trim();
  const normalizedStatus = (status ?? "").trim().toUpperCase();

  let filteredStudentIds: string[] | null = null;

  if (classId) {
    const { data: classMatches, error: classMatchError } = await supabase
      .from("class_students")
      .select("student_profile_id")
      .eq("class_id", classId)
      .is("deleted_at", null);

    if (classMatchError) {
      throw classMatchError;
    }

    filteredStudentIds = (classMatches ?? []).map((row) => row.student_profile_id);

    if (filteredStudentIds.length === 0) {
      return { students: [], totalCount: 0 };
    }
  }

  let queryBuilder = supabase
    .from("profiles")
    .select(`
      id,
      full_name,
      role,
      qr_hash,
      status,
      contact_phone,
      created_at,
      student_extensions!student_extensions_profile_id_fkey (
        admission_number,
        roll_number,
        gender,
        academic_year
      ),
      student_health_records!student_health_records_student_profile_id_fkey (
        alert_flag
      )
    `, { count: "exact" })
    .eq("role", "student")
    .is("deleted_at", null);

  if (filteredStudentIds) {
    queryBuilder = queryBuilder.in("id", filteredStudentIds);
  }

  if (normalizedStatus) {
    queryBuilder = queryBuilder.eq("status", normalizedStatus);
  }

  if (normalizedQuery) {
    const likeQuery = `%${escapeLikeQuery(normalizedQuery)}%`;
    queryBuilder = queryBuilder.or(
      `full_name.ilike.${likeQuery},student_extensions.admission_number.ilike.${likeQuery}`
    );
  }

  const { data, error, count } = await queryBuilder
    .order("created_at", { ascending: false })
    .range(start, end);

  if (error) throw error;

  // Join class info via class_students
  const studentIds = (data ?? []).map((s) => s.id);

  const { data: classAssignments } = await supabase
    .from("class_students")
    .select(`
      class_id,
      student_profile_id,
      classes (
        name,
        section
      )
    `)
    .in("student_profile_id", studentIds.length > 0 ? studentIds : ["__none__"])
    .is("deleted_at", null);

  // Resolve parent info explicitly instead of relying on embedded joins.
  const { data: parentLinks } = await supabase
    .from("parent_student_links")
    .select("student_profile_id, parent_profile_id")
    .in("student_profile_id", studentIds.length > 0 ? studentIds : ["__none__"])
    .is("deleted_at", null);

  const parentProfileIds = [...new Set((parentLinks ?? []).map((link) => link.parent_profile_id))];

  const { data: parentProfiles } = await supabase
    .from("profiles")
    .select("id, full_name, contact_phone")
    .eq("role", "parent")
    .is("deleted_at", null)
    .in("id", parentProfileIds.length > 0 ? parentProfileIds : ["__none__"]);

  const classMap = new Map<string, { id: string; name: string; section: string }>();
  for (const ca of classAssignments ?? []) {
    const cls = ca.classes as unknown as { name: string; section: string } | null;
    if (cls) {
      classMap.set(ca.student_profile_id, {
        id: ca.class_id,
        name: cls.name,
        section: cls.section,
      });
    }
  }

  const parentProfileMap = new Map<string, { full_name: string; contact_phone: string | null }>();
  for (const profile of parentProfiles ?? []) {
    parentProfileMap.set(profile.id, {
      full_name: profile.full_name,
      contact_phone: profile.contact_phone,
    });
  }

  const parentMap = new Map<string, { full_name: string; contact_phone: string | null }>();
  for (const pl of parentLinks ?? []) {
    const parent = parentProfileMap.get(pl.parent_profile_id);
    if (parent) {
      parentMap.set(pl.student_profile_id, parent);
    }
  }

  return {
    students: (data ?? []).map((s) => {
      const ext = Array.isArray(s.student_extensions) ? s.student_extensions[0] : s.student_extensions;
      const health = Array.isArray(s.student_health_records) ? s.student_health_records[0] : s.student_health_records;
      const cls = classMap.get(s.id);
      const parent = parentMap.get(s.id);

      return {
        id: s.id,
        full_name: s.full_name,
        admission_number: ext?.admission_number ?? "",
        roll_number: ext?.roll_number ?? "",
        class_id: cls?.id ?? "",
        class_name: cls?.name ?? "",
        section: cls?.section ?? "",
        qr_hash: s.qr_hash ?? "",
        status: s.status ?? "ACTIVE",
        parent_name: parent?.full_name ?? "",
        parent_phone: parent?.contact_phone ?? "",
        alert_flag: health?.alert_flag ?? false,
      } satisfies StudentListItem;
    }),
    totalCount: count ?? 0,
  };
}

export async function getStudentClassOptions(): Promise<StudentClassOption[]> {
  if (await isDemoMode()) {
    const classMap = new Map<string, StudentClassOption>();

    for (const student of DEMO_STUDENTS) {
      const id = demoClassId(student.class_name, student.section);
      classMap.set(id, {
        id,
        name: student.class_name,
        section: student.section,
      });
    }

    return [...classMap.values()].sort((left, right) => {
      const labelA = `${left.name} ${left.section}`;
      const labelB = `${right.name} ${right.section}`;
      return labelA.localeCompare(labelB);
    });
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("classes")
    .select("id, name, section")
    .is("deleted_at", null)
    .order("name")
    .order("section");

  if (error) {
    throw error;
  }

  return data ?? [];
}

export async function getStudentById(studentId: string) {
  if (await isDemoMode()) return getDemoStudentById(studentId);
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
      photo_path,
      created_at,
      student_extensions!student_extensions_profile_id_fkey (
        admission_number,
        roll_number,
        gender,
        dob,
        enrollment_date,
        academic_year,
        emergency_contact,
        previous_school,
        transport_mode,
        transport_route,
        transport_pickup_point,
        enrollment_status,
        enrollment_status_reason,
        enrollment_status_date
      ),
      student_health_records!student_health_records_student_profile_id_fkey (
        blood_group,
        allergies,
        chronic_conditions,
        medications,
        learning_accommodations,
        special_instructions,
        alert_flag
      )
    `)
    .eq("id", studentId)
    .eq("role", "student")
    .single();

  if (error) throw error;

  let sensitive: { aadhaar_last4: string | null; aadhaar_verified_at: string | null; religion: string | null; social_category: string | null } | null = null;
  try {
    const { data, error: sensitiveError } = await supabase.rpc("get_student_sensitive_fields", { p_student_id: studentId });
    if (!sensitiveError) sensitive = data?.[0] ?? null;
  } catch {
    sensitive = null;
  }

  // Get class assignment
  const { data: classAssignment } = await supabase
    .from("class_students")
    .select(`
      class_id,
      academic_year,
      classes (
        name,
        section
      )
    `)
    .eq("student_profile_id", studentId)
    .is("deleted_at", null)
    .limit(1)
    .maybeSingle();

  // Resolve active parent links explicitly instead of relying on embedded relation inference.
  const { data: parentLinks } = await supabase
    .from("parent_student_links")
    .select("id, relation, is_emergency_contact, parent_profile_id")
    .eq("student_profile_id", studentId)
    .is("deleted_at", null);

  const parentProfileIds = [...new Set((parentLinks ?? []).map((link) => link.parent_profile_id))];

  const { data: parentProfiles } = await supabase
    .from("profiles")
    .select("id, full_name, first_name, last_name, contact_phone, contact_email")
    .eq("role", "parent")
    .is("deleted_at", null)
    .in("id", parentProfileIds.length > 0 ? parentProfileIds : ["__none__"]);

  // Fetch sibling links (symmetric: studentId can be student_a OR student_b)
  const { data: siblingLinksA } = await supabase
    .from("sibling_links")
    .select("student_b")
    .eq("student_a", studentId);
  const { data: siblingLinksB } = await supabase
    .from("sibling_links")
    .select("student_a")
    .eq("student_b", studentId);

  const siblingIds = [
    ...(siblingLinksA ?? []).map((r) => r.student_b),
    ...(siblingLinksB ?? []).map((r) => r.student_a),
  ];

  let siblings: { id: string; full_name: string; admission_number: string }[] = [];
  if (siblingIds.length > 0) {
    const { data: siblingProfiles } = await supabase
      .from("profiles")
      .select("id, full_name, student_extensions!student_extensions_profile_id_fkey(admission_number)")
      .in("id", siblingIds)
      .is("deleted_at", null);

    siblings = (siblingProfiles ?? []).map((p) => {
      const sExt = Array.isArray(p.student_extensions) ? p.student_extensions[0] : p.student_extensions;
      return { id: p.id, full_name: p.full_name, admission_number: (sExt as { admission_number?: string })?.admission_number ?? "" };
    });
  }

  const ext = Array.isArray(profile.student_extensions)
    ? profile.student_extensions[0]
    : profile.student_extensions;
  const health = Array.isArray(profile.student_health_records)
    ? profile.student_health_records[0]
    : profile.student_health_records;
  const cls = classAssignment?.classes as unknown as { name: string; section: string } | null;
  const parentProfileMap = new Map(
    (parentProfiles ?? []).map((parentProfile) => [parentProfile.id, parentProfile])
  );
  const parents = (parentLinks ?? [])
    .map((link) => {
      const parentProfile = parentProfileMap.get(link.parent_profile_id);
      if (!parentProfile) {
        return null;
      }

      return {
        link_id: link.id,
        id: parentProfile.id,
        full_name: parentProfile.full_name,
        first_name: parentProfile.first_name,
        last_name: parentProfile.last_name,
        contact_phone: parentProfile.contact_phone,
        contact_email: parentProfile.contact_email,
        relation: link.relation,
        is_emergency_contact: link.is_emergency_contact,
      };
    })
    .filter((parent): parent is NonNullable<typeof parent> => Boolean(parent));

  const primaryParent =
    parents.find((parent) => parent.is_emergency_contact) ??
    parents[0] ??
    null;

  return {
    id: profile.id,
    full_name: profile.full_name,
    first_name: profile.first_name,
    last_name: profile.last_name,
    qr_hash: profile.qr_hash ?? "",
    status: profile.status ?? "ACTIVE",
    contact_phone: profile.contact_phone,
    contact_email: profile.contact_email,
    photo_path: profile.photo_path ?? null,
    created_at: profile.created_at,
    admission_number: ext?.admission_number ?? "",
    roll_number: ext?.roll_number ?? "",
    gender: ext?.gender ?? "",
    dob: ext?.dob ?? null,
    enrollment_date: ext?.enrollment_date ?? null,
    academic_year: ext?.academic_year ?? "",
    aadhaar_last4: sensitive?.aadhaar_last4 ?? null,
    aadhaar_verified_at: sensitive?.aadhaar_verified_at ?? null,
    religion: sensitive?.religion ?? null,
    social_category: sensitive?.social_category ?? null,
    emergency_contact: ext?.emergency_contact ?? null,
    previous_school: ext?.previous_school ?? null,
    transport_mode: ext?.transport_mode ?? null,
    transport_route: ext?.transport_route ?? null,
    transport_pickup_point: ext?.transport_pickup_point ?? null,
    enrollment_status: ext?.enrollment_status ?? "ACTIVE",
    enrollment_status_reason: ext?.enrollment_status_reason ?? null,
    enrollment_status_date: ext?.enrollment_status_date ?? null,
    class_name: cls?.name ?? "",
    section: cls?.section ?? "",
    class_id: classAssignment?.class_id ?? null,
    class_academic_year: classAssignment?.academic_year ?? "",
    blood_group: health?.blood_group ?? null,
    allergies: health?.allergies ?? [],
    chronic_conditions: health?.chronic_conditions ?? null,
    medications: health?.medications ?? null,
    learning_accommodations: health?.learning_accommodations ?? null,
    special_instructions: health?.special_instructions ?? null,
    alert_flag: health?.alert_flag ?? false,
    parents,
    siblings,
    parent: primaryParent
      ? {
        id: primaryParent.id,
        full_name: primaryParent.full_name,
        contact_phone: primaryParent.contact_phone,
        contact_email: primaryParent.contact_email,
        relation: primaryParent.relation,
        is_emergency_contact: primaryParent.is_emergency_contact,
      }
      : null,
  };
}
