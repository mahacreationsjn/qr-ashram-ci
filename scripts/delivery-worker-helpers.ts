import { createHash } from "node:crypto";

export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
export type JsonObject = { [key: string]: JsonValue };

export function buildCollapseKey(input: {
  notificationRecipientId: string;
  eventType: string;
  channel: string;
}): string {
  return createHash("sha256")
    .update(`${input.notificationRecipientId}:${input.eventType}:${input.channel}`)
    .digest("hex")
    .slice(0, 64);
}

export function readPayloadString(payload: JsonObject, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

export function computeBackoffSeconds(
  attemptCount: number,
  maxBackoffSeconds = 3600,
): number {
  const base = 30;
  return Math.min(base * 2 ** Math.max(attemptCount - 1, 0), maxBackoffSeconds);
}

export function isPermanentTokenError(errorCode: string): boolean {
  return [
    "messaging/invalid-registration-token",
    "messaging/registration-token-not-registered",
    "messaging/invalid-argument",
  ].includes(errorCode);
}

export function readPositiveInteger(
  name: string,
  fallback: number,
  env: Record<string, string | undefined> = process.env,
): number {
  const raw = env[name]?.trim();
  if (!raw) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer.`);
  }

  return parsed;
}
