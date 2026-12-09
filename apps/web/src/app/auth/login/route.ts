import { createServerClient } from "@supabase/ssr";
import { getSupabaseAnonKey, getSupabaseUrl } from "@/lib/supabase/env";
import { enforceRateLimit, getClientAddress } from "@/lib/request-rate-limit";
import { recordMonitoringError } from "@/lib/error-monitoring";
import { NextResponse } from "next/server";
import { request as httpsRequest } from "node:https";

export const runtime = "nodejs";
export const preferredRegion = "bom1";

function requestPasswordGrant(
  url: string,
  email: string,
  password: string,
  requestOrigin: string
) {
  const endpoint = new URL("/auth/v1/token?grant_type=password", url);
  const body = JSON.stringify({ email, password });

  return new Promise<{
    status: number;
    headers: Record<string, string | string[] | undefined>;
    body: string;
  }>((resolve, reject) => {
    const req = httpsRequest(
      {
        protocol: endpoint.protocol,
        hostname: endpoint.hostname,
        port: endpoint.port || 443,
        path: `${endpoint.pathname}${endpoint.search}`,
        method: "POST",
        family: 4,
        headers: {
          Accept: "application/json",
          apikey: getSupabaseAnonKey(),
          Authorization: `Bearer ${getSupabaseAnonKey()}`,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
          Origin: requestOrigin,
          Referer: `${requestOrigin}/login`,
          "User-Agent": "Mozilla/5.0 QR-Ashram/1.0",
        },
      },
      (response) => {
        let responseBody = "";

        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          responseBody += chunk;
        });
        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 500,
            headers: response.headers,
            body: responseBody,
          });
        });
      }
    );

    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";

  let email = "";
  let password = "";

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const body = await request.text();
    const params = new URLSearchParams(body);
    email = String(params.get("email") ?? "")
      .trim()
      .toLowerCase();
    password = String(params.get("password") ?? "").trim();
  } else {
    const formData = await request.formData();
    email = String(formData.get("email") ?? "")
      .trim()
      .toLowerCase();
    password = String(formData.get("password") ?? "").trim();
  }

  if (!email || !password) {
    return NextResponse.redirect(
      new URL("/login?error=Invalid+credentials", request.url)
    );
  }

  const clientIp = getClientAddress(request.headers);
  const rateLimit = await enforceRateLimit({
    scope: "auth.login.ip",
    identifier: clientIp,
    windowSeconds: 600,
    maxRequests: 10,
    sourceService: "api.auth.login",
  });
  if (!rateLimit.allowed) {
    return NextResponse.redirect(
      new URL(
        "/login?error=Too+many+login+attempts.+Please+try+again+later.",
        request.url
      )
    );
  }

  const requestCookies = request.headers.get("cookie") ?? "";
  const cookiePairs = requestCookies
    .split(";")
    .map((cookie) => cookie.trim())
    .filter(Boolean)
    .map((cookie) => {
      const index = cookie.indexOf("=");
      if (index === -1) return { name: cookie, value: "" };
      return {
        name: cookie.slice(0, index),
        value: cookie.slice(index + 1),
      };
    });

  let response = NextResponse.redirect(new URL("/dashboard", request.url));
  const supabase = createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return cookiePairs;
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value, options }) => {
          response.cookies.set(name, value, options);
        });
      },
    },
  });

  const requestOrigin = new URL(request.url).origin;
  const authResponse = await requestPasswordGrant(
    getSupabaseUrl(),
    email,
    password,
    requestOrigin
  );

  if (authResponse.status < 200 || authResponse.status >= 300) {
    await recordMonitoringError({
      category: "auth_failure",
      sourceService: "api.auth.login",
      message: "Login password grant failed",
      statusCode: authResponse.status,
    });
    return NextResponse.redirect(
      new URL("/login?error=Invalid+credentials", request.url)
    );
  }

  const sessionPayload = JSON.parse(authResponse.body) as {
    access_token?: string;
    refresh_token?: string;
  };

  const { error } = await supabase.auth.setSession({
    access_token: sessionPayload.access_token ?? "",
    refresh_token: sessionPayload.refresh_token ?? "",
  });

  if (error) {
    return NextResponse.redirect(
      new URL("/login?error=Invalid+credentials", request.url)
    );
  }

  return response;
}
