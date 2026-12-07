// @vitest-environment node
// M1-1b app-side security fixes (main plan 4C.16; laptop review of PR #21):
// G3 export admin-only, G4 export audit, G5 CSV formula injection, X2 audit via
// record_audit(), the fees API address from configuration, demo mode behind a
// server setting, and the service key refused in demo mode.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkAccess: vi.fn(),
  recordAudit: vi.fn(),
  rpc: vi.fn(),
  from: vi.fn(),
  cookie: undefined as string | undefined,
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "qr_demo_mode" && mocks.cookie ? { value: mocks.cookie } : undefined),
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  mocks.cookie = undefined;
});

// ─── G5 ───

describe("escapeCsvValue (G5)", () => {
  it.each([
    ["=HYPERLINK(\"http://x\")", "\"'=HYPERLINK(\"\"http://x\"\")\""],
    ["+91 1234", "'+91 1234"],
    ["-cmd", "'-cmd"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["\tTab", "'\tTab"],
    ["plain", "plain"],
    ["a,b", "\"a,b\""],
  ])("neutralises %j", async (input, expected) => {
    const { escapeCsvValue } = await import("@/lib/csv");
    expect(escapeCsvValue(input)).toBe(expected);
  });

  it("keeps numbers, including negative amounts, as numbers", async () => {
    const { escapeCsvValue } = await import("@/lib/csv");
    expect(escapeCsvValue(-500)).toBe("-500");
    expect(escapeCsvValue(0)).toBe("0");
    expect(escapeCsvValue(null)).toBe("");
  });
});

// ─── G3 + G4: export route ───

describe("/api/reports/export (G3, G4)", () => {
  beforeEach(() => {
    vi.doMock("@/lib/rbac", () => ({ checkAccess: mocks.checkAccess }));
    vi.doMock("@/lib/audit", () => ({ recordAudit: mocks.recordAudit }));
    vi.doMock("@/lib/feature-flags", () => ({ isFeatureEnabled: async () => true }));
    const chain = (data: unknown) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "eq", "in", "gte", "lte"]) q[m] = () => q;
      q.then = (resolve: (v: unknown) => unknown) => resolve({ data, error: null });
      return q;
    };
    mocks.from.mockImplementation((table: string) =>
      table === "communications"
        ? chain([{ id: "c1", title: "=HYPERLINK(\"http://evil\")", target_type: "all", channel: "in_app", status: "sent", sent_at: null, sender: { full_name: "Admin" } }])
        : chain([]),
    );
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: mocks.from }) }));
    mocks.checkAccess.mockReset();
    mocks.recordAudit.mockReset().mockResolvedValue(true);
  });

  afterEach(() => {
    for (const m of ["@/lib/rbac", "@/lib/audit", "@/lib/feature-flags", "@/lib/supabase/server"]) vi.doUnmock(m);
  });

  it("allows only school admins (teachers are refused)", async () => {
    mocks.checkAccess.mockResolvedValue({ error: "You do not have permission to perform this action." });
    const { GET } = await import("@/app/api/reports/export/route");
    const res = await GET(new Request("http://localhost/api/reports/export?type=communications"));
    expect(res.status).toBe(403);
    expect(mocks.checkAccess).toHaveBeenCalledWith("school_admin");
    expect(mocks.recordAudit).not.toHaveBeenCalled();
  });

  it("audit-logs every export with type, filters and row count, and neutralises formulas", async () => {
    const ctx = { userId: "u", profileId: "p", tenantId: "t", role: "school_admin", fullName: "A" };
    mocks.checkAccess.mockResolvedValue({ ctx });
    const { GET } = await import("@/app/api/reports/export/route");
    const res = await GET(new Request("http://localhost/api/reports/export?type=communications&startDate=2026-11-01"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-export-row-count")).toBeNull();
    const text = await res.text();
    expect(text).toContain("\"'=HYPERLINK(");
    expect(mocks.recordAudit).toHaveBeenCalledWith(ctx, {
      action: "report.export",
      entityType: "report",
      metadata: { type: "communications", startDate: "2026-11-01", format: "csv", rowCount: 1 },
    });
  });

  it("M1-1c: refuses the export and returns no file when the audit row cannot be written", async () => {
    const ctx = { userId: "u", profileId: "p", tenantId: "t", role: "school_admin", fullName: "A" };
    mocks.checkAccess.mockResolvedValue({ ctx });
    mocks.recordAudit.mockResolvedValue(false);
    const { GET } = await import("@/app/api/reports/export/route");
    const res = await GET(new Request("http://localhost/api/reports/export?type=communications"));
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(res.headers.get("content-disposition")).toBeNull();
    expect(res.headers.get("x-export-row-count")).toBeNull();
    const body = await res.text();
    expect(body).toBe("The export could not be recorded, so no file was created. Please try again or contact support.");
    expect(body).not.toContain("HYPERLINK");
    expect(mocks.recordAudit).toHaveBeenCalledTimes(1);
  });
});

describe("/api/reports/export with nothing to export", () => {
  afterEach(() => {
    for (const m of ["@/lib/rbac", "@/lib/audit", "@/lib/feature-flags", "@/lib/supabase/server"]) vi.doUnmock(m);
  });

  it("returns an empty CSV (was a 500 from a fake id in the follow-up query)", async () => {
    const tables: string[] = [];
    const chain = () => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "order", "eq", "in", "gte", "lte"]) q[m] = () => q;
      q.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
      return q;
    };
    vi.doMock("@/lib/rbac", () => ({ checkAccess: async () => ({ ctx: { userId: "u", profileId: "p", tenantId: "t", role: "school_admin", fullName: "A" } }) }));
    vi.doMock("@/lib/audit", () => ({ recordAudit: vi.fn().mockResolvedValue(true) }));
    vi.doMock("@/lib/feature-flags", () => ({ isFeatureEnabled: async () => true }));
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => { tables.push(t); return chain(); } }) }));
    const { GET } = await import("@/app/api/reports/export/route");
    for (const type of ["communications", "attendance"]) {
      const res = await GET(new Request(`http://localhost/api/reports/export?type=${type}`));
      expect(res.status).toBe(200);
    }
    expect(tables).not.toContain("communication_recipients");
    expect(tables).not.toContain("attendance_records");
  });
});

