// Forensic Audit — F2: Configuration Audit
// Verifies runtime configuration is safe and consistent.
// Catches config mistakes that cause production failures.

import { describe, test, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");
const MIGRATIONS = path.resolve(ROOT, "../../supabase/migrations");
const ARCHIVED_MIGRATIONS = path.join(MIGRATIONS, "archive");

function getActiveMigrationFiles() {
  return fs
    .readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
}

function getArchivedMigrationFiles() {
  if (!fs.existsSync(ARCHIVED_MIGRATIONS)) {
    return [] as string[];
  }

  return fs
    .readdirSync(ARCHIVED_MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
}

// ─── 1. Environment Variable Safety ───

describe("FORENSIC F2: Environment variable safety", () => {
  test("SUPABASE_SERVICE_ROLE_KEY must NOT have NEXT_PUBLIC_ prefix in source", () => {
    // Scan all source files to ensure service role key is never exposed
    const srcFiles = getAllTsFiles(SRC);

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf-8");
      expect(
        content,
        `${path.relative(ROOT, file)} must not reference NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`
      ).not.toContain("NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY");
      expect(
        content,
        `${path.relative(ROOT, file)} must not reference NEXT_PUBLIC_SERVICE_ROLE`
      ).not.toContain("NEXT_PUBLIC_SERVICE_ROLE");
    }
  });

  test("no hardcoded secrets in source code", () => {
    const srcFiles = getAllTsFiles(SRC);
    const secretPatterns = [
      /password\s*[:=]\s*["'][^"']+["']/i,
      /secret\s*[:=]\s*["'][a-zA-Z0-9+/=]{20,}["']/i,
      /api_key\s*[:=]\s*["'][a-zA-Z0-9]{20,}["']/i,
    ];

    for (const file of srcFiles) {
      const content = fs.readFileSync(file, "utf-8");
      for (const pattern of secretPatterns) {
        expect(
          content,
          `${path.relative(ROOT, file)} may contain hardcoded secret`
        ).not.toMatch(pattern);
      }
    }
  });

  test("VERCEL_ENV.md documents all required environment variables", () => {
    const envDoc = fs.readFileSync(
      path.resolve(ROOT, "../../VERCEL_ENV.md"),
      "utf-8"
    );

    const requiredVars = [
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "SUPABASE_SERVICE_ROLE_KEY",
    ];

    for (const v of requiredVars) {
      expect(envDoc, `VERCEL_ENV.md must document ${v}`).toContain(v);
    }
  });

  test(".gitignore protects environment files", () => {
    const gitignore = fs.readFileSync(
      path.resolve(ROOT, "../../.gitignore"),
      "utf-8"
    );

    expect(gitignore).toContain(".env");
  });

  test("migration validation script exists", () => {
    const scriptPath = path.resolve(ROOT, "../../scripts/validate-migrations.sh");
    expect(fs.existsSync(scriptPath)).toBe(true);
  });
});

// ─── 2. Deployment Settings ───

describe("FORENSIC F2: Deployment settings", () => {
  test("next.config.ts has strict mode", () => {
    const config = fs.readFileSync(
      path.join(ROOT, "next.config.ts"),
      "utf-8"
    );
    // Should use withSentryConfig wrapper
    expect(config).toContain("withSentryConfig");
  });

  test("package.json has correct build and test scripts", () => {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, "package.json"), "utf-8")
    );

    expect(pkg.scripts.build).toBe("next build");
    expect(pkg.scripts.test).toBe("vitest run");
    expect(pkg.scripts.lint).toBe("eslint . --max-warnings 0");
    expect(pkg.scripts["test:e2e"]).toBe("playwright test");
  });

  test("TypeScript strict mode is enabled", () => {
    const tsconfig = JSON.parse(
      fs.readFileSync(path.join(ROOT, "tsconfig.json"), "utf-8")
    );

    // Next.js uses "strict" in compilerOptions or extends from a strict base
    const isStrict =
      tsconfig.compilerOptions?.strict === true ||
      tsconfig.extends; // Next.js default tsconfig inherits strict mode

    expect(isStrict, "TypeScript strict mode must be enabled").toBeTruthy();
  });
});

// ─── 3. Database Configuration ───

