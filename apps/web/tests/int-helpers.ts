// Integration test helper — connects to a real Supabase test database
// Requires: SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY env vars
//
// Usage:
//   import { getTestClient, TEST_TENANT_ID, cleanup } from "../int-helpers";
//   const supabase = getTestClient();
//
// These tests run against the REAL database schema with RLS bypassed
// via the service role key. Run `supabase db push` against the test
// instance before running integration tests.

import { createClient, SupabaseClient } from "@supabase/supabase-js";

export const TEST_TENANT_ID = "a0000000-0000-0000-0000-000000000001"; // from seed

let client: SupabaseClient | null = null;

export function getTestClient(): SupabaseClient {
  if (client) return client;

  const url = process.env.SUPABASE_TEST_URL;
  const key = process.env.SUPABASE_TEST_SERVICE_KEY;

  if (!url || !key) {
    throw new Error(
      "Integration tests require SUPABASE_TEST_URL and SUPABASE_TEST_SERVICE_KEY.\n" +
        "Set them in .env.test or pass via environment."
    );
  }

  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return client;
}

/**
 * Clean up test data created during a test run.
 * Deletes in reverse dependency order to avoid FK violations.
 */
export async function cleanup(supabase: SupabaseClient, profileIds: string[]) {
  if (profileIds.length === 0) return;

  // Delete in dependency order
  for (const id of profileIds) {
    await supabase.from("communication_recipients").delete().eq("recipient_id", id);
    await supabase.from("parent_student_links").delete().or(`parent_profile_id.eq.${id},student_profile_id.eq.${id}`);
    await supabase.from("class_students").delete().eq("student_profile_id", id);
    await supabase.from("class_teachers").delete().eq("teacher_profile_id", id);
    await supabase.from("student_health_records").delete().eq("student_profile_id", id);
    await supabase.from("student_extensions").delete().eq("profile_id", id);
    await supabase.from("staff_extensions").delete().eq("profile_id", id);
    await supabase.from("attendance_records").delete().eq("student_id", id);
    await supabase.from("profiles").delete().eq("id", id);
  }
}

/**
 * Check if integration test environment is available.
 * Use this to skip tests gracefully when no test DB is configured.
 */
export function isIntegrationAvailable(): boolean {
  return !!(process.env.SUPABASE_TEST_URL && process.env.SUPABASE_TEST_SERVICE_KEY);
}
