// Idempotency — prevent duplicate form submissions on network retry
// Uses idempotency_keys table to detect and skip duplicate operations.

import { createClient } from "@/lib/supabase/server";

/**
 * Check if this request has already been processed.
 * Returns the cached result if a duplicate, or null if this is a new request.
 */
export async function checkIdempotency(
  tenantId: string,
  key: string | null,
  action: string
): Promise<{ duplicate: true; result: Record<string, unknown> } | { duplicate: false }> {
  if (!key) return { duplicate: false };

  const supabase = await createClient();
  const { data } = await supabase
    .from("idempotency_keys")
    .select("result")
    .eq("tenant_id", tenantId)
    .eq("key", key)
    .single();

  if (data) {
    if (!data.result) {
      return {
        duplicate: true,
        result: {
          error: "This request is already being processed. Wait for it to complete before retrying.",
        },
      };
    }
    return { duplicate: true, result: (data.result as Record<string, unknown>) ?? {} };
  }

  // Reserve the key (race-safe via UNIQUE constraint)
  const { error } = await supabase
    .from("idempotency_keys")
    .insert({ tenant_id: tenantId, key, action });

  if (error?.code === "23505") {
    // Constraint violation — another concurrent request won the race
    const { data: existing } = await supabase
      .from("idempotency_keys")
      .select("result")
      .eq("tenant_id", tenantId)
      .eq("key", key)
      .single();

    if (existing && !existing.result) {
      return {
        duplicate: true,
        result: {
          error: "This request is already being processed. Wait for it to complete before retrying.",
        },
      };
    }

    if (existing?.result) {
      return { duplicate: true, result: existing.result as Record<string, unknown> };
    }
  }

  return { duplicate: false };
}

/**
 * Store the result for a completed idempotent operation.
 */
export async function saveIdempotencyResult(
  tenantId: string,
  key: string | null,
  result: Record<string, unknown>
): Promise<void> {
  if (!key) return;

  const supabase = await createClient();
  await supabase
    .from("idempotency_keys")
    .update({ result })
    .eq("tenant_id", tenantId)
    .eq("key", key);
}
