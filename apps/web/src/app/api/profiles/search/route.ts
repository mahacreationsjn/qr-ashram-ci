import { NextRequest, NextResponse } from "next/server";
import { checkAccess } from "@/lib/rbac";
import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";
import { DEMO_STAFF, DEMO_STUDENTS } from "@/lib/data/demo-seed";

export interface ProfileSearchResult {
  id: string;
  full_name: string;
  role: string;
}

const DEMO_PROFILES: ProfileSearchResult[] = [
  ...DEMO_STAFF.map((s) => ({ id: s.id, full_name: s.full_name, role: s.role })),
  ...DEMO_STUDENTS.map((s) => ({ id: s.id, full_name: s.full_name, role: "student" as const })),
];

function escapeLike(value: string) {
  return value.replace(/[%_]/g, (m) => `\\${m}`);
}

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get("q") ?? "").trim();
  const role = (request.nextUrl.searchParams.get("role") ?? "").trim();
  const parsedLimit = Number.parseInt(request.nextUrl.searchParams.get("limit") ?? "10", 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(Math.max(parsedLimit, 1), 20) : 10;

  if (q.length < 2) {
    return NextResponse.json([] as ProfileSearchResult[]);
  }

  // Demo mode — filter in-memory seed data
  if (await isDemoMode()) {
    const lower = q.toLowerCase();
    const results = DEMO_PROFILES.filter((p) =>
      p.full_name.toLowerCase().includes(lower)
    )
      .filter((p) => (role ? p.role === role : true))
      .slice(0, limit);
    return NextResponse.json(results);
  }

  const access = await checkAccess("school_admin", "teacher", "staff");
  if ("error" in access) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = await createClient();
  const tenantId = access.ctx.tenantId;

  const likeQ = `%${escapeLike(q)}%`;

  let query = supabase
    .from("profiles")
    .select("id, full_name, role")
    .eq("tenant_id", tenantId)
    .is("deleted_at", null)
    .ilike("full_name", likeQ)
    .order("full_name", { ascending: true })
    .limit(limit);

  if (role) {
    query = query.eq("role", role);
  }

  const { data, error } = await query;

  if (error) {
    return NextResponse.json({ error: "Search failed" }, { status: 500 });
  }

  const results: ProfileSearchResult[] = (data ?? []).map((p) => ({
    id: p.id,
    full_name: p.full_name,
    role: p.role,
  }));

  return NextResponse.json(results);
}
