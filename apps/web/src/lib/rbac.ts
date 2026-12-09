// RBAC — Role-Based Access Control helpers
// Authority: v1.0-capability-dossier.md §6.3

import { createClient, createClientForRequest, extractBearerToken } from "@/lib/supabase/server";
import { isDemoMode, DEMO_AUTH_CONTEXT } from "@/lib/demo";
import { recordMonitoringError } from "@/lib/error-monitoring";
import * as Sentry from "@sentry/nextjs";
type UserRole =
  | "platform_admin"
  | "internal_operator"
  | "school_admin"
  | "teacher"
  | "staff"
  | "parent"
  | "student";

export interface AuthContext {
  userId: string;
  profileId: string;
  tenantId: string;
  role: UserRole;
  fullName: string;
}

// ─── Permission Matrix ───
// Maps route prefixes to allowed roles

const PERMISSION_MAP: Record<string, UserRole[]> = {
  // Full access
  "/dashboard": ["platform_admin", "school_admin", "teacher", "staff"],
  // Students — admin+teacher can view, admin can write
  "/dashboard/students": ["platform_admin", "school_admin", "teacher"],
  "/dashboard/students/new": ["platform_admin", "school_admin"],
  // Staff — admin can manage, others can view directory
  "/dashboard/staff": ["platform_admin", "school_admin", "teacher", "staff"],
  "/dashboard/staff/new": ["platform_admin", "school_admin"],
  // Attendance — admin+teacher
  "/dashboard/attendance": ["platform_admin", "school_admin", "teacher"],
  "/dashboard/attendance/mark": ["platform_admin", "school_admin", "teacher"],
  // Fees — admin only. Teachers see no fee data until the owner decides
  // (M2 question Q7, 2026-11-22); the database enforces the same rule.
  "/dashboard/fees": ["platform_admin", "school_admin"],
  "/dashboard/fees/create": ["platform_admin", "school_admin"],
  "/dashboard/fees/collect": ["platform_admin", "school_admin"],
  // Communications — admin only
  "/dashboard/communications": ["platform_admin", "school_admin"],
  "/dashboard/communications/compose": ["platform_admin", "school_admin"],
  "/dashboard/parents": ["platform_admin", "school_admin", "teacher", "staff"],
  // Reports — admin+teacher
  "/dashboard/reports": ["platform_admin", "school_admin", "teacher"],
  // Fee reports — admin only (no fee data for teachers, see Fees above)
  "/dashboard/reports/fees": ["platform_admin", "school_admin"],
  "/dashboard/reports/daily-collection": ["platform_admin", "school_admin"],
  "/dashboard/reports/installments": ["platform_admin", "school_admin"],
  "/dashboard/reports/summary": ["platform_admin", "school_admin"],
  // Communication log — admin only (G3: private messages are not for teachers)
  "/dashboard/reports/communications": ["platform_admin", "school_admin"],
  // Audit log — admin only
  "/dashboard/audit": ["platform_admin", "school_admin"],
  // Admin tools — admin only
  "/dashboard/admin": ["platform_admin", "school_admin"],
  "/dashboard/admin/system-health": ["platform_admin", "school_admin"],
  "/dashboard/admin/health-summary": ["platform_admin", "school_admin"],
  // Settings — admin only
  "/dashboard/settings": ["platform_admin", "school_admin"],
  // Billing — admin only
  "/dashboard/billing": ["platform_admin", "school_admin"],
  // Internal console — platform_admin + internal_operator (feature-flagged separately)
  "/internal": ["platform_admin", "internal_operator"],
  "/internal/analytics": ["platform_admin", "internal_operator"],
  "/internal/onboarding": ["platform_admin", "internal_operator"],
  "/internal/payments": ["platform_admin", "internal_operator"],
  "/internal/crm": ["platform_admin", "internal_operator"],
  "/internal/support": ["platform_admin", "internal_operator"],
  "/internal/flags": ["platform_admin", "internal_operator"],
};

const USER_ROLES: readonly UserRole[] = [
  "platform_admin",
  "internal_operator",
  "school_admin",
  "teacher",
  "staff",
  "parent",
  "student",
];

function isUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && (USER_ROLES as readonly string[]).includes(value);
}

type ServerSupabase = Awaited<ReturnType<typeof createClient>>;
type Claims = Record<string, unknown>;

/**
 * Verify an access token and return its claims, or null on any failure.
 * Without `token`, the session cookie of the current request is used.
 *
 * getClaims() checks the signature: asymmetric keys locally against the JWKS,
 * HS256 tokens through the auth server (getUser). Never use getSession() for
 * authorization: it only reads the cookie and does not check the signature.
 */
