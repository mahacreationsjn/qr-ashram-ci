import { describe, expect, it, vi } from "vitest";
import { isFeatureEnabled } from "@/lib/feature-flags";

const { readFlag } = vi.hoisted(() => ({ readFlag: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          eq: () => ({ single: readFlag }),
        }),
      }),
    }),
  }),
}));

describe("feature flag freshness", () => {
  it("reads a toggle on the next check, within the 60 second limit", async () => {
    readFlag
      .mockResolvedValueOnce({ data: { enabled: false } })
      .mockResolvedValueOnce({ data: { enabled: true } });
    expect(await isFeatureEnabled("school-a", "advanced_reports")).toBe(false);
    expect(await isFeatureEnabled("school-a", "advanced_reports")).toBe(true);
  });
});
