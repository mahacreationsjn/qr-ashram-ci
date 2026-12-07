"use server";

import { checkAccess, safeError } from "@/lib/rbac";
import { recordAudit } from "@/lib/audit";
import { createAdminClient } from "@/lib/supabase/admin";

export interface PlatformAnalytics {
  totalSchools: number;
  activeSubscriptions: number;
  trialSchools: number;
  totalStudents: number;
  totalStaff: number;
  feesCollectedAllTime: number;
  recentSignups: Array<{ id: string; name: string; created_at: string; subscription_status: string }>;
}

export async function getPlatformAnalytics(): Promise<
  { data: PlatformAnalytics } | { error: string }
> {
  const access = await checkAccess("platform_admin", "internal_operator");
  if ("error" in access) return { error: access.error };
  const { ctx } = access;

  const supabase = createAdminClient();

  const [schools, students, staff, feeTotals] = await Promise.all([
    supabase.from("schools").select("id, name, created_at, subscription_status"),
    supabase.from("profiles").select("id", { count: "exact", head: true }).eq("role", "student"),
    supabase.from("profiles").select("id", { count: "exact", head: true }).neq("role", "student").neq("role", "parent"),
    supabase.from("fee_transactions").select("amount"),
  ]);

  if (schools.error) return { error: safeError("platform-analytics:schools", schools.error) };
  if (students.error) return { error: safeError("platform-analytics:students", students.error) };
  if (staff.error) return { error: safeError("platform-analytics:staff", staff.error) };
  if (feeTotals.error) return { error: safeError("platform-analytics:fee-totals", feeTotals.error) };

  const schoolRows = schools.data ?? [];
  const totalSchools = schoolRows.length;
  const activeSubscriptions = schoolRows.filter(
    (s) => s.subscription_status === "active" || s.subscription_status === "trial"
  ).length;
  const trialSchools = schoolRows.filter((s) => s.subscription_status === "trial").length;

  const recentSignups = [...schoolRows]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 5);

  const feesCollectedAllTime = (feeTotals.data ?? []).reduce(
    (sum, t) => sum + (t.amount ?? 0),
    0
  );

  await recordAudit(ctx, {
    action: "viewPlatformAnalytics",
    entityType: "platform",
    metadata: { totalSchools },
  });

  return {
    data: {
      totalSchools,
      activeSubscriptions,
      trialSchools,
      totalStudents: students.count ?? 0,
      totalStaff: staff.count ?? 0,
      feesCollectedAllTime,
      recentSignups,
    },
  };
}
