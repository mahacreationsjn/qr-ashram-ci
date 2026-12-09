import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STUDENTS } from "@/lib/data/demo-seed";

export interface ParentListItem {
  id: string;
  full_name: string;
  contact_phone: string;
  contact_email: string;
  status: string;
  student_names: string[];
}

export interface GetParentsParams {
  query?: string;
  page?: number;
  limit?: number;
}

export interface GetParentsResult {
  parents: ParentListItem[];
  totalCount: number;
}

function escapeLike(value: string) {
  return value.replace(/[%_]/g, (m) => `\\${m}`);
}

// Build demo parent list from student seed data (deduplicated by name)
function buildDemoParents(): ParentListItem[] {
  const map = new Map<string, ParentListItem>();
  for (const s of DEMO_STUDENTS) {
    const key = s.parent_name;
    if (map.has(key)) {
      map.get(key)!.student_names.push(s.full_name);
    } else {
      map.set(key, {
        id: `demo-parent-${map.size + 1}`,
        full_name: s.parent_name,
        contact_phone: s.parent_phone,
        contact_email: "",
        status: "ACTIVE",
        student_names: [s.full_name],
      });
    }
  }
  return Array.from(map.values());
}

export async function getParents({
  query,
  page = 1,
  limit = 20,
}: GetParentsParams = {}): Promise<GetParentsResult> {
  const normalizedQuery = (query ?? "").trim();
  const currentPage = Math.max(page, 1);
  const pageSize = Math.max(limit, 1);

  if (await isDemoMode()) {
    const all = buildDemoParents();
    const filtered = normalizedQuery
      ? all.filter((p) =>
        p.full_name.toLowerCase().includes(normalizedQuery.toLowerCase()) ||
        p.contact_phone.includes(normalizedQuery)
      )
      : all;
    const start = (currentPage - 1) * pageSize;
    return {
      parents: filtered.slice(start, start + pageSize),
      totalCount: filtered.length,
    };
  }

  const supabase = await createClient();

  const start = (currentPage - 1) * pageSize;
  const end = start + pageSize - 1;

  let queryBuilder = supabase
    .from("profiles")
    .select("id, full_name, contact_phone, contact_email, status", { count: "exact" })
    .eq("role", "parent")
    .is("deleted_at", null);

  if (normalizedQuery) {
    const likeQ = `%${escapeLike(normalizedQuery)}%`;
    queryBuilder = queryBuilder.or(
      `full_name.ilike.${likeQ},contact_phone.ilike.${likeQ}`
    );
  }

  const { data, error, count } = await queryBuilder
    .order("full_name", { ascending: true })
    .range(start, end);

  if (error) throw error;

  const parentIds = (data ?? []).map((p) => p.id);

  // Resolve linked students explicitly instead of relying on embedded joins.
  const { data: links } = await supabase
    .from("parent_student_links")
    .select("parent_profile_id, student_profile_id")
    .in("parent_profile_id", parentIds.length > 0 ? parentIds : ["__none__"])
    .is("deleted_at", null);

  const studentIds = [...new Set((links ?? []).map((link) => link.student_profile_id))];

  const { data: students } = await supabase
    .from("profiles")
    .select("id, full_name")
    .eq("role", "student")
    .is("deleted_at", null)
    .in("id", studentIds.length > 0 ? studentIds : ["__none__"]);

  const studentProfileMap = new Map<string, string>();
  for (const student of students ?? []) {
    studentProfileMap.set(student.id, student.full_name);
  }

  const studentMap = new Map<string, string[]>();
  for (const link of links ?? []) {
    const studentName = studentProfileMap.get(link.student_profile_id);
    if (!studentName) continue;
    const existing = studentMap.get(link.parent_profile_id) ?? [];
    existing.push(studentName);
    studentMap.set(link.parent_profile_id, existing);
  }

  const parents = (data ?? []).map((p) => ({
    id: p.id,
    full_name: p.full_name,
    contact_phone: p.contact_phone ?? "",
    contact_email: p.contact_email ?? "",
    status: p.status ?? "ACTIVE",
    student_names: studentMap.get(p.id) ?? [],
  }));

  return { parents, totalCount: count ?? 0 };
}
