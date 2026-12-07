/**
 * Unit tests for src/lib/signup-rate-limit.ts
 *
 * Covers:
 *   - In-memory window counting (IP + email policies)
 *   - Window reset after expiry (fake timers)
 *   - Abuse simulation: burst > limit
 *   - Independent counters per identity
 *   - Redis path (mocked ioredis)
 *   - Redis fail-open (error falls back to in-memory)
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ─── Hoisted Redis mock ───────────────────────────────────────────────────────
// Must be declared before any imports so vi.mock hoisting can reference them.

const { mockRedisEval, mockRedisTtl } = vi.hoisted(() => {
  const mockRedisEval = vi.fn();
  const mockRedisTtl = vi.fn().mockResolvedValue(595);
  return { mockRedisEval, mockRedisTtl };
});

vi.mock("ioredis", () => ({
  default: class MockRedis {
    status = "ready";
    // Delegate to the hoisted vi.fn() mocks so tests can configure return values.
    async eval(...args: unknown[]) {
      return mockRedisEval(...args);
    }
    async ttl(key: string) {
      return mockRedisTtl(key);
    }
    constructor(_url: string, _opts?: Record<string, unknown>) { }
  },
}));

// ─── Imports ─────────────────────────────────────────────────────────────────

import {
  enforceSignupRateLimits,
  _resetStoreForTesting,
  SIGNUP_IP_MAX,
  SIGNUP_IP_WINDOW_SECONDS,
  SIGNUP_EMAIL_MAX,
  SIGNUP_EMAIL_WINDOW_SECONDS,
} from "@/lib/signup-rate-limit";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const DEFAULT_IP = "203.0.113.1";
const DEFAULT_EMAIL = "attacker@example.com";

async function attempt(
  ip = DEFAULT_IP,
  email = DEFAULT_EMAIL,
) {
  return enforceSignupRateLimits({ ip, email });
}

// ─── In-memory tests ─────────────────────────────────────────────────────────

describe("enforceSignupRateLimits — in-memory store", () => {
  beforeEach(() => {
    _resetStoreForTesting();
    vi.unstubAllEnvs();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  // ── Basic allow / block ───────────────────────────────────────────────────

  it("allows the first attempt", async () => {
    const result = await attempt();
    expect(result.allowed).toBe(true);
  });

  it(`IP: allows exactly ${SIGNUP_IP_MAX} attempts and blocks the ${SIGNUP_IP_MAX + 1}th`, async () => {
    for (let i = 0; i < SIGNUP_IP_MAX; i++) {
      const r = await attempt(DEFAULT_IP, `user${i}@example.com`);
      expect(r.allowed, `attempt ${i + 1} should be allowed`).toBe(true);
    }
    // 11th attempt — different email so only IP is the binding factor
    const r = await attempt(DEFAULT_IP, "new-user@example.com");
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      expect(r.reason).toBe("ip");
      expect(r.retryAfterSeconds).toBeGreaterThan(0);
      expect(r.retryAfterSeconds).toBeLessThanOrEqual(SIGNUP_IP_WINDOW_SECONDS);
    }
  });

  it(`Email: allows exactly ${SIGNUP_EMAIL_MAX} attempts and blocks the ${SIGNUP_EMAIL_MAX + 1}th`, async () => {
    for (let i = 0; i < SIGNUP_EMAIL_MAX; i++) {
      const r = await attempt(`10.0.${i}.1`, DEFAULT_EMAIL);
      expect(r.allowed, `attempt ${i + 1} should be allowed`).toBe(true);
    }
    // 6th attempt from a fresh IP (so IP limit is not the cause)
    const r = await attempt("10.0.99.1", DEFAULT_EMAIL);
    expect(r.allowed).toBe(false);
    if (!r.allowed) {
      expect(r.reason).toBe("email");
      expect(r.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it("IP and email counters are independent", async () => {
    // Exhaust email limit for DEFAULT_EMAIL
    for (let i = 0; i < SIGNUP_EMAIL_MAX; i++) {
      await attempt(`192.168.${i}.1`, DEFAULT_EMAIL);
    }

    // A different email from the same IP group should still be allowed
    const r = await attempt(DEFAULT_IP, "different@example.com");
    expect(r.allowed).toBe(true);
  });

  it("different IPs do not share counters", async () => {
    // Exhaust IP limit for DEFAULT_IP
    for (let i = 0; i < SIGNUP_IP_MAX; i++) {
      await attempt(DEFAULT_IP, `u${i}@a.com`);
    }
    // Different IP should be fine
    const r = await attempt("198.51.100.5", "fresh@example.com");
    expect(r.allowed).toBe(true);
  });

  it("retryAfterSeconds is positive when blocked", async () => {
    for (let i = 0; i < SIGNUP_EMAIL_MAX; i++) {
      await attempt(`1.2.3.${i}`, DEFAULT_EMAIL);
    }
    const r = await attempt("1.2.3.99", DEFAULT_EMAIL);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.retryAfterSeconds).toBeGreaterThan(0);
  });

  // ── Window reset ─────────────────────────────────────────────────────────

  it("IP window resets after the window expires", async () => {
    vi.useFakeTimers();

    // Exhaust IP limit
    for (let i = 0; i < SIGNUP_IP_MAX; i++) {
      await attempt(DEFAULT_IP, `u${i}@b.com`);
    }
    const blocked = await attempt(DEFAULT_IP, "extra@b.com");
    expect(blocked.allowed).toBe(false);

    // Advance past the IP window
    vi.advanceTimersByTime(SIGNUP_IP_WINDOW_SECONDS * 1000 + 1);

    const allowed = await attempt(DEFAULT_IP, "extra@b.com");
    expect(allowed.allowed).toBe(true);
  });

  it("Email window resets after the window expires", async () => {
    vi.useFakeTimers();

    for (let i = 0; i < SIGNUP_EMAIL_MAX; i++) {
      await attempt(`5.5.5.${i}`, DEFAULT_EMAIL);
    }
    const blocked = await attempt("5.5.5.99", DEFAULT_EMAIL);
    expect(blocked.allowed).toBe(false);

    vi.advanceTimersByTime(SIGNUP_EMAIL_WINDOW_SECONDS * 1000 + 1);

    const allowed = await attempt("5.5.5.99", DEFAULT_EMAIL);
    expect(allowed.allowed).toBe(true);
  });

  // ── Abuse simulation ─────────────────────────────────────────────────────

  it("abuse simulation: burst of 20 requests from the same IP blocks at limit", async () => {
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        attempt(DEFAULT_IP, `victim${i}@company.com`),
      ),
    );

    const passed = results.filter((r) => r.allowed).length;
    const blocked = results.filter((r) => !r.allowed).length;

    expect(passed).toBe(SIGNUP_IP_MAX);
    expect(blocked).toBe(20 - SIGNUP_IP_MAX);
  });

  it("abuse simulation: burst on same email across different IPs blocks at email limit", async () => {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        attempt(`100.0.0.${i}`, DEFAULT_EMAIL),
      ),
    );

    const passed = results.filter((r) => r.allowed).length;
    const blocked = results.filter((r) => !r.allowed).length;

    expect(passed).toBe(SIGNUP_EMAIL_MAX);
    expect(blocked).toBe(12 - SIGNUP_EMAIL_MAX);
  });

  it("checks IP limit before email limit (IP block takes precedence)", async () => {
    // Exhaust IP limit
    for (let i = 0; i < SIGNUP_IP_MAX; i++) {
      await attempt(DEFAULT_IP, `uniq${i}@example.com`);
    }

    // 11th attempt — reason should be "ip" even for a fresh email
    const r = await attempt(DEFAULT_IP, "brand-new@example.com");
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.reason).toBe("ip");
  });
});

// ─── Redis path tests ─────────────────────────────────────────────────────────

describe("enforceSignupRateLimits — Redis path", () => {
  beforeEach(() => {
    _resetStoreForTesting();
    vi.stubEnv("REDIS_URL", "redis://127.0.0.1:6379");
    mockRedisEval.mockReset();
    mockRedisTtl.mockReset().mockResolvedValue(595);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows a request when Redis returns count ≤ IP limit", async () => {
    // First call (IP check) returns 1, second call (email check) returns 1
    mockRedisEval.mockResolvedValueOnce(1).mockResolvedValueOnce(1);

    const result = await attempt();
    expect(result.allowed).toBe(true);
  });

  it("blocks when Redis count exceeds the IP limit", async () => {
    // First call (IP check) returns IP_MAX + 1 immediately (count already over limit)
    mockRedisEval.mockResolvedValueOnce(SIGNUP_IP_MAX + 1);

    const result = await attempt();
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toBe("ip");
      expect(result.retryAfterSeconds).toBeGreaterThan(0);
    }
  });

  it("blocks when Redis count exceeds the email limit", async () => {
    // IP passes, email is over limit
    mockRedisEval
      .mockResolvedValueOnce(1) // IP check: count = 1, allowed
      .mockResolvedValueOnce(SIGNUP_EMAIL_MAX + 1); // email check: count over limit

    const result = await attempt();
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.reason).toBe("email");
  });

  it("fails open to in-memory when Redis eval throws", async () => {
    // Both Redis calls throw — should fall back to in-memory and allow
    mockRedisEval.mockRejectedValue(new Error("Redis connection refused"));

    const result = await attempt();
    // In-memory fallback — first attempt is always allowed
    expect(result.allowed).toBe(true);
  });
});
