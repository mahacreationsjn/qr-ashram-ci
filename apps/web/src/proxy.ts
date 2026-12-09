/**
 * Next.js Edge Proxy — Supabase session refresh + Content-Security-Policy.
 *
 * For every request this proxy:
 *   1. Generates a cryptographically-random per-request nonce.
 *   2. Runs the Supabase session refresh (cookie rotation + auth redirect guard),
 *      injecting the nonce into the forwarded request headers so Server Components
 *      can read it via `headers()` for CSP script-stamping.
 *   3. Builds the CSP string and sets it on whatever response updateSession
 *      returned (could be a redirect or a pass-through NextResponse.next).
 *
 * Combining both operations in a single proxy pass ensures the Supabase
 * session is always current and the CSP nonce is always fresh and consistent.
 */

import { type NextRequest } from "next/server";
import { buildCsp, NONCE_HEADER, CSP_HEADER } from "@/lib/csp";
import { updateSession } from "@/lib/supabase/middleware";

export async function proxy(request: NextRequest) {
  // Generate a URL-safe base64 nonce (16 random bytes → ~22 base64url chars).
  const nonceBytes = new Uint8Array(16);
  crypto.getRandomValues(nonceBytes);
  const nonce = btoa(String.fromCharCode(...nonceBytes));

  const csp = buildCsp({
    nonce,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    allowUnsafeEval: process.env.NODE_ENV !== "production",
  });

  // Run Supabase session handling (cookie refresh + auth redirects).
  // Pass the nonce so Server Components (layout.tsx, dashboard/layout.tsx) can
  // read it via `headers().get("x-nonce")` and stamp <script nonce> elements.
  const response = await updateSession(request, { [NONCE_HEADER]: nonce });

  // Apply the CSP header to all responses — redirects and pass-throughs alike.
  // Browsers silently ignore CSP on redirect (3xx) responses, so this is safe.
  response.headers.set(CSP_HEADER, csp);

  return response;
}

/** Run on all routes — HTML pages, API routes, server action handlers. */
export const config = {
  matcher: [
    /*
     * Match all paths except:
     *  - _next/static  (static assets)
     *  - _next/image   (Next.js image optimization service)
     *  - favicon.ico   (static asset)
     *  - static file extensions (svg, png, jpg, jpeg, gif, webp)
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