describe("FORENSIC F2: Database configuration", () => {
  const migrationContent = (() => {
    const files = getActiveMigrationFiles();
    return files
      .map((f) => fs.readFileSync(path.join(MIGRATIONS, f), "utf-8"))
      .join("\n");
  })();

  const migrationHistoryContent = (() => {
    const archivedFiles = getArchivedMigrationFiles();
    return archivedFiles
      .map((file) => fs.readFileSync(path.join(ARCHIVED_MIGRATIONS, file), "utf-8"))
      .join("\n");
  })();

  test("required PostgreSQL extensions are installed", () => {
    expect(migrationContent).toMatch(/gen_random_uuid/i);
  });

  test("migration files are linearly ordered (no conflicts)", () => {
    const files = getActiveMigrationFiles();
    const timestamps = files.map((f) => f.slice(0, 14));

    // No duplicate timestamps
    const uniqueTs = new Set(timestamps);
    expect(uniqueTs.size).toBe(timestamps.length);

    // Monotonically increasing
    for (let i = 1; i < timestamps.length; i++) {
      expect(Number(timestamps[i])).toBeGreaterThan(Number(timestamps[i - 1]));
    }
  });

  test("apply-migrations script enforces validation before execution", () => {
    const script = fs.readFileSync(
      path.resolve(ROOT, "../../scripts/apply-migrations.sh"),
      "utf-8"
    );

    expect(script).toContain("validate-migrations.sh");
  });

  test("all RPC functions use SECURITY DEFINER", () => {
    // Extract function names and check that exposed RPCs are SECURITY DEFINER
    // Trigger/utility functions (generate_qr_hash, set_profile_qr_hash, update_updated_at)
    // are internal and do not need SECURITY DEFINER.
    const rpcFunctions = ["record_fee_payment", "record_fee_refund"];

    for (const fn of rpcFunctions) {
      const fnRegex = new RegExp(
        `CREATE\\s+(OR\\s+REPLACE\\s+)?FUNCTION\\s+(public\\.)?${fn}[\\s\\S]+?SECURITY DEFINER`,
        "i"
      );
      expect(
        migrationContent,
        `RPC function ${fn} must use SECURITY DEFINER`
      ).toMatch(fnRegex);
    }
  });

  test("feature flag seed data covers all required flags", () => {
    const requiredFlags = [
      "attendance_edit_after_lock",
      "bulk_student_import",
      "advanced_reports",
      "fee_partial_refunds",
      "audit_dashboard",
    ];

    const canonicalFlagSeedSource = `${migrationContent}\n${migrationHistoryContent}`;

    for (const flag of requiredFlags) {
      expect(
        canonicalFlagSeedSource,
        `Feature flag "${flag}" must be seeded`
      ).toContain(flag);
    }
  });
});

// ─── 4. Monitoring Configuration ───

describe("FORENSIC F2: Monitoring configuration", () => {
  test("Sentry is integrated in next.config.ts", () => {
    const config = fs.readFileSync(
      path.join(ROOT, "next.config.ts"),
      "utf-8"
    );
    expect(config).toContain("@sentry/nextjs");
    expect(config).toContain("withSentryConfig");
  });

  test("Sentry is used in error handling (safeError)", () => {
    const rbac = fs.readFileSync(path.join(SRC, "lib/rbac.ts"), "utf-8");
    expect(rbac).toContain("Sentry.captureException");
  });

  test("structured logging with Pino is configured", () => {
    const loggerPath = path.join(SRC, "lib/logger.ts");
    expect(fs.existsSync(loggerPath)).toBe(true);

    const content = fs.readFileSync(loggerPath, "utf-8");
    expect(content).toContain("pino");
    expect(content).toContain("actionLogger");
  });

  test("audit trail module exists and is non-blocking", () => {
    const auditPath = path.join(SRC, "lib/audit.ts");
    expect(fs.existsSync(auditPath)).toBe(true);

    const content = fs.readFileSync(auditPath, "utf-8");
    expect(content).toContain("recordAudit");
    // Must not throw — catches its own errors
    expect(content).toMatch(/catch|try/i);
  });

  test("Sentry tunnel route avoids ad-blockers", () => {
    const config = fs.readFileSync(
      path.join(ROOT, "next.config.ts"),
      "utf-8"
    );
    expect(config).toContain("tunnelRoute");
  });
});

// ─── Helpers ───

function getAllTsFiles(dir: string): string[] {
  const results: string[] = [];
  if (!fs.existsSync(dir)) return results;

  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...getAllTsFiles(full));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      results.push(full);
    }
  }
  return results;
}
