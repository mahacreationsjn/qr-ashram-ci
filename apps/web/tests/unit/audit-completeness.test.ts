// Audit log completeness — verify every server action file that performs mutations
// calls recordAudit(). This is a static structure test (AST-lite via grep).

import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import { join, relative } from "path";

const WEB_SRC = join(__dirname, "../../src");

function findActionFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...findActionFiles(full));
    } else if (entry === "actions.ts") {
      results.push(full);
    }
  }
  return results;
}

describe("Audit log completeness", () => {
  const actionFiles = findActionFiles(WEB_SRC);

  it("finds at least 5 server action files", () => {
    expect(actionFiles.length).toBeGreaterThanOrEqual(5);
  });

  for (const filePath of actionFiles) {
    const rel = relative(WEB_SRC, filePath);
    const content = readFileSync(filePath, "utf-8");

    // Only check files that contain "use server" — they are server action modules
    if (!content.includes('"use server"')) continue;

    // Skip public endpoints that are intentionally unauthenticated (e.g., signup)
    if (rel.includes("signup")) continue;

    // Skip read-only actions (no insert/update/delete/upsert calls)
    const hasMutation = /\.insert\(|\.update\(|\.delete\(|\.upsert\(|\.rpc\(/.test(content);
    if (!hasMutation) {
      // Read-only actions may still audit (e.g., analytics view), which is fine
      // but not required. Skip the mandatory check.
      continue;
    }

    it(`${rel} imports recordAudit`, () => {
      expect(content).toContain('import { recordAudit }');
    });

    it(`${rel} calls recordAudit at least once`, () => {
      const callCount = (content.match(/await recordAudit\(/g) || []).length;
      expect(callCount).toBeGreaterThanOrEqual(1);
    });

    it(`${rel} uses checkAccess for RBAC`, () => {
      expect(content).toContain("checkAccess");
    });
  }
});
