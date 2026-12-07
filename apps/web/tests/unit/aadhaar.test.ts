import { describe, expect, it } from "vitest";
import { z } from "zod";
import { maskAadhaarLast4 } from "@/lib/aadhaar";
import { registerStudentStep1Schema, parseFormData, updateStudentSchema } from "@/lib/validation";

const last4Schema = registerStudentStep1Schema.shape.aadhaarLast4;

describe("Aadhaar last four digits", () => {
  it("masks exactly four digits and preserves leading zeroes", () => {
    expect(maskAadhaarLast4("0123")).toBe("XXXX XXXX 0123");
  });

  it.each([null, undefined, "", "123", "12345", "123456789012", "123a"])("does not mask %s", (value) => {
    expect(maskAadhaarLast4(value)).toBeNull();
  });

  it("accepts an omitted or empty field and preserves a valid value", () => {
    expect(last4Schema.parse(undefined)).toBeUndefined();
    expect(last4Schema.parse("")).toBeUndefined();
    expect(last4Schema.parse("0123")).toBe("0123");
  });

  it.each([
    ["123456789012", "Enter only the last 4 digits of Aadhaar."],
    ["1234 5678-9012", "Enter only the last 4 digits of Aadhaar."],
    ["123", "Aadhaar: enter exactly 4 digits."],
    [" 1234", "Aadhaar: enter exactly 4 digits."],
  ])("rejects %s with the expected message", (value, message) => {
    expect(last4Schema.safeParse(value).error?.issues[0].message).toBe(message);
  });

  it("parses the removal checkbox as an optional boolean", () => {
    const form = new FormData();
    const schema = z.object({ clearAadhaar: updateStudentSchema.shape.clearAadhaar });
    expect(parseFormData(schema, form)).toEqual({ success: true, data: {} });
    form.set("clearAadhaar", "on");
    expect(parseFormData(schema, form)).toEqual({ success: true, data: { clearAadhaar: true } });
  });
});
