import { describe, expect, it } from "vitest";
import {
  buildCollapseKey,
  computeBackoffSeconds,
  isPermanentTokenError,
  readPayloadString,
  readPositiveInteger,
} from "../../../../scripts/delivery-worker-helpers";

describe("delivery-worker helpers", () => {
  it("builds a deterministic 64-char SHA-256 collapse key", () => {
    const key1 = buildCollapseKey({
      notificationRecipientId: "rec-1",
      eventType: "communication.sent",
      channel: "push",
    });
    const key2 = buildCollapseKey({
      notificationRecipientId: "rec-1",
      eventType: "communication.sent",
      channel: "push",
    });
    const key3 = buildCollapseKey({
      notificationRecipientId: "rec-2",
      eventType: "communication.sent",
      channel: "push",
    });

    expect(key1).toHaveLength(64);
    expect(key1).toMatch(/^[0-9a-f]{64}$/);
    expect(key1).toBe(key2);
    expect(key1).not.toBe(key3);
  });

  it("computes exponential backoff capped at maxBackoffSeconds", () => {
    expect(computeBackoffSeconds(1, 3600)).toBe(30);
    expect(computeBackoffSeconds(2, 3600)).toBe(60);
    expect(computeBackoffSeconds(3, 3600)).toBe(120);
    expect(computeBackoffSeconds(10, 300)).toBe(300);
  });

  it("classifies permanent FCM token errors vs transient errors", () => {
    expect(isPermanentTokenError("messaging/invalid-registration-token")).toBe(true);
    expect(isPermanentTokenError("messaging/registration-token-not-registered")).toBe(true);
    expect(isPermanentTokenError("messaging/invalid-argument")).toBe(true);
    expect(isPermanentTokenError("messaging/unavailable")).toBe(false);
    expect(isPermanentTokenError("messaging/internal-error")).toBe(false);
  });

  it("reads non-empty payload strings and validates positive integer env vars", () => {
    expect(readPayloadString({ title: "Fee Due" }, "title")).toBe("Fee Due");
    expect(readPayloadString({ title: "   " }, "title")).toBeNull();
    expect(readPayloadString({}, "title")).toBeNull();

    expect(readPositiveInteger("BATCH", 25, {})).toBe(25);
    expect(readPositiveInteger("BATCH", 25, { BATCH: "50" })).toBe(50);
    expect(() => readPositiveInteger("BATCH", 25, { BATCH: "0" })).toThrow(
      "BATCH must be a positive integer.",
    );
    expect(() => readPositiveInteger("BATCH", 25, { BATCH: "abc" })).toThrow(
      "BATCH must be a positive integer.",
    );
  });
});
