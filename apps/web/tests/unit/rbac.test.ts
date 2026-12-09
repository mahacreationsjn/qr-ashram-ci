// Unit tests for RBAC — hasPermission + safeError + checkAccess
// These test the pure logic without Supabase connections

import { describe, it, expect, vi, beforeEach } from "vitest";

// We need to mock the Supabase module before importing rbac
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
  createClientForRequest: vi.fn(),
  extractBearerToken: (request: Request) =>
    request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null,
}));

vi.mock("@/lib/error-monitoring", () => ({
  recordMonitoringError: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/demo", () => ({
  isDemoMode: vi.fn().mockResolvedValue(false),
}));

import { hasPermission, safeError, checkAccess } from "@/lib/rbac";
import { createClient, createClientForRequest } from "@/lib/supabase/server";
import { recordMonitoringError } from "@/lib/error-monitoring";

function buildAccessToken(claims: Record<string, unknown>) {
  const encoded = Buffer.from(JSON.stringify(claims), "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");

  return `header.${encoded}.signature`;
}

// ─── hasPermission ───

describe("hasPermission", () => {
  it("platform_admin has access to everything", () => {
    expect(hasPermission("platform_admin", "/dashboard")).toBe(true);
    expect(hasPermission("platform_admin", "/dashboard/students/new")).toBe(true);
    expect(hasPermission("platform_admin", "/dashboard/fees/create")).toBe(true);
    expect(hasPermission("platform_admin", "/dashboard/settings")).toBe(true);
    expect(hasPermission("platform_admin", "/dashboard/communications/compose")).toBe(true);
  });

  it("school_admin has access to all dashboard routes", () => {
    expect(hasPermission("school_admin", "/dashboard")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/students")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/students/new")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/staff")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/staff/new")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/fees")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/fees/create")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/fees/collect")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/parents")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/communications")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/communications/compose")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/reports")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/settings")).toBe(true);
  });

  it("teacher can view students but not create", () => {
    expect(hasPermission("teacher", "/dashboard/students")).toBe(true);
    expect(hasPermission("teacher", "/dashboard/students/new")).toBe(false);
  });

  it("teacher can mark attendance", () => {
    expect(hasPermission("teacher", "/dashboard/attendance")).toBe(true);
    expect(hasPermission("teacher", "/dashboard/attendance/mark")).toBe(true);
  });

  it("teacher sees no fee pages (owner rule 2026-11-22, M2 Q7 pending)", () => {
    expect(hasPermission("teacher", "/dashboard/fees")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/reports/fees")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/reports/daily-collection")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/reports/installments")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/reports/summary")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/reports/attendance")).toBe(true);
    expect(hasPermission("school_admin", "/dashboard/reports/fees")).toBe(true);
    expect(hasPermission("teacher", "/dashboard/fees/create")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/fees/collect")).toBe(false);
  });

  it("teacher cannot access communications", () => {
    expect(hasPermission("teacher", "/dashboard/communications")).toBe(false);
    expect(hasPermission("teacher", "/dashboard/communications/compose")).toBe(false);
  });

  it("teacher can view reports", () => {
    expect(hasPermission("teacher", "/dashboard/reports")).toBe(true);
    expect(hasPermission("teacher", "/dashboard/reports/attendance")).toBe(true);
  });

  it("staff can view dashboard and staff directory", () => {
    expect(hasPermission("staff", "/dashboard")).toBe(true);
    expect(hasPermission("staff", "/dashboard/staff")).toBe(true);
  });

  it("staff cannot access students, attendance, fees, communications", () => {
    expect(hasPermission("staff", "/dashboard/students")).toBe(false);
    expect(hasPermission("staff", "/dashboard/attendance")).toBe(false);
    expect(hasPermission("staff", "/dashboard/fees")).toBe(false);
    expect(hasPermission("staff", "/dashboard/communications")).toBe(false);
    expect(hasPermission("staff", "/dashboard/parents")).toBe(true);
  });

  it("staff cannot create new staff", () => {
    expect(hasPermission("staff", "/dashboard/staff/new")).toBe(false);
  });

  it("parent has no dashboard access", () => {
    expect(hasPermission("parent", "/dashboard")).toBe(false);
    expect(hasPermission("parent", "/dashboard/students")).toBe(false);
    expect(hasPermission("parent", "/dashboard/fees")).toBe(false);
  });

  it("student has no dashboard access", () => {
    expect(hasPermission("student", "/dashboard")).toBe(false);
  });

  it("uses longest prefix match for nested routes", () => {
    // /dashboard/reports/fees is admin-only even though /dashboard/reports allows teacher
    expect(hasPermission("teacher", "/dashboard/reports")).toBe(true);
    expect(hasPermission("teacher", "/dashboard/reports/fees")).toBe(false);

    // /dashboard/staff/new is admin-only even though /dashboard/staff allows staff
    expect(hasPermission("staff", "/dashboard/staff")).toBe(true);
    expect(hasPermission("staff", "/dashboard/staff/new")).toBe(false);
  });

  it("returns false for unknown routes", () => {
    expect(hasPermission("teacher", "/unknown")).toBe(false);
    expect(hasPermission("school_admin", "/api/something")).toBe(false);
  });

  it("handles dynamic route segments", () => {
    // /dashboard/staff/[staffId] should match /dashboard/staff prefix
    expect(hasPermission("teacher", "/dashboard/staff/abc-123")).toBe(true);
    expect(hasPermission("staff", "/dashboard/staff/abc-123")).toBe(true);

    // /dashboard/fees/[ledgerId] should match /dashboard/fees prefix
    expect(hasPermission("school_admin", "/dashboard/fees/abc-123")).toBe(true);
    expect(hasPermission("teacher", "/dashboard/fees/abc-123")).toBe(false);
    expect(hasPermission("staff", "/dashboard/fees/abc-123")).toBe(false);
  });
});

