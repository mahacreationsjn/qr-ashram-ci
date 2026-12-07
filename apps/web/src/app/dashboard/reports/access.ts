import { notFound, redirect } from "next/navigation";
import { getAdvancedReportsAccess } from "@/lib/data/advanced-reports";
import { checkAccess, getAuthContext } from "@/lib/rbac";

export async function requireAdvancedReportsAccess(): Promise<{ tenantId: string }> {
  const access = await getAdvancedReportsAccess();
  if (!access.ok) {
    if (access.reason === "unauthenticated") {
      redirect("/login");
    }
    notFound();
  }

  return { tenantId: access.tenantId };
}

/**
 * G3: school-wide fee and communication reports are for school admins only.
 * A server check on the page itself (the dashboard layout check is display-only).
 */
export async function requireSchoolAdminReport(): Promise<void> {
  const access = await checkAccess("school_admin");
  if ("error" in access) {
    if (access.error === "Not authenticated.") redirect("/login");
    notFound();
  }
}

/** G3: only school admins may download whole-school exports. */
export async function canExportReports(): Promise<boolean> {
  const ctx = await getAuthContext();
  return ctx?.role === "school_admin" || ctx?.role === "platform_admin";
}