// ─── X2: audit rows only through record_audit() ───

describe("recordAudit (X2)", () => {
  it("calls record_audit() and never sends the actor, profile or school", async () => {
    mocks.rpc.mockReset().mockResolvedValue({ error: null });
    mocks.from.mockReset();
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc, from: mocks.from }) }));
    const { recordAudit } = await import("@/lib/audit");
    vi.doUnmock("@/lib/supabase/server");
    await recordAudit(
      { tenantId: "someone-else", userId: "spoofed", profileId: "spoofed" },
      { action: "fee.refund", entityType: "fee", entityId: "11111111-1111-4111-8111-111111111111", metadata: { amount: 5 } },
    );
    expect(mocks.rpc).toHaveBeenCalledWith("record_audit", {
      p_action: "fee.refund",
      p_entity_type: "fee",
      p_entity_id: "11111111-1111-4111-8111-111111111111",
      p_metadata: { amount: 5 },
    });
    expect(mocks.from).not.toHaveBeenCalled();
  });

  it("returns true when the row is written and false when record_audit() fails (M1-1c)", async () => {
    mocks.rpc.mockReset().mockResolvedValueOnce({ error: null }).mockResolvedValueOnce({ error: { code: "42501", message: "denied" } });
    vi.doMock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: mocks.rpc, from: mocks.from }) }));
    const { recordAudit } = await import("@/lib/audit");
    vi.doUnmock("@/lib/supabase/server");
    const ctx = { tenantId: "t", userId: "u", profileId: "p" };
    await expect(recordAudit(ctx, { action: "report.export" })).resolves.toBe(true);
    await expect(recordAudit(ctx, { action: "report.export" })).resolves.toBe(false);
  });
});

// ─── Fees API address from configuration ───

describe("getServerApiBaseUrl", () => {
  it("uses configuration only, in order, and skips relative values", async () => {
    vi.stubEnv("INTERNAL_API_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "/api");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test/");
    const { getServerApiBaseUrl } = await import("@/lib/api-base-url");
    expect(getServerApiBaseUrl()).toBe("https://app.example.test");
    vi.stubEnv("INTERNAL_API_BASE_URL", "http://127.0.0.1:3000/");
    expect(getServerApiBaseUrl()).toBe("http://127.0.0.1:3000");
  });

  it("returns null when nothing is configured (callers fail closed)", async () => {
    vi.stubEnv("INTERNAL_API_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_API_BASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    const { getServerApiBaseUrl } = await import("@/lib/api-base-url");
    expect(getServerApiBaseUrl()).toBeNull();
  });

  it("the fees actions no longer read the Host or X-Forwarded-Host header", () => {
    const source = readFileSync(join(__dirname, "../../src/app/dashboard/fees/actions.ts"), "utf8");
    expect(source).not.toMatch(/next\/headers|x-forwarded-host|get\("host"\)/);
    expect(source).toContain("getServerApiBaseUrl()");
  });
});

// ─── Demo mode is a server setting ───

describe("demo mode (laptop review of PR #21)", () => {
  it.each([
    [undefined, "development", false],
    ["false", "development", false],
    ["true", "production", false],
    ["true", "development", true],
  ])("DEMO_MODE_ENABLED=%s, NODE_ENV=%s -> allowed=%s", async (flag, nodeEnv, allowed) => {
    if (flag !== undefined) vi.stubEnv("DEMO_MODE_ENABLED", flag);
    else vi.stubEnv("DEMO_MODE_ENABLED", "");
    vi.stubEnv("NODE_ENV", nodeEnv);
    mocks.cookie = "true";
    const { isDemoModeAllowed, isDemoMode } = await import("@/lib/demo");
    expect(isDemoModeAllowed()).toBe(allowed);
    expect(await isDemoMode()).toBe(allowed);
  });

  it("/auth/demo returns 404 and sets no cookie when demo mode is off", async () => {
    vi.stubEnv("DEMO_MODE_ENABLED", "");
    const { POST } = await import("@/app/auth/demo/route");
    const res = await POST(new Request("http://localhost/auth/demo", { method: "POST" }));
    expect(res.status).toBe(404);
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("/auth/demo sets the cookie only when the server allows demo mode", async () => {
    vi.stubEnv("DEMO_MODE_ENABLED", "true");
    vi.stubEnv("NODE_ENV", "development");
    const { POST } = await import("@/app/auth/demo/route");
    const res = await POST(new Request("http://localhost/auth/demo", { method: "POST" }));
    expect(res.status).toBe(307);
    expect(res.headers.getSetCookie().join(";")).toContain("qr_demo_mode=true");
  });

  it("the service key is refused for a demo request and allowed otherwise", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("DEMO_MODE_ENABLED", "true");
    vi.stubEnv("NODE_ENV", "development");
    mocks.cookie = "true";
    const { serviceKeyFetch } = await import("@/lib/supabase/admin");
    await expect(serviceKeyFetch("http://127.0.0.1:54321/rest/v1/schools")).rejects.toThrow(/demo mode/);
    expect(fetchMock).not.toHaveBeenCalled();
    mocks.cookie = undefined;
    await expect(serviceKeyFetch("http://127.0.0.1:54321/rest/v1/schools")).resolves.toBeInstanceOf(Response);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
