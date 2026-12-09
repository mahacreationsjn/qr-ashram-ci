const sensitiveKey = /phone|mobile|aadhaar|email|emergency_contact|contact/i;
// The look-arounds keep IDs intact: a digit run that touches a letter, digit, "_" or "-"
// (for example the all-digit last group of a UUID) is not treated as Aadhaar or phone.
const aadhaarPattern = /(?<![\w-])\d{4}[ -]?\d{4}[ -]?\d{4}(?![\w-])/g;
const mobileNumber = /(?<![\w+-])(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?![\w-])/g;

export function redactSensitive<T>(value: T): T {
  const copies = new WeakMap<object, object>();

  function copy(input: unknown): unknown {
    if (typeof input === "string") {
      return input.replace(aadhaarPattern, "[AADHAAR]").replace(mobileNumber, "[PHONE]");
    }
    if (input === null || typeof input !== "object") return input;

    const previous = copies.get(input);
    if (previous) return previous;

    const output = Array.isArray(input) ? new Array(input.length) : {};
    copies.set(input, output);
    const entries = input instanceof Error
      ? Object.entries({ message: input.message, name: input.name })
      : Object.entries(input);

    for (const [key, entry] of entries) {
      Object.defineProperty(output, key, {
        value: sensitiveKey.test(key) ? "[REDACTED]" : copy(entry),
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return output;
  }

  return copy(value) as T;
}