// ─── safeError ───

describe("safeError", () => {
  it("returns a sanitized user-facing message", () => {
    const result = safeError("Failed to create student", {
      message: "duplicate key value violates unique constraint \"profiles_pkey\"",
      code: "23505",
    });
    expect(result).toBe("Failed to create student. Please try again or contact support.");
    expect(result).not.toContain("duplicate key");
    expect(result).not.toContain("profiles_pkey");
    expect(result).not.toContain("23505");
  });

  it("logs the real error to console", () => {
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => { });
    safeError("Payment failed", { message: "relation does not exist", code: "42P01" });
    expect(consoleSpy).toHaveBeenCalledWith(
      "[QR-Ashram] Payment failed:",
      "relation does not exist",
      "42P01"
    );
    consoleSpy.mockRestore();
  });

  it("handles missing message and code gracefully", () => {
    const result = safeError("Something failed", {});
    expect(result).toBe("Something failed. Please try again or contact support.");
  });
});

// ─── checkAccess ───

type ProfileRow = { id: string; tenant_id: string; role: string; full_name: string | null };

/**
 * A chainable stand-in for `supabase.from("profiles")`: every filter returns
 * the same object; `maybeSingle()` resolves to the given result. The filters
 * used are recorded so tests can assert the database re-check (S2).
 */
function profileQuery(result: { data: ProfileRow | null; error?: unknown } | Error) {
  const filters: Array<[string, string, unknown]> = [];
  const query: Record<string, unknown> = {};
  for (const method of ["select", "eq", "is", "limit"]) {
    query[method] = vi.fn((column: string, value: unknown) => {
      filters.push([method, column, value]);
      return query;
    });
  }
  query.maybeSingle = vi.fn(() =>
    result instanceof Error ? Promise.reject(result) : Promise.resolve({ error: null, ...result }),
  );
  return { query, filters };
}

function sessionClient(token: string | null, from: ReturnType<typeof vi.fn>) {
  return {
    auth: {
      getSession: vi.fn(),
      // In these tests a token counts as verified when the session carries it.
      getClaims: vi.fn(async () => {
        if (!token) return { data: null, error: null };
        const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
        return { data: { claims: payload }, error: null };
      }),
    },
    from,
  };
}

const TENANT = "tenant-1";

function signedIn(claims: Record<string, unknown>, profile: ProfileRow | null | Error, error?: unknown) {
  const { query, filters } = profileQuery(profile instanceof Error ? profile : { data: profile, error });
  const from = vi.fn().mockReturnValue(query);
  vi.mocked(createClient).mockResolvedValue(sessionClient(buildAccessToken(claims), from) as never);
  return { from, filters };
}

