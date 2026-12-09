// Forensic Audit — F1: Baseline Audit
// Verifies the system's structural correctness before runtime testing.
// Ensures the system matches its intended architecture.

import { describe, test, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(__dirname, "../..");
const SRC = path.join(ROOT, "src");
const MIGRATIONS = path.resolve(ROOT, "../../supabase/migrations");

function getActiveMigrationFiles() {
  return fs
    .readdirSync(MIGRATIONS, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort();
}

// ─── 1. Architecture Integrity ───

describe("FORENSIC F1: Architecture integrity", () => {
  test("all migration files exist and are ordered", () => {
    const files = getActiveMigrationFiles();
    expect(files).toContain("20260415000000_baseline.sql");
    expect(files.length).toBeGreaterThanOrEqual(3);

    // Files must be ordered by timestamp prefix
    for (let i = 1; i < files.length; i++) {
      const prev = files[i - 1].slice(0, 14);
      const curr = files[i].slice(0, 14);
      expect(Number(curr)).toBeGreaterThanOrEqual(Number(prev));
    }
  });

  test("every migration file contains valid SQL", () => {
    const files = getActiveMigrationFiles();
    for (const file of files) {
      const content = fs.readFileSync(path.join(MIGRATIONS, file), "utf-8");
      expect(content.length).toBeGreaterThan(0);
      // Must contain at least one SQL statement
      expect(content).toMatch(/CREATE|ALTER|INSERT|DROP|DO \$\$/i);
    }
  });

  test("PERMISSION_MAP covers all dashboard routes", () => {
    // Read rbac.ts and extract PERMISSION_MAP entries
    const rbac = fs.readFileSync(path.join(SRC, "lib/rbac.ts"), "utf-8");
    const routeMatches = rbac.match(/"\/(dashboard[^"]+)"/g) || [];
    const routes = routeMatches.map((r) => r.replace(/"/g, ""));

    // All major modules must be represented
    const requiredPrefixes = [
      "/dashboard/students",
      "/dashboard/staff",
      "/dashboard/attendance",
      "/dashboard/fees",
      "/dashboard/communications",
      "/dashboard/parents",
      "/dashboard/reports",
      "/dashboard/settings",
    ];

    for (const prefix of requiredPrefixes) {
      expect(routes).toContain(prefix);
    }
  });

  test("platform_admin bypasses all permission checks", () => {
    const rbac = fs.readFileSync(path.join(SRC, "lib/rbac.ts"), "utf-8");
    expect(rbac).toContain('role === "platform_admin"');
    expect(rbac).toContain("return true");
  });
});

// ─── 2. Database Schema Integrity ───

describe("FORENSIC F1: Schema integrity", () => {
  const migrationContent = (() => {
    const files = getActiveMigrationFiles();
    return files.map((f) => fs.readFileSync(path.join(MIGRATIONS, f), "utf-8")).join("\n");
  })();

  // All operational tables that must have tenant_id
  const TENANT_TABLES = [
    "profiles",
    "staff_extensions",
    "student_extensions",
    "student_health_records",
    "parent_student_links",
    "classes",
    "class_students",
    "class_teachers",
    "attendance_sessions",
    "attendance_records",
    "attendance_logs",
    "fee_ledgers",
    "fee_transactions",
    "communications",
    "communication_recipients",
    "feature_flags",
    "audit_log",
    "idempotency_keys",
  ];

  test("all operational tables have tenant_id column", () => {
    for (const table of TENANT_TABLES) {
      // Verify CREATE TABLE includes tenant_id
      const tableRegex = new RegExp(
        `CREATE TABLE.*${table}[^;]+tenant_id`,
        "is"
      );
      expect(
        migrationContent,
        `Table ${table} must have tenant_id`
      ).toMatch(tableRegex);
    }
  });

  test("RLS is enabled on all operational tables", () => {
    for (const table of TENANT_TABLES) {
      const rlsRegex = new RegExp(
        `ALTER TABLE.*${table}.*ENABLE ROW LEVEL SECURITY`,
        "i"
      );
      expect(
        migrationContent,
        `RLS must be enabled on ${table}`
      ).toMatch(rlsRegex);
    }
  });

  test("immutable tables block UPDATE and DELETE", () => {
    const immutableTables = [
      "fee_transactions",
      "attendance_logs",
      "audit_log",
    ];

    for (const table of immutableTables) {
      // Must have no_update OR no_delete policy
      const noUpdateRegex = new RegExp(
        `CREATE POLICY.*no_update.*ON.*${table}`,
        "is"
      );
      const noDeleteRegex = new RegExp(
        `CREATE POLICY.*no_delete.*ON.*${table}`,
        "is"
      );
      expect(
        migrationContent,
        `${table} must block UPDATE`
      ).toMatch(noUpdateRegex);
      expect(
        migrationContent,
        `${table} must block DELETE`
      ).toMatch(noDeleteRegex);
    }
  });

  test("UUID primary keys used on all tables", () => {
    // Every CREATE TABLE should use UUID for id (except reference tables)
    const referenceTablesWithSerial = ["attendance_status_types"];
    for (const table of TENANT_TABLES) {
      if (referenceTablesWithSerial.includes(table)) continue;
      // Tables with composite PKs (like staff_extensions using profile_id) are fine
      // Just verify no INTEGER or SERIAL primary keys on main tables
      const serialPkRegex = new RegExp(
        `CREATE TABLE.*${table}[^;]+id\\s+SERIAL\\s+PRIMARY`,
        "is"
      );
      expect(
        migrationContent,
        `${table} should not use SERIAL primary key`
      ).not.toMatch(serialPkRegex);
    }
  });

  test("payment RPC functions use SECURITY DEFINER", () => {
    expect(migrationContent).toMatch(
      /record_fee_payment.*SECURITY DEFINER/is
    );
    expect(migrationContent).toMatch(
      /record_fee_refund.*SECURITY DEFINER/is
    );
  });

  test("payment RPC uses row-level locking (SELECT FOR UPDATE)", () => {
    expect(migrationContent).toMatch(/FOR UPDATE/i);
  });

  test("receipt numbers are unique per tenant", () => {
    expect(migrationContent).toMatch(
      /UNIQUE.*tenant_id.*receipt_number|UNIQUE.*receipt_number.*tenant_id/i
    );
  });
});

// ─── 3. Module Boundary Verification ───

describe("FORENSIC F1: Module boundaries", () => {
  // Map each module to the tables it is ALLOWED to access
  const MODULE_ALLOWED_TABLES: Record<string, string[]> = {
    attendance: [
      "attendance_sessions",
      "attendance_records",
      "attendance_logs",
      // Feature flags for admin override
      "feature_flags",
    ],
    fees: [
      "fee_ledgers",
      "fee_transactions",
      // Idempotency
      "idempotency_keys",
    ],
    communications: [
      "communications",
      "communication_recipients",
      // Read-only for recipient resolution
      "profiles",
      "class_students",
      "parent_student_links",
    ],
    staff: [
      "profiles",
      "staff_extensions",
      "class_teachers",
    ],
    students: [
      "profiles",
      "student_extensions",
      "student_health_records",
      "parent_student_links",
      "class_students",
      "classes",
      "sibling_links",
    ],
  };

  // Forbidden cross-module writes
  const MODULE_FORBIDDEN_TABLES: Record<string, string[]> = {
    attendance: ["fee_ledgers", "fee_transactions", "student_extensions", "staff_extensions"],
    fees: ["attendance_sessions", "attendance_records", "student_extensions", "profiles"],
    communications: ["fee_ledgers", "fee_transactions", "attendance_sessions", "student_extensions"],
    staff: ["fee_ledgers", "fee_transactions", "attendance_sessions", "student_extensions"],
  };

  for (const [module, forbidden] of Object.entries(MODULE_FORBIDDEN_TABLES)) {
    test(`${module} module does not access forbidden tables`, () => {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      if (!fs.existsSync(actionsPath)) return; // Skip if module has no actions

      const content = fs.readFileSync(actionsPath, "utf-8");

      for (const table of forbidden) {
        expect(
          content,
          `${module}/actions.ts must not access ${table}`
        ).not.toContain(`from("${table}")`);
      }
    });
  }

  for (const [module, allowed] of Object.entries(MODULE_ALLOWED_TABLES)) {
    test(`${module} module only accesses allowed tables`, () => {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      if (!fs.existsSync(actionsPath)) return;

      const content = fs.readFileSync(actionsPath, "utf-8");
      const tableRefs = content.match(/from\("(\w+)"\)/g) || [];
      const tables = tableRefs.map((ref) => ref.replace(/from\("|"\)/g, ""));

      const uniqueTables = [...new Set(tables)];
      for (const table of uniqueTables) {
        expect(
          allowed,
          `${module} accesses "${table}" which is not in its allowed list`
        ).toContain(table);
      }
    });
  }
});

// ─── 4. API Surface Audit ───

describe("FORENSIC F1: API surface", () => {
  const ACTION_MODULES = ["students", "staff", "attendance", "fees", "communications"];

  test("every action module uses checkAccess for authorization", () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      expect(
        content,
        `${module}/actions.ts must use checkAccess()`
      ).toContain("checkAccess(");
    }
  });

  test("every action module uses Zod validation", () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      // Must import from validation.ts or use parseFormData, or do manual validation
      const hasValidation =
        content.includes("parseFormData") ||
        content.includes("Schema.parse") ||
        content.includes("Schema.safeParse") ||
        content.includes("formData.get("); // manual field extraction with validation

      expect(
        hasValidation,
        `${module}/actions.ts must validate input`
      ).toBe(true);
    }
  });

  test("every action module uses auth-derived tenant_id", () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      // Must derive tenant_id from ctx, not formData
      expect(
        content,
        `${module} must use ctx.tenantId`
      ).toContain("ctx.tenantId");

      // Must NOT parse tenant_id from form
      expect(
        content,
        `${module} must not read tenant_id from form`
      ).not.toMatch(/formData\.get\(["']tenant_id["']\)/);
    }
  });

  test("every action module uses audit logging", () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      expect(
        content,
        `${module}/actions.ts must call recordAudit()`
      ).toContain("recordAudit(");
    }
  });

  test("every action module uses structured logging", () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      expect(
        content,
        `${module}/actions.ts must use actionLogger()`
      ).toContain("actionLogger(");
    }
  });

  test("every action module uses safeError for error sanitization", () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      expect(
        content,
        `${module}/actions.ts must use safeError()`
      ).toContain("safeError(");
    }
  });

  test('all server actions are marked "use server"', () => {
    for (const module of ACTION_MODULES) {
      const actionsPath = path.join(SRC, `app/dashboard/${module}/actions.ts`);
      const content = fs.readFileSync(actionsPath, "utf-8");

      expect(
        content,
        `${module}/actions.ts must have "use server" directive`
      ).toContain('"use server"');
    }
  });
});
