// @vitest-environment node
// S2 (main plan 4B.4): the middleware verifies the session cookie before any
// page, layout or route runs, and never trusts an unverified token.

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AuthApiError,
  AuthInvalidJwtError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
} from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  getSession: vi.fn(),
  options: null as null | Record<string, unknown>,
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, options: Record<string, unknown>) => {
    mocks.options = options;
    return { auth: { getClaims: mocks.getClaims, getSession: mocks.getSession } };
  },
}));

vi.mock("@/lib/supabase/env", () => ({
  getSupabaseUrl: () => "http://127.0.0.1:54321",
  getSupabaseAnonKey: () => "anon",
}));

import { updateSession } from "@/lib/supabase/middleware";

const AUTH_COOKIE = "sb-127-auth-token";

function request(path: string, cookies: Record<string, string> = {}) {
  const req = new NextRequest(`http://localhost${path}`);
  for (const [name, value] of Object.entries(cookies)) req.cookies.set(name, value);
  return req;
}

function clearedCookies(response: Response) {
  return response.headers
    .getSetCookie()
    .filter((c) => /Max-Age=0/i.test(c))
    .map((c) => c.split("=")[0]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.options = null;
});

describe("updateSession (S2)", () => {
  it("lets a verified session through to a protected page", async () => {
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "user-1" } }, error: null });
    const response = await updateSession(request("/dashboard", { [AUTH_COOKIE]: "valid" }));
    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    expect(clearedCookies(response)).toEqual([]);
  });

  it("redirects to /login when there is no session", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    const response = await updateSession(request("/dashboard/students"));
    expect(response.status).toBe(307);
    expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
  });

  it.each([
    ["forged signature", new AuthInvalidJwtError("Invalid JWT signature")],
    ["signed with another key", new AuthApiError("invalid JWT: unable to parse or verify signature", 403, "bad_jwt")],
    ["unsigned (alg none)", new AuthApiError("invalid JWT", 403, "bad_jwt")],
    ["expired, refresh failed", new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found")],
  ])("redirects a %s cookie and clears every auth cookie", async (_kind, error) => {
    mocks.getClaims.mockResolvedValue({ data: null, error });
    for (const path of ["/dashboard", "/dashboard/billing", "/internal", "/internal/payments"]) {
      const response = await updateSession(
        request(path, { [AUTH_COOKIE]: "forged", [`${AUTH_COOKIE}.0`]: "chunk", other: "keep" }),
      );
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
      expect(clearedCookies(response).sort()).toEqual([AUTH_COOKIE, `${AUTH_COOKIE}.0`]);
    }
  });

  it("treats a thrown error as an invalid session", async () => {
    mocks.getClaims.mockRejectedValue(new Error("unexpected"));
    const response = await updateSession(request("/internal/flags", { [AUTH_COOKIE]: "x" }));
    expect(response.status).toBe(307);
    expect(clearedCookies(response)).toEqual([AUTH_COOKIE]);
  });

  it("fails closed but keeps the cookie when the auth server is unreachable", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: new AuthRetryableFetchError("fetch failed", 0) });
    const response = await updateSession(request("/dashboard", { [AUTH_COOKIE]: "valid-but-unchecked" }));
    expect(response.status).toBe(307);
    expect(clearedCookies(response)).toEqual([]);
  });

  it("treats a missing session error as no session", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: new AuthSessionMissingError() });
    const response = await updateSession(request("/dashboard"));
    expect(response.status).toBe(307);
    expect(clearedCookies(response)).toEqual([]);
  });

  it("passes public routes through but still clears a forged cookie", async () => {
    mocks.getClaims.mockResolvedValue({ data: null, error: new AuthInvalidJwtError("Invalid JWT signature") });
    for (const path of ["/", "/login", "/api/fees"]) {
      const response = await updateSession(request(path, { [AUTH_COOKIE]: "forged" }));
      expect(response.status).toBe(200);
      expect(clearedCookies(response)).toEqual([AUTH_COOKIE]);
    }
  });

  it("never uses getSession() as the check and does not silence its warning", async () => {
    mocks.getClaims.mockResolvedValue({ data: { claims: { sub: "user-1" } }, error: null });
    await updateSession(request("/dashboard", { [AUTH_COOKIE]: "valid" }));
    expect(mocks.getClaims).toHaveBeenCalledTimes(1);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.options?.auth).toBeUndefined();
  });

  it("forwards refreshed cookies to the page, not only to the browser", async () => {
    mocks.getClaims.mockImplementation(async () => {
      const setAll = (mocks.options!.cookies as { setAll: (c: unknown[]) => void }).setAll;
      setAll([{ name: AUTH_COOKIE, value: "refreshed", options: { path: "/" } }]);
      return { data: { claims: { sub: "user-1" } }, error: null };
    });
    const response = await updateSession(request("/dashboard", { [AUTH_COOKIE]: "expired" }));
    expect(response.headers.getSetCookie().join(";")).toContain(`${AUTH_COOKIE}=refreshed`);
    // NextResponse.next({ request: { headers } }) passes request headers on
    // as x-middleware-request-* headers.
    expect(response.headers.get("x-middleware-request-cookie")).toContain(`${AUTH_COOKIE}=refreshed`);
  });
});

describe("demo cookie (laptop review of PR #21)", () => {
  it("is ignored unless the server allows demo mode: no login means /login", async () => {
    vi.stubEnv("DEMO_MODE_ENABLED", "");
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    for (const path of ["/dashboard", "/dashboard/billing", "/internal"]) {
      const response = await updateSession(request(path, { qr_demo_mode: "true" }));
      expect(response.status).toBe(307);
      expect(new URL(response.headers.get("location")!).pathname).toBe("/login");
    }
    vi.unstubAllEnvs();
  });

  it("is ignored in production even when the setting is on", async () => {
    vi.stubEnv("DEMO_MODE_ENABLED", "true");
    vi.stubEnv("NODE_ENV", "production");
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    const response = await updateSession(request("/dashboard", { qr_demo_mode: "true" }));
    expect(response.status).toBe(307);
    vi.unstubAllEnvs();
  });

  it("lets a demo visitor through only when the server allows demo mode", async () => {
    vi.stubEnv("DEMO_MODE_ENABLED", "true");
    vi.stubEnv("NODE_ENV", "development");
    mocks.getClaims.mockResolvedValue({ data: null, error: null });
    const response = await updateSession(request("/dashboard", { qr_demo_mode: "true" }));
    expect(response.status).toBe(200);
    vi.unstubAllEnvs();
  });
});