describe("checkAccess", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns error when not authenticated", async () => {
    vi.mocked(createClient).mockResolvedValue(sessionClient(null, vi.fn()) as never);
    const result = await checkAccess("school_admin");
    expect(result).toEqual({ error: "Not authenticated." });
  });

  it("returns ctx when role matches", async () => {
    signedIn(
      { sub: "user-1", email: "admin@example.com", app_metadata: { tenant_id: TENANT } },
      { id: "profile-1", tenant_id: TENANT, role: "school_admin", full_name: "Test Admin" },
    );
    const result = await checkAccess("school_admin");
    expect("ctx" in result).toBe(true);
    if ("ctx" in result) {
      expect(result.ctx.role).toBe("school_admin");
      expect(result.ctx.tenantId).toBe(TENANT);
      expect(result.ctx.profileId).toBe("profile-1");
    }
  });

  it("returns error when role does not match", async () => {
    signedIn(
      { sub: "user-1", email: "teacher@example.com", app_metadata: { tenant_id: TENANT } },
      { id: "profile-2", tenant_id: TENANT, role: "teacher", full_name: "Test Teacher" },
    );
    const result = await checkAccess("school_admin");
    expect(result).toEqual({ error: "You do not have permission to perform this action." });
  });

  it("platform_admin bypasses role check", async () => {
    signedIn(
      { sub: "user-1", email: "platform@example.com", app_metadata: { tenant_id: TENANT } },
      { id: "profile-3", tenant_id: TENANT, role: "platform_admin", full_name: "Super Admin" },
    );
    const result = await checkAccess("teacher");
    expect("ctx" in result).toBe(true);
    if ("ctx" in result) expect(result.ctx.role).toBe("platform_admin");
  });

  it("returns error when profile not found", async () => {
    signedIn({ sub: "user-1", app_metadata: { tenant_id: TENANT } }, null);
    const result = await checkAccess("school_admin");
    expect(result).toEqual({ error: "Not authenticated." });
  });
});

// ─── S2: the database is the authority for role, tenant and status ───

describe("getAuthContext database re-check (S2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reads only the caller's ACTIVE, not-deleted profile in the token's tenant", async () => {
    const { from, filters } = signedIn(
      { sub: "user-1", app_metadata: { tenant_id: TENANT, role: "school_admin" } },
      { id: "profile-1", tenant_id: TENANT, role: "school_admin", full_name: "A" },
    );
    expect("ctx" in (await checkAccess("school_admin"))).toBe(true);
    expect(from).toHaveBeenCalledWith("profiles");
    expect(filters).toEqual(
      expect.arrayContaining([
        ["eq", "user_id", "user-1"],
        ["eq", "tenant_id", TENANT],
        ["eq", "status", "ACTIVE"],
        ["is", "deleted_at", null],
      ]),
    );
  });

  it("rejects a verified token whose role claim differs from the database role", async () => {
    // A teacher whose token still says platform_admin (role changed after sign-in,
    // or a token minted with the wrong role) must not reach /internal.
    signedIn(
      { sub: "user-1", app_metadata: { tenant_id: TENANT, role: "platform_admin" } },
      { id: "profile-2", tenant_id: TENANT, role: "teacher", full_name: "T" },
    );
    expect(await checkAccess("platform_admin", "internal_operator")).toEqual({
      error: "Not authenticated.",
    });
    expect(recordMonitoringError).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceService: "rbac.getAuthContext",
        metadata: expect.objectContaining({ claimedRole: "platform_admin", role: "teacher" }),
      }),
    );
  });

  it("uses the database role when the token carries no role claim", async () => {
    signedIn(
      { sub: "user-1", app_metadata: { tenant_id: TENANT } },
      { id: "profile-2", tenant_id: TENANT, role: "teacher", full_name: "T" },
    );
    expect(await checkAccess("school_admin")).toEqual({
      error: "You do not have permission to perform this action.",
    });
  });

  it("fails closed when the database returns an error", async () => {
    signedIn({ sub: "user-1", app_metadata: { tenant_id: TENANT, role: "school_admin" } }, null, {
      message: "connection refused",
    });
    expect(await checkAccess("school_admin")).toEqual({ error: "Not authenticated." });
  });

  it("fails closed when the database call throws (no fallback to token claims)", async () => {
    signedIn(
      { sub: "user-1", app_metadata: { tenant_id: TENANT, role: "school_admin" } },
      new Error("fetch failed"),
    );
    expect(await checkAccess("school_admin")).toEqual({ error: "Not authenticated." });
  });

  it("rejects an unknown role stored in the database", async () => {
    signedIn(
      { sub: "user-1", app_metadata: { tenant_id: TENANT } },
      { id: "p", tenant_id: TENANT, role: "superuser", full_name: "X" },
    );
    expect(await checkAccess()).toEqual({ error: "Not authenticated." });
  });

  it("ignores NEXT_PUBLIC_DEV_TENANT_ID in production (laptop review)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_DEV_TENANT_ID", "dev-tenant");
    try {
      const { filters } = signedIn(
        { sub: "user-1", app_metadata: { tenant_id: TENANT, role: "school_admin" } },
        { id: "profile-1", tenant_id: TENANT, role: "school_admin", full_name: "A" },
      );
      const result = await checkAccess("school_admin");
      expect("ctx" in result && result.ctx.tenantId).toBe(TENANT);
      expect(filters).toContainEqual(["eq", "tenant_id", TENANT]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses NEXT_PUBLIC_DEV_TENANT_ID outside production (local development)", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_DEV_TENANT_ID", "dev-tenant");
    try {
      const { filters } = signedIn(
        { sub: "user-1", app_metadata: { tenant_id: TENANT } },
        { id: "profile-1", tenant_id: "dev-tenant", role: "school_admin", full_name: "A" },
      );
      expect("ctx" in (await checkAccess("school_admin"))).toBe(true);
      expect(filters).toContainEqual(["eq", "tenant_id", "dev-tenant"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects a token without a tenant claim", async () => {
    const { from } = signedIn({ sub: "user-1", app_metadata: { role: "school_admin" } }, null);
    expect(await checkAccess("school_admin")).toEqual({ error: "Not authenticated." });
    expect(from).not.toHaveBeenCalled();
  });

  it("returns no context when getClaims throws", async () => {
    vi.mocked(createClient).mockResolvedValue({
      auth: { getClaims: vi.fn().mockRejectedValue(new Error("boom")) },
      from: vi.fn(),
    } as never);
    expect(await checkAccess("school_admin")).toEqual({ error: "Not authenticated." });
  });
});

