import { NextResponse } from "next/server";
import { DEMO_COOKIE, isDemoModeAllowed } from "@/lib/demo";

export async function POST(request: Request) {
  // Demo mode is off unless the server setting allows it (never in production).
  if (!isDemoModeAllowed()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const url = new URL("/dashboard", request.url);
  const response = NextResponse.redirect(url);

  // Set demo mode cookie — expires after 30 minutes
  response.cookies.set(DEMO_COOKIE, "true", {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1800,
  });

  return response;
}
