/**
 * Unit tests for src/lib/csp.ts
 *
 * Verifies:
 *   - All required CSP directives are present
 *   - Nonce is correctly interpolated into script-src
 *   - Supabase URL is narrowed from wildcard when provided
 *   - Wildcard fallback when no URL provided
 *   - No 'unsafe-inline' in script-src
 *   - No 'unsafe-eval' in any directive
 *   - Key security directives present (frame-ancestors, base-uri, etc.)
 *   - Malformed Supabase URL falls back to wildcard safely
 */

import { describe, expect, it } from "vitest";
import { buildCsp, NONCE_HEADER, CSP_HEADER } from "@/lib/csp";

const TEST_NONCE = "abc123testNonce==";
const SUPABASE_URL = "https://xyzproject.supabase.co";

// ─── Helper ───────────────────────────────────────────────────────────────────

/**
 * Parse a CSP string into a map of directive name → values array.
 * Directive names are lowercased; values preserve case.
 */
function parseCsp(csp: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const part of csp.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...rest] = trimmed.split(/\s+/);
    map.set(name.toLowerCase(), rest);
  }
  return map;
}

// ─── Tests ────────────────────────────────────────────────────────────────────

describe("buildCsp", () => {
  describe("required directives are present", () => {
    it("includes default-src 'self'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.has("default-src")).toBe(true);
      expect(csp.get("default-src")).toContain("'self'");
    });

    it("includes script-src with the nonce", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      const scriptSrc = csp.get("script-src") ?? [];
      expect(scriptSrc).toContain(`'nonce-${TEST_NONCE}'`);
    });

    it("includes script-src 'strict-dynamic'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("script-src")).toContain("'strict-dynamic'");
    });

    it("includes style-src 'self' 'unsafe-inline'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      const styleSrc = csp.get("style-src") ?? [];
      expect(styleSrc).toContain("'self'");
      expect(styleSrc).toContain("'unsafe-inline'");
    });

    it("includes img-src with data: and blob:", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      const imgSrc = csp.get("img-src") ?? [];
      expect(imgSrc).toContain("data:");
      expect(imgSrc).toContain("blob:");
    });

    it("includes font-src 'self'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("font-src")).toContain("'self'");
    });

    it("includes connect-src with 'self'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("connect-src")).toContain("'self'");
    });

    it("includes connect-src with Sentry ingest", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      const connectSrc = (csp.get("connect-src") ?? []).join(" ");
      expect(connectSrc).toMatch(/sentry\.io/);
    });

    it("does not include invalid relative /monitoring in connect-src", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("connect-src") ?? []).not.toContain("/monitoring");
    });

    it("includes worker-src blob: for Sentry Session Replay", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("worker-src")).toContain("blob:");
    });

    it("includes frame-ancestors 'none'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("frame-ancestors")).toContain("'none'");
    });

    it("includes base-uri 'self'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("base-uri")).toContain("'self'");
    });

    it("includes form-action 'self'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("form-action")).toContain("'self'");
    });

    it("includes object-src 'none'", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      expect(csp.get("object-src")).toContain("'none'");
    });
  });

  describe("security properties", () => {
    it("does NOT include 'unsafe-inline' in script-src", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      const scriptSrc = (csp.get("script-src") ?? []).join(" ");
      expect(scriptSrc).not.toContain("'unsafe-inline'");
    });

    it("does NOT include 'unsafe-eval' in any directive", () => {
      const full = buildCsp({ nonce: TEST_NONCE });
      expect(full).not.toContain("'unsafe-eval'");
    });

    it("different nonces produce different script-src values", () => {
      const csp1 = buildCsp({ nonce: "nonceAAA" });
      const csp2 = buildCsp({ nonce: "nonceBBB" });
      const p1 = parseCsp(csp1).get("script-src");
      const p2 = parseCsp(csp2).get("script-src");
      expect(p1).not.toEqual(p2);
    });

    it("nonce with special characters is correctly embedded", () => {
      const nonce = "aGVsbG8gd29ybGQ="; // base64
      const csp = parseCsp(buildCsp({ nonce }));
      expect(csp.get("script-src")).toContain(`'nonce-${nonce}'`);
    });
  });

  describe("Supabase URL narrowing", () => {
    it("uses specific Supabase origin in connect-src when URL is provided", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE, supabaseUrl: SUPABASE_URL }));
      const connectSrc = csp.get("connect-src") ?? [];
      expect(connectSrc).toContain("https://xyzproject.supabase.co");
    });

    it("includes WebSocket (wss:) variant of the Supabase origin", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE, supabaseUrl: SUPABASE_URL }));
      const connectSrc = csp.get("connect-src") ?? [];
      expect(connectSrc).toContain("wss://xyzproject.supabase.co");
    });

    it("falls back to wildcard *.supabase.co when no URL is provided", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE }));
      const connectStr = (csp.get("connect-src") ?? []).join(" ");
      expect(connectStr).toContain("*.supabase.co");
    });

    it("falls back to wildcard when SUPABASE_URL is null", () => {
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE, supabaseUrl: null }));
      const connectStr = (csp.get("connect-src") ?? []).join(" ");
      expect(connectStr).toContain("*.supabase.co");
    });

    it("falls back to wildcard on a malformed URL without throwing", () => {
      expect(() =>
        buildCsp({ nonce: TEST_NONCE, supabaseUrl: "not-a-url" }),
      ).not.toThrow();
      const csp = parseCsp(buildCsp({ nonce: TEST_NONCE, supabaseUrl: "not-a-url" }));
      const connectStr = (csp.get("connect-src") ?? []).join(" ");
      expect(connectStr).toContain("*.supabase.co");
    });
  });

  describe("output format", () => {
    it("returns a semicolon-delimited string", () => {
      const csp = buildCsp({ nonce: TEST_NONCE });
      expect(csp).toContain(";");
    });

    it("does not have a trailing semicolon", () => {
      const csp = buildCsp({ nonce: TEST_NONCE });
      expect(csp.trimEnd()).not.toMatch(/;$/);
    });
  });
});

describe("CSP constants", () => {
  it("NONCE_HEADER is x-nonce", () => {
    expect(NONCE_HEADER).toBe("x-nonce");
  });

  it("CSP_HEADER is Content-Security-Policy", () => {
    expect(CSP_HEADER).toBe("Content-Security-Policy");
  });
});
