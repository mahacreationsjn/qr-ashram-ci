import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enforceRateLimit: vi.fn(),
  recordMonitoringError: vi.fn(),
}));

vi.mock("@/lib/request-rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/request-rate-limit")>();
  return {
    ...actual,
    enforceRateLimit: mocks.enforceRateLimit,
  };
});

vi.mock("@/lib/error-monitoring", () => ({
  recordMonitoringError: mocks.recordMonitoringError,
}));

import { POST } from "@/app/auth/login/route";

describe("POST /auth/login rate limiting", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects with a rate-limit error when the IP limit is exceeded", async () => {
    mocks.enforceRateLimit.mockResolvedValueOnce({
      allowed: false,
      remaining: 0,
      retryAfterSeconds: 600,
      currentCount: 11,
      windowStartedAt: new Date().toISOString(),
    });

    const body = new URLSearchParams({
      email: "admin@school.edu.in",
      password: "wrong-password",
    }).toString();

    const request = new Request("https://ashram.quantum-rishi.com/auth/login", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-for": "203.0.113.10",
      },
      body,
    });

    const response = await POST(request);

    expect(mocks.enforceRateLimit).toHaveBeenCalledWith({
      scope: "auth.login.ip",
      identifier: "203.0.113.10",
      windowSeconds: 600,
      maxRequests: 10,
      sourceService: "api.auth.login",
    });
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toContain(
      "/login?error=Too+many+login+attempts."
    );
  });
});
