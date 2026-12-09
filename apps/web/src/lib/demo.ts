// Demo Mode — cookie-based detection and synthetic auth context
import { cookies } from "next/headers";
import type { AuthContext } from "@/lib/rbac";

export const DEMO_COOKIE = "qr_demo_mode";

/**
 * Demo mode is a server setting, not something a browser can switch on:
 * DEMO_MODE_ENABLED must be "true", and it is always off in production
 * (laptop review of PR #21, 2026-11-24). Without it the demo cookie is ignored.
 */
export function isDemoModeAllowed(): boolean {
  return process.env.DEMO_MODE_ENABLED === "true" && process.env.NODE_ENV !== "production";
}

/** Check if the current request is in demo mode (server component / action) */
export async function isDemoMode(): Promise<boolean> {
  if (!isDemoModeAllowed()) return false;
  try {
    const cookieStore = await cookies();
    return cookieStore.get(DEMO_COOKIE)?.value === "true";
  } catch {
    // Some unit-test and background execution contexts have no request store.
    return false;
  }
}

/** Synthetic AuthContext for demo users — school_admin with full read access */
export const DEMO_AUTH_CONTEXT: AuthContext = {
  userId: "demo-user-id",
  profileId: "demo-profile-id",
  tenantId: "demo_school",
  role: "school_admin",
  fullName: "Demo User",
};