async function verifiedClaims(supabase: ServerSupabase, token?: string): Promise<Claims | null> {
  try {
    const { data, error } = token
      ? await supabase.auth.getClaims(token)
      : await supabase.auth.getClaims();
    if (error || !data?.claims) return null;
    return data.claims as Claims;
  } catch {
    return null;
  }
}

function appMetadataOf(claims: Claims): Record<string, unknown> {
  return claims.app_metadata && typeof claims.app_metadata === "object"
    ? (claims.app_metadata as Record<string, unknown>)
    : {};
}

/**
 * Build the auth context from VERIFIED claims and the caller's profile row,
 * read from the database on every call (S2, main plan 4B.4):
 *  - the profile must exist, be ACTIVE and not deleted, in the token's tenant
 *    (the same tenant the database policies use: requesting_tenant_id());
 *  - the role comes from the database, never from the token alone;
 *  - a token whose role claim differs from the database role (the role was
 *    changed after sign-in) is rejected, so the user must sign in again;
 *  - any database error means "not authenticated" (fail closed).
 * Service-key code runs only after this check (checkAccess / requireRole /
 * checkAccessFromRequest), so it always acts for an active user with the
 * role stored in the database.
 */
async function contextFromVerifiedClaims(
  supabase: ServerSupabase,
  claims: Claims,
  source: "cookie" | "bearer",
): Promise<AuthContext | null> {
  const userId = typeof claims.sub === "string" && claims.sub ? claims.sub : null;
  if (!userId) return null;

  const appMetadata = appMetadataOf(claims);
  const claimedTenantId =
    (typeof appMetadata.tenant_id === "string" ? appMetadata.tenant_id : null) ??
    (typeof claims.tenant_id === "string" ? claims.tenant_id : null);
  // Local development only: a fixed tenant. Ignored in production. The
  // profile must still belong to this user (user_id is unique), so the
  // override cannot widen access.
  const devTenantId =
    process.env.NODE_ENV !== "production" ? process.env.NEXT_PUBLIC_DEV_TENANT_ID : undefined;
  const tenantId = devTenantId || claimedTenantId;
  if (!tenantId) return null;

  let profile: { id: string; tenant_id: string; role: unknown; full_name: string | null } | null = null;
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, tenant_id, role, full_name")
      .eq("user_id", userId)
      .eq("tenant_id", tenantId)
      .eq("status", "ACTIVE")
      .is("deleted_at", null)
      .maybeSingle();
    if (error || !data) return null;
    profile = data;
  } catch {
    return null;
  }
  if (!profile || profile.tenant_id !== tenantId || !isUserRole(profile.role)) return null;

  const claimedRole = typeof appMetadata.role === "string" ? appMetadata.role : null;
  if (claimedRole && claimedRole !== profile.role) {
    void recordMonitoringError({
      category: "auth_failure",
      sourceService: "rbac.getAuthContext",
      message: "Token role differs from the database role; sign-in required.",
      statusCode: 401,
      tenantId,
      metadata: { source, claimedRole, role: profile.role },
    });
    return null;
  }

  const email = typeof claims.email === "string" ? claims.email : null;
  return {
    userId,
    profileId: profile.id,
    tenantId,
    role: profile.role,
    fullName: profile.full_name ?? email ?? "",
  };
}

/**
 * Get the current user's auth context from the verified session cookie and
 * the active profile in the database. Returns null if there is no verified,
 * active user.
 */
export async function getAuthContext(): Promise<AuthContext | null> {
  // Demo mode — return synthetic context without hitting Supabase
  if (await isDemoMode()) return DEMO_AUTH_CONTEXT;

  const supabase = await createClient();
  const claims = await verifiedClaims(supabase);
  if (!claims) return null;
  return contextFromVerifiedClaims(supabase, claims, "cookie");
}

/**
 * Check if a role has permission for a given path.
 * Uses longest-prefix match from PERMISSION_MAP.
 */
export function hasPermission(role: UserRole, pathname: string): boolean {
  // Platform admin can do everything
  if (role === "platform_admin") return true;

  // Find the longest matching prefix
  const matchingPrefixes = Object.keys(PERMISSION_MAP)
    .filter((prefix) => pathname.startsWith(prefix))
    .sort((a, b) => b.length - a.length);

  if (matchingPrefixes.length === 0) return false;

  const bestMatch = matchingPrefixes[0];
  return PERMISSION_MAP[bestMatch].includes(role);
}

