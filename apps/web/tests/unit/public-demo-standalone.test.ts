import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

describe("Standalone public demo mode", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("allows demo mode in production only when PUBLIC_DEMO_STANDALONE=true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIC_DEMO_STANDALONE", "true");
    vi.stubEnv("DEMO_MODE_ENABLED", "");

    const { isPublicDemoStandalone, isDemoModeAllowed, isDemoMode } = await import("@/lib/demo");
    expect(isPublicDemoStandalone()).toBe(true);
    expect(isDemoModeAllowed()).toBe(true);
    expect(await isDemoMode()).toBe(true);
  });

  it("keeps demo mode disabled in production when PUBLIC_DEMO_STANDALONE is not true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIC_DEMO_STANDALONE", "");
    vi.stubEnv("DEMO_MODE_ENABLED", "true");

    const { isPublicDemoStandalone, isDemoModeAllowed, isDemoMode } = await import("@/lib/demo");
    expect(isPublicDemoStandalone()).toBe(false);
    expect(isDemoModeAllowed()).toBe(false);
    expect(await isDemoMode()).toBe(false);
  });

  it("bypasses Supabase session checks in updateSession when PUBLIC_DEMO_STANDALONE=true", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("PUBLIC_DEMO_STANDALONE", "true");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");

    const { updateSession } = await import("@/lib/supabase/middleware");
    const request = new NextRequest("https://ashram.quantum-rishi.com/dashboard/students");
    const response = await updateSession(request, { "x-nonce": "demo-nonce" });

    expect(response.status).toBe(200);
    expect(response.headers.get("x-pathname")).toBe("/dashboard/students");
  });
});
