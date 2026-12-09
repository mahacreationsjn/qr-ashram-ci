// Feature Flags — simple per-tenant feature toggle system
// Reads live so a toggle takes effect on the next check.

import { createClient } from "@/lib/supabase/server";
import { isDemoMode } from "@/lib/demo";

export type FlagKey =
  | "attendance_edit_after_lock"
  | "bulk_student_import"
  | "advanced_reports"
  | "fee_partial_refunds"
  | "audit_dashboard"
  | "internal_backend_enabled";

/**
 * Check if a feature flag is enabled for the current tenant.
 * Returns false if the flag doesn't exist or on error.
 */
export async function isFeatureEnabled(
  tenantId: string,
  flagKey: FlagKey
): Promise<boolean> {
  if (await isDemoMode()) return false;
  const supabase = await createClient();
  const { data } = await supabase
    .from("feature_flags")
    .select("enabled")
    .eq("tenant_id", tenantId)
    .eq("flag_key", flagKey)
    .single();

  return data?.enabled ?? false;
}

/**
 * Get all feature flags for a tenant.
 */
export async function getFeatureFlags(
  tenantId: string
): Promise<Record<string, boolean>> {
  if (await isDemoMode()) return {};
  const supabase = await createClient();
  const { data } = await supabase
    .from("feature_flags")
    .select("flag_key, enabled")
    .eq("tenant_id", tenantId);

  const flags: Record<string, boolean> = {};
  for (const row of data ?? []) {
    flags[row.flag_key] = row.enabled;
  }
  return flags;
}
