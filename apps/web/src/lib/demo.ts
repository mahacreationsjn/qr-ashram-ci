// Demo Mode — cookie-based detection and synthetic auth context
import { cookies } from "next/headers";
import type { AuthContext } from "@/lib/rbac";

export const DEMO_COOKIE = "qr_demo_mode";

/**
 * Standalone public demo deployment mode (no live backend connected).
 * Enable only on dedicated demo deployments (e.g., BookMyHost 4-school pilot demo)
 * by setting PUBLIC_DEMO_STANDALONE=true.
 */
export function isPublicDemoStandalone(): boolean {
  return process.env.PUBLIC_DEMO_STANDALONE === "true";
}

/**
 * Demo mode is a server setting, not something a browser can switch on:
 * DEMO_MODE_ENABLED must be "true", and it is always off in production
 * (laptop review of PR #21, 2026-11-24). Without it the demo cookie is ignored.
 * Standalone public demo deployments (PUBLIC_DEMO_STANDALONE=true) explicitly
 * opt in with zero backend connectivity.
 */
export function isDemoModeAllowed(): boolean {
  if (isPublicDemoStandalone()) return true;
  return process.env.DEMO_MODE_ENABLED === "true" && process.env.NODE_ENV !== "production";
}

/** Check if the current request is in demo mode (server component / action) */
export async function isDemoMode(): Promise<boolean> {
  if (isPublicDemoStandalone()) return true;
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
