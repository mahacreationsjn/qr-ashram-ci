import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

function readLocalEnvValue(name: string) {
  if (process.env.NODE_ENV === "production") {
    return undefined;
  }

  const envPath = join(process.cwd(), ".env.local");
  if (!existsSync(envPath)) {
    return undefined;
  }

  const content = readFileSync(envPath, "utf8");
  const match = content.match(new RegExp(`^${name}=(.*)$`, "m"));

  if (!match) {
    return undefined;
  }

  const rawValue = match[1]?.trim();
  return rawValue?.replace(/^"|"$/g, "");
}

function sanitizeEnvValue(value: string | undefined, name: string) {
  const resolvedValue = value ?? readLocalEnvValue(name);

  if (!resolvedValue) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return resolvedValue.replace(/\\[nr]/g, "").trim();
}

function sanitizeOptionalEnvValue(value: string | undefined) {
  return value ? value.replace(/\\[nr]/g, "").trim() : null;
}

export function getSupabaseUrl() {
  return sanitizeEnvValue(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    "NEXT_PUBLIC_SUPABASE_URL"
  ).replace(/\/+$/, "");
}

export function getSupabaseAnonKey() {
  return sanitizeEnvValue(
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    "NEXT_PUBLIC_SUPABASE_ANON_KEY"
  );
}

export function getSupabaseServiceRoleKey() {
  return sanitizeEnvValue(
    process.env.SUPABASE_SERVICE_ROLE_KEY,
    "SUPABASE_SERVICE_ROLE_KEY"
  );
}

export function getSupabaseStorageUrl() {
  const storageUrl = process.env.SUPABASE_STORAGE_URL ?? readLocalEnvValue("SUPABASE_STORAGE_URL");
  return sanitizeOptionalEnvValue(storageUrl)?.replace(/\/+$/, "") ?? null;
}
