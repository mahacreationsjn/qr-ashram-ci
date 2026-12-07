import { describe, expect, it } from "vitest";
import { getClientAddress, sanitizeRateLimitIdentifier } from "@/lib/request-rate-limit";

describe("request-rate-limit helpers", () => {
  it("sanitizes identifiers for storage keys", () => {
    expect(sanitizeRateLimitIdentifier(" Tenant A / User:1 ")).toBe("tenant-a-user:1");
  });

  it("uses the first forwarded IP when present", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.1, 10.0.0.1" });
    expect(getClientAddress(headers)).toBe("203.0.113.1");
  });

  it("falls back to other proxy headers", () => {
    const headers = new Headers({ "x-real-ip": "198.51.100.8" });
    expect(getClientAddress(headers)).toBe("198.51.100.8");
  });

  it("returns unknown when no address headers are present", () => {
    expect(getClientAddress(new Headers())).toBe("unknown");
  });
});
