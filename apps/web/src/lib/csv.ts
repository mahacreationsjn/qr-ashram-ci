// CSV helpers for exports.

/**
 * G5: neutralise text that a spreadsheet would run as a formula (=, +, -, @,
 * tab, carriage return at the start) by prefixing an apostrophe. Numbers are
 * left alone, so negative amounts stay numbers.
 */
export function escapeCsvValue(value: unknown): string {
  let str = String(value ?? "");
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (str.includes(",") || str.includes("\n") || str.includes("\r") || str.includes("\"")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
