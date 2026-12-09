import { describe, expect, it } from "vitest";
import { redactSensitive } from "@/lib/redact";

describe("redactSensitive", () => {
  it("redacts sensitive keys in nested objects and arrays without mutating the original", () => {
    const input = {
      Phone: "value",
      mobileNumber: "value",
      aadhaarLast4: "0123",
      email: "value",
      entries: [{ emergency_contact: "value", contactName: "value", role: "parent" }],
    };
    expect(redactSensitive(input)).toEqual({
      Phone: "[REDACTED]",
      mobileNumber: "[REDACTED]",
      aadhaarLast4: "[REDACTED]",
      email: "[REDACTED]",
      entries: [{ emergency_contact: "[REDACTED]", contactName: "[REDACTED]", role: "parent" }],
    });
    expect(input.entries[0].contactName).toBe("value");
  });

  it("replaces Aadhaar and Indian mobile numbers in strings", () => {
    expect(redactSensitive(["ID 1234-5678 9012", "ID 123456789012", "Call +91 98765-43210", "Call 9876543210"]))
      .toEqual(["ID [AADHAAR]", "ID [AADHAAR]", "Call [PHONE]", "Call [PHONE]"]);
  });

  it("preserves cycles in a deep copy", () => {
    const input: { phone: string; children: unknown[] } = { phone: "value", children: [] };
    input.children.push(input);
    const output = redactSensitive(input);
    expect(output).not.toBe(input);
    expect(output.children).not.toBe(input.children);
    expect(output.children[0]).toBe(output);
    expect(output.phone).toBe("[REDACTED]");
  });

  it("copies only error name and redacted message", () => {
    const error = Object.assign(new TypeError("Invalid ID 123456789012"), {
      code: "INVALID",
      cause: new Error("private"),
    });
    expect(redactSensitive(error)).toEqual({ name: "TypeError", message: "Invalid ID [AADHAAR]" });
  });
});

describe("redactSensitive keeps identifiers intact", () => {
  it("does not mangle UUIDs whose groups are all digits", () => {
    const ids = {
      studentId: "00000000-0000-0000-0000-000000000011",
      other: "3f2a1b9c-1d2e-4f50-8a6b-123456789012",
    };
    expect(redactSensitive(ids)).toEqual(ids);
  });

  it("still redacts Aadhaar and phone numbers in free text", () => {
    expect(redactSensitive("aadhaar 1234 5678 9012, aadhaar:123456789012, ph +91 98765 43210, 9876543210"))
      .toBe("aadhaar [AADHAAR], aadhaar:[AADHAAR], ph [PHONE], [PHONE]");
  });
});