// ─── Token verification (forged session cookies must be rejected) ───

describe("getAuthContext token verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it.each([
    ["forged signature", "invalid JWT signature"],
    ["unsigned (alg none)", "invalid JWT"],
    ["expired", "JWT expired"],
    ["signed with another key", "invalid JWT: unable to parse or verify signature"],
  ])("returns no context for a %s cookie token, even if it claims admin", async (_kind, message) => {
    const from = vi.fn();
    vi.mocked(createClient).mockResolvedValue({
      auth: { getClaims: vi.fn().mockResolvedValue({ data: null, error: new Error(message) }) },
      from,
    } as never);

    const result = await checkAccess("school_admin");
    expect(result).toEqual({ error: "Not authenticated." });
    expect(from).not.toHaveBeenCalled();
  });
});

describe("getAuthContextFromBearer (mobile API)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // No cookie session: checkAccessFromRequest falls back to the Bearer token.
    vi.mocked(createClient).mockResolvedValue(sessionClient(null, vi.fn()) as never);
  });

  function bearerRequest(token: string) {
    return new Request("http://localhost/api/fees", { headers: { authorization: `Bearer ${token}` } });
  }

  it.each(["invalid JWT signature", "JWT expired", "invalid JWT"])(
    "rejects a Bearer token that fails verification (%s)",
    async (message) => {
      const { checkAccessFromRequest } = await import("@/lib/rbac");
      const getClaims = vi.fn().mockResolvedValue({ data: null, error: new Error(message) });
      const from = vi.fn();
      vi.mocked(createClientForRequest).mockResolvedValue({ auth: { getClaims }, from } as never);
      const forged = buildAccessToken({ sub: "attacker", app_metadata: { tenant_id: "t", role: "school_admin" } });

      const result = await checkAccessFromRequest(bearerRequest(forged), "school_admin");
      expect(result).toEqual({ error: "Not authenticated." });
      expect(getClaims).toHaveBeenCalledWith(forged);
      expect(from).not.toHaveBeenCalled();
    },
  );

  it("uses the database profile (id and role) for a verified Bearer token", async () => {
    const { checkAccessFromRequest } = await import("@/lib/rbac");
    const token = buildAccessToken({ sub: "user-9", app_metadata: { tenant_id: TENANT, role: "school_admin" } });
    const { query, filters } = profileQuery({
      data: { id: "profile-9", tenant_id: TENANT, role: "school_admin", full_name: "Mobile Admin" },
    });
    vi.mocked(createClientForRequest).mockResolvedValue(sessionClient(token, vi.fn().mockReturnValue(query)) as never);

    const result = await checkAccessFromRequest(bearerRequest(token), "school_admin");
    expect("ctx" in result).toBe(true);
    if ("ctx" in result) {
      expect(result.ctx.profileId).toBe("profile-9");
      expect(result.ctx.fullName).toBe("Mobile Admin");
    }
    expect(filters).toEqual(expect.arrayContaining([["eq", "status", "ACTIVE"]]));
  });

  it("rejects a verified Bearer token for an inactive or missing profile", async () => {
    const { checkAccessFromRequest } = await import("@/lib/rbac");
    const token = buildAccessToken({ sub: "user-9", app_metadata: { tenant_id: TENANT, role: "school_admin" } });
    const { query } = profileQuery({ data: null });
    vi.mocked(createClientForRequest).mockResolvedValue(sessionClient(token, vi.fn().mockReturnValue(query)) as never);

    expect(await checkAccessFromRequest(bearerRequest(token), "school_admin")).toEqual({
      error: "Not authenticated.",
    });
  });
});
