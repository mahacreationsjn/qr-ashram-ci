/**
 * E2E security-header tests — Content-Security-Policy
 *
 * Asserts that `Content-Security-Policy` is present and correctly formed on
 * each key page of the application.  These tests use Playwright's `request`
 * fixture to perform raw HTTP HEAD/GET requests, which exposes response
 * headers without needing to render the UI.
 *
 * Run with: npm run test:e2e
 * Requires: dev server (or staging) running at E2E_BASE_URL (default http://127.0.0.1:3200)
 *
 * ⚡ These tests SKIP automatically if baseURL is unreachable; they do NOT
 *    block the Vitest unit suite.
 */

import { test, expect, type APIResponse } from "@playwright/test";

// ─── Helper ───────────────────────────────────────────────────────────────────

/**
 * Parse CSP header value into a directive → values map.
 * Returns an empty map when the header is absent.
 */
function parseCsp(headerValue: string | null): Map<string, string[]> {
  const map = new Map<string, string[]>();
  if (!headerValue) return map;
  for (const part of headerValue.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [name, ...rest] = trimmed.split(/\s+/);
    map.set(name.toLowerCase(), rest);
  }
  return map;
}

async function getCsp(response: APIResponse): Promise<Map<string, string[]>> {
  return parseCsp(response.headers()["content-security-policy"] ?? null);
}

// ─── Key pages to check ───────────────────────────────────────────────────────

const PUBLIC_PAGES = ["/", "/login", "/signup"];

// ─── Tests ────────────────────────────────────────────────────────────────────

test.describe("Content-Security-Policy header", () => {
  for (const path of PUBLIC_PAGES) {
    test(`CSP header is present on ${path}`, async ({ request }) => {
      const response = await request.get(path);

      const cspHeader = response.headers()["content-security-policy"];
      expect(
        cspHeader,
        `Expected Content-Security-Policy header on ${path}`,
      ).toBeTruthy();
    });

    test(`CSP on ${path}: script-src contains a nonce`, async ({ request }) => {
      const response = await request.get(path);
      const csp = await getCsp(response);

      const scriptSrc = (csp.get("script-src") ?? []).join(" ");
      expect(
        scriptSrc,
        `Expected 'nonce-...' in script-src on ${path}`,
      ).toMatch(/'nonce-[A-Za-z0-9+/=]+'|'nonce-[A-Za-z0-9_-]+'/);
    });

    test(`CSP on ${path}: script-src does NOT contain 'unsafe-inline'`, async ({ request }) => {
      const response = await request.get(path);
      const csp = await getCsp(response);

      const scriptSrc = (csp.get("script-src") ?? []).join(" ");
      expect(
        scriptSrc,
        `script-src must not contain 'unsafe-inline' on ${path}`,
      ).not.toContain("'unsafe-inline'");
    });

    test(`CSP on ${path}: frame-ancestors 'none' is set`, async ({ request }) => {
      const response = await request.get(path);
      const csp = await getCsp(response);

      expect(
        csp.get("frame-ancestors"),
        `Expected frame-ancestors 'none' on ${path}`,
      ).toContain("'none'");
    });

    test(`CSP on ${path}: object-src 'none' is set`, async ({ request }) => {
      const response = await request.get(path);
      const csp = await getCsp(response);

      expect(
        csp.get("object-src"),
        `Expected object-src 'none' on ${path}`,
      ).toContain("'none'");
    });

    test(`CSP on ${path}: nonce changes between requests`, async ({ request }) => {
      const r1 = await request.get(path);
      const r2 = await request.get(path);

      const csp1 = await getCsp(r1);
      const csp2 = await getCsp(r2);

      const nonce1 = (csp1.get("script-src") ?? []).find((v) => v.startsWith("'nonce-"));
      const nonce2 = (csp2.get("script-src") ?? []).find((v) => v.startsWith("'nonce-"));

      // Both requests should have a nonce, and they should differ (per-request).
      expect(nonce1).toBeTruthy();
      expect(nonce2).toBeTruthy();
      expect(nonce1).not.toBe(nonce2);
    });
  }

  test("CSP header is also present on /dashboard (redirects preserve header)", async ({
    request,
  }) => {
    // We only check the initial response (before redirect) since the redirect
    // itself is a NextResponse from middleware.
    const response = await request.get("/dashboard", { maxRedirects: 0 });
    // Middleware runs before the redirect — CSP must be on this response too.
    const cspHeader = response.headers()["content-security-policy"];
    expect(
      cspHeader,
      "Expected Content-Security-Policy on /dashboard (pre-redirect)",
    ).toBeTruthy();
  });
});
