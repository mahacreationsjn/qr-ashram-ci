// Feature Flags — simple per-tenant feature toggle system
// Reads from the feature_flags table. Cached per request.

import { createClient } from "@/lib/supabase/server";

export type FlagKey =
  | "attendance_edit_after_lock"
  | "bulk_student_import"
  | "advanced_reports"
  | "fee_partial_refunds"
  | "audit_dashboard"
  | "internal_backend_enabled";

const flagCache = new Map<string, boolean>();

/**
 * Check if a feature flag is enabled for the current tenant.
 * Returns false if the flag doesn't exist or on error.
 */
export async function isFeatureEnabled(
  tenantId: string,
  flagKey: FlagKey
): Promise<boolean> {
  const cacheKey = `${tenantId}:${flagKey}`;
  if (flagCache.has(cacheKey)) return flagCache.get(cacheKey)!;

  const supabase = await createClient();
  const { data } = await supabase
    .from("feature_flags")
    .select("enabled")
    .eq("tenant_id", tenantId)
    .eq("flag_key", flagKey)
    .single();

  const enabled = data?.enabled ?? false;
  flagCache.set(cacheKey, enabled);
  return enabled;
}

/**
 * Get all feature flags for a tenant.
 */
export async function getFeatureFlags(
  tenantId: string
): Promise<Record<string, boolean>> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("feature_flags")
    .select("flag_key, enabled")
    .eq("tenant_id", tenantId);

  const flags: Record<string, boolean> = {};
  for (const row of data ?? []) {
    flags[row.flag_key] = row.enabled;
    flagCache.set(`${tenantId}:${row.flag_key}`, row.enabled);
  }
  return flags;
}

/** Clear the in-memory cache (useful after flag updates). */
export function clearFlagCache() {
  flagCache.clear();
}
