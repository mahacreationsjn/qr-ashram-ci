/**
 * Signup rate-limiter.
 *
 * Two policies enforced per valid signup attempt (called after Zod parse, before DB writes):
 *   IP    — 10 requests per 10 minutes (600 s)  ← prevents scripted / bot abuse
 *   Email — 5 requests per hour        (3600 s) ← prevents account-farming per address
 *
 * Backend resolution order:
 *   1. Redis  — if REDIS_URL env var is present (recommended for multi-instance deployments)
 *   2. Memory — module-level Map              (single-instance / dev; resets on process restart)
 *
 * Fail-open: if Redis is unreachable the in-memory store is used transparently so that a
 * broken Redis cannot take down the signup flow.
 */

// ─── Policy constants ─────────────────────────────────────────────────────────

/** Maximum signup attempts allowed per IP within the IP window. */
export const SIGNUP_IP_MAX = 10;
/** Rolling window for IP rate limit, in seconds (10 minutes). */
export const SIGNUP_IP_WINDOW_SECONDS = 600;

/** Maximum signup attempts allowed per email address within the email window. */
export const SIGNUP_EMAIL_MAX = 5;
/** Rolling window for email rate limit, in seconds (1 hour). */
export const SIGNUP_EMAIL_WINDOW_SECONDS = 3600;

// ─── Result type ─────────────────────────────────────────────────────────────

export type SignupRateLimitResult =
  | { allowed: true }
  | { allowed: false; reason: "ip" | "email"; retryAfterSeconds: number };

// ─── In-memory store ─────────────────────────────────────────────────────────

type Window = { count: number; windowStart: number };

/** Module-level store shared across requests within a single Node.js process. */
const _store = new Map<string, Window>();

/**
 * Clear the in-memory store and Redis client singleton.
 * Exposed for test isolation only — do not call in production code.
 * @internal
 */
export function _resetStoreForTesting(): void {
  _store.clear();
  _redisClient = null;
}

function inMemoryCheck(
  key: string,
  maxRequests: number,
  windowMs: number,
): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
  const now = Date.now();
  const entry = _store.get(key);

  if (!entry || now - entry.windowStart >= windowMs) {
    _store.set(key, { count: 1, windowStart: now });
    return { allowed: true, remaining: maxRequests - 1, retryAfterSeconds: 0 };
  }

  if (entry.count >= maxRequests) {
    const retryAfterMs = windowMs - (now - entry.windowStart);
    return { allowed: false, remaining: 0, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
  }

  entry.count += 1;
  return { allowed: true, remaining: maxRequests - entry.count, retryAfterSeconds: 0 };
}

// ─── Redis store ─────────────────────────────────────────────────────────────

type RedisLike = {
  status: string;
  eval(script: string, numkeys: number, ...args: string[]): Promise<unknown>;
  ttl(key: string): Promise<number>;
};

/** Module-level Redis client — lazily initialised and reused across requests. */
let _redisClient: RedisLike | null = null;

/**
 * Lazily initialise (or reuse) a module-level ioredis client.
 * Returns null if ioredis is not installed (graceful optional dependency).
 */
async function getRedisClient(redisUrl: string): Promise<RedisLike | null> {
  if (
    _redisClient &&
    (_redisClient.status === "ready" || _redisClient.status === "connect")
  ) {
    return _redisClient;
  }

  // ioredis is an optional peer — dynamic import lets the rest of the app work
  // even if it is not installed.
  let Redis: new (url: string, opts?: Record<string, unknown>) => RedisLike;
  try {
    ({ default: Redis } = await import("ioredis"));
  } catch {
    return null;
  }

  const client = new Redis(redisUrl, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    lazyConnect: false,
  });

  _redisClient = client;
  return _redisClient;
}

/**
 * Atomically increment a counter and set its TTL only on first creation.
 * Uses a Lua script so INCR + EXPIRE are a single atomic operation.
 */
const INCR_ATOMIC_SCRIPT =
  "local c = redis.call('INCR', KEYS[1])\n" +
  "if c == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end\n" +
  "return c";

async function redisCheck(
  key: string,
  maxRequests: number,
  windowSeconds: number,
  redisUrl: string,
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const client = await getRedisClient(redisUrl);
  if (!client) {
    // ioredis not installed — degrade gracefully to in-memory
    return inMemoryCheck(key, maxRequests, windowSeconds * 1000);
  }

  try {
    const count = (await client.eval(
      INCR_ATOMIC_SCRIPT,
      1,
      key,
      String(windowSeconds),
    )) as number;

    if (count > maxRequests) {
      const ttl = await client.ttl(key);
      return { allowed: false, remaining: 0, retryAfterSeconds: Math.max(ttl, 1) };
    }

    return { allowed: true, remaining: maxRequests - count, retryAfterSeconds: 0 };
  } catch {
    // Redis unreachable — fail-open with in-memory fallback
    return inMemoryCheck(key, maxRequests, windowSeconds * 1000);
  }
}

// ─── Core check dispatcher ───────────────────────────────────────────────────

async function check(
  key: string,
  maxRequests: number,
  windowSeconds: number,
): Promise<{ allowed: boolean; remaining: number; retryAfterSeconds: number }> {
  const redisUrl = process.env.REDIS_URL;
  if (redisUrl) return redisCheck(key, maxRequests, windowSeconds, redisUrl);
  return inMemoryCheck(key, maxRequests, windowSeconds * 1000);
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Enforce both IP and email rate limits for a signup attempt.
 *
 * - Call AFTER Zod validation (so malformed payloads don't consume quota).
 * - Call BEFORE any database writes.
 *
 * IP is checked first; if it passes, email is checked.
 */
export async function enforceSignupRateLimits(params: {
  ip: string;
  email: string;
}): Promise<SignupRateLimitResult> {
  const ipKey = `signup:ip:${params.ip.trim().toLowerCase().slice(0, 180)}`;
  const emailKey = `signup:email:${params.email.trim().toLowerCase().slice(0, 180)}`;

  const ipResult = await check(ipKey, SIGNUP_IP_MAX, SIGNUP_IP_WINDOW_SECONDS);
  if (!ipResult.allowed) {
    return { allowed: false, reason: "ip", retryAfterSeconds: ipResult.retryAfterSeconds };
  }

  const emailResult = await check(emailKey, SIGNUP_EMAIL_MAX, SIGNUP_EMAIL_WINDOW_SECONDS);
  if (!emailResult.allowed) {
    return { allowed: false, reason: "email", retryAfterSeconds: emailResult.retryAfterSeconds };
  }

  return { allowed: true };
}
