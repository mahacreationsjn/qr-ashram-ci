import { createClient } from "@supabase/supabase-js";
import { isDemoMode } from "@/lib/demo";
import {
  getSupabaseAnonKey,
  getSupabaseServiceRoleKey,
  getSupabaseUrl,
} from "./env";

/**
 * fetch for every service-key request: refused for a demo-mode request, so
 * the synthetic demo user never reaches service-key reads or writes.
 */
export async function serviceKeyFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (await isDemoMode()) {
    throw new Error("The service key is not available in demo mode.");
  }
  return fetch(input, init);
}

export function createAdminClient() {
  return createClient(getSupabaseUrl(), getSupabaseServiceRoleKey(), {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      fetch: serviceKeyFetch,
      headers: {
        apikey: getSupabaseAnonKey(),
        Authorization: `Bearer ${getSupabaseServiceRoleKey()}`,
      },
    },
  });
}