/**
 * Server-action guard: authenticate + authorize in one call.
 * Returns AuthContext on success or { error } for the action to return.
 */
export async function checkAccess(
  ...allowedRoles: UserRole[]
): Promise<{ ctx: AuthContext } | { error: string }> {
  const ctx = await getAuthContext();
  if (!ctx) {
    void recordMonitoringError({
      category: "auth_failure",
      sourceService: "rbac.checkAccess",
      message: "Not authenticated.",
      statusCode: 401,
    });
    return { error: "Not authenticated." };
  }

  if (
    allowedRoles.length > 0 &&
    ctx.role !== "platform_admin" &&
    !allowedRoles.includes(ctx.role)
  ) {
    void recordMonitoringError({
      category: "auth_failure",
      sourceService: "rbac.checkAccess",
      message: "Permission denied.",
      statusCode: 403,
      tenantId: ctx.tenantId,
      metadata: { role: ctx.role, allowedRoles },
    });
    return { error: "You do not have permission to perform this action." };
  }

  return { ctx };
}

/**
 * Extract AuthContext from a Bearer token in the Authorization header.
 * Used by API routes called from the mobile app (which sends JWTs directly,
 * not via cookies). The token is verified (getClaims) and the profile is read
 * from the database with the caller's own token, as in getAuthContext().
 */
export async function getAuthContextFromBearer(request: Request): Promise<AuthContext | null> {
  const token = extractBearerToken(request);
  if (!token) return null;

  const supabase = await createClientForRequest(request);
  const claims = await verifiedClaims(supabase as ServerSupabase, token);
  if (!claims) return null;
  return contextFromVerifiedClaims(supabase as ServerSupabase, claims, "bearer");
}

/**
 * API-route guard that supports both cookie-based and Bearer token auth.
 * Tries cookie auth first, then falls back to Bearer token from the request.
 */
export async function checkAccessFromRequest(
  request: Request,
  ...allowedRoles: UserRole[]
): Promise<{ ctx: AuthContext } | { error: string }> {
  // Try cookie-based auth first (web app)
  let ctx = await getAuthContext();

  // Fall back to Bearer token auth (mobile app)
  if (!ctx) {
    ctx = await getAuthContextFromBearer(request);
  }

  if (!ctx) {
    return { error: "Not authenticated." };
  }

  if (
    allowedRoles.length > 0 &&
    ctx.role !== "platform_admin" &&
    !allowedRoles.includes(ctx.role)
  ) {
    return { error: "You do not have permission to perform this action." };
  }

  return { ctx };
}

/** Block write operations in demo mode. Returns error string or null. */
export async function demoWriteGuard(): Promise<string | null> {
  if (await isDemoMode()) return "This action is disabled in demo mode. Sign in with a real account to make changes.";
  return null;
}

/**
 * Sanitize a Supabase/Postgres error for the client.
 * Logs the real error server-side; returns a generic message.
 */
export function safeError(
  context: string,
  err: { message?: string; code?: string }
): string {
  console.error(`[QR-Ashram] ${context}:`, err.message, err.code);
  Sentry.captureException(err instanceof Error ? err : new Error(err.message ?? context), {
    tags: { context },
    extra: { code: err.code },
  });
  return `${context}. Please try again or contact support.`;
}

/**
 * Require a specific role for a server action.
 * Throws an error string if unauthorized.
 */
export async function requireRole(
  ...allowedRoles: UserRole[]
): Promise<AuthContext> {
  const ctx = await getAuthContext();

  if (!ctx) {
    void recordMonitoringError({
      category: "auth_failure",
      sourceService: "rbac.requireRole",
      message: "Authentication required.",
      statusCode: 401,
    });
    throw new Error("Authentication required.");
  }

  if (!allowedRoles.includes(ctx.role) && ctx.role !== "platform_admin") {
    void recordMonitoringError({
      category: "auth_failure",
      sourceService: "rbac.requireRole",
      message: "Insufficient permissions.",
      statusCode: 403,
      tenantId: ctx.tenantId,
      metadata: { role: ctx.role, allowedRoles },
    });
    throw new Error(
      `Insufficient permissions. Required: ${allowedRoles.join(", ")}`
    );
  }

  return ctx;
}

/**
 * Require the user to belong to a specific tenant.
 * Used in server actions to enforce tenant isolation.
 */
export function requireTenant(
  ctx: AuthContext,
  expectedTenantId: string
): void {
  if (ctx.role === "platform_admin") return;
  if (ctx.tenantId !== expectedTenantId) {
    throw new Error("Tenant access denied.");
  }
}
