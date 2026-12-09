import { createServerClient } from "@supabase/ssr";
import { isAuthRetryableFetchError, isAuthSessionMissingError } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { getSupabaseAnonKey, getSupabaseUrl } from "./env";
import { DEMO_COOKIE, isDemoModeAllowed, isPublicDemoStandalone } from "@/lib/demo";

/** Supabase auth cookies, including chunked ones (`sb-<ref>-auth-token.0`). */
const AUTH_COOKIE = /^sb-.+-auth-token(?:\.\d+)?$/;

type SessionCheck = "valid" | "none" | "invalid" | "unavailable";

/**
 * Verify the session cookie (S2, main plan 4B.4). getClaims() refreshes an
 * expired access token first, then checks the signature (JWKS for asymmetric
 * keys; the auth server for HS256). Nothing here trusts an unverified token.
 */
async function checkSession(
  supabase: ReturnType<typeof createServerClient>,
): Promise<SessionCheck> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (!error) return typeof data?.claims?.sub === "string" ? "valid" : "none";
    if (isAuthSessionMissingError(error)) return "none";
    // The auth server could not be reached: fail closed, but keep the cookie.
    if (isAuthRetryableFetchError(error)) return "unavailable";
    return "invalid";
  } catch {
    return "invalid";
  }
}

/** Expire every Supabase auth cookie the request carried (forged or dead session). */
function clearAuthCookies(request: NextRequest, response: NextResponse) {
  for (const { name } of request.cookies.getAll()) {
    if (AUTH_COOKIE.test(name)) {
      response.cookies.set(name, "", { path: "/", maxAge: 0 });
    }
  }
}

/**
 * Run the Supabase session refresh and auth redirect guard.
 *
 * @param extraRequestHeaders  Optional headers to inject into the forwarded
 *   request so Server Components can read them via `headers()`.  Used by
 *   Next.js middleware to forward the per-request CSP nonce (`x-nonce`).
 */
export async function updateSession(
  request: NextRequest,
  extraRequestHeaders?: Record<string, string>,
) {
  // Build the headers that will be forwarded to the page/layout layer.
  // We start from the original request headers so cookies, auth tokens, etc.
  // are preserved, then merge any extras (e.g. the CSP nonce).
  const forwardHeaders = new Headers(request.headers);
  if (extraRequestHeaders) {
    for (const [key, value] of Object.entries(extraRequestHeaders)) {
      forwardHeaders.set(key, value);
    }
  }

  let supabaseResponse = NextResponse.next({ request: { headers: forwardHeaders } });

  if (isPublicDemoStandalone()) {
    supabaseResponse.headers.set("x-pathname", request.nextUrl.pathname);
    return supabaseResponse;
  }

  const supabase = createServerClient(
    getSupabaseUrl(),
    getSupabaseAnonKey(),
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: Array<{ name: string; value: string; options: Record<string, unknown> }>) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          // Forward the refreshed cookies to pages and routes too; otherwise
          // they would see the old, expired token of this same request.
          forwardHeaders.set("cookie", request.headers.get("cookie") ?? "");
          // Recreate the response so the refreshed cookies are included,
          // preserving extra headers (nonce, etc.).
          supabaseResponse = NextResponse.next({ request: { headers: forwardHeaders } });
          cookiesToSet.forEach(({ name, value, options }: { name: string; value: string; options: Record<string, unknown> }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Verify the session before any page, layout or route runs. Next.js renders
  // a page and its layout in parallel, so a check in the layout alone is too
  // late: a page could already query the database with a forged token.
  const sessionCheck = await checkSession(supabase);
  const hasAuthenticatedSession = sessionCheck === "valid";

  // Redirect unauthenticated users to login (except public routes)
  const publicPaths = [
    "/",
    "/login",
    "/signup",
    "/pricing",
    "/refund-policy",
    "/contact",
    "/terms",
    "/privacy",
    "/company",
  ];
  const isPublicRoute =
    publicPaths.includes(request.nextUrl.pathname) ||
    request.nextUrl.pathname.startsWith("/auth") ||
    request.nextUrl.pathname.startsWith("/api/") ||
    request.nextUrl.pathname.startsWith("/api/billing-governance") ||
    request.nextUrl.pathname.startsWith("/api/razorpay/webhook") ||
    request.nextUrl.pathname.startsWith("/api/phonepe/webhook") ||
    request.nextUrl.pathname.startsWith("/api/students/");

  // Demo users pass without a login only when the server allows demo mode
  // (DEMO_MODE_ENABLED, never in production). Otherwise the cookie is ignored.
  const isDemoMode = isDemoModeAllowed() && request.cookies.get(DEMO_COOKIE)?.value === "true";

  if (!hasAuthenticatedSession && !isPublicRoute && !isDemoMode) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    const redirect = NextResponse.redirect(url);
    if (sessionCheck === "invalid") clearAuthCookies(request, redirect);
    return redirect;
  }

  if (sessionCheck === "invalid") clearAuthCookies(request, supabaseResponse);

  // Pass pathname to server components for RBAC checks
  supabaseResponse.headers.set("x-pathname", request.nextUrl.pathname);

  return supabaseResponse;
}
