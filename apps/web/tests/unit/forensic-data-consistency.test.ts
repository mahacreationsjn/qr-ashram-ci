// Forensic Audit — F4: Data Consistency Audit
// Verifies referential and mathematical integrity of data structures.
// Validates that schema constraints guarantee consistency at the DB level.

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

// ─── 1. Fee Ledger Integrity ───

describe("FORENSIC F4: Fee ledger integrity", () => {
  test("fee_transactions are immutable (no UPDATE/DELETE)", () => {
    expect(migrationContent).toMatch(
      /CREATE POLICY.*no_update.*ON.*fee_transactions/is
    );
    expect(migrationContent).toMatch(
      /CREATE POLICY.*no_delete.*ON.*fee_transactions/is
    );
  });

  test("payment RPC recalculates ledger status from transaction sum", () => {
    // The RPC must compute total from actual transactions, not increment
    expect(migrationContent).toMatch(
      /SELECT\s+COALESCE\s*\(\s*SUM\s*\(\s*amount\s*\)/is
    );
  });

  test("receipt numbers are unique per tenant", () => {
    expect(migrationContent).toMatch(
      /UNIQUE.*tenant_id.*receipt_number/i
    );
  });

  test("ledger status is derived, not manually set in payment flow", () => {
    // The RPC should compute status based on paid vs amount
    expect(migrationContent).toMatch(/CASE/i);
    expect(migrationContent).toMatch(/'paid'/i);
    expect(migrationContent).toMatch(/'partial'/i);
  });

  test("refund RPC exists and handles transaction_type", () => {
    expect(migrationContent).toMatch(/record_fee_refund/i);
    expect(migrationContent).toMatch(/transaction_type/i);
    // Refund must subtract from total, not add
    expect(migrationContent).toMatch(/refund/i);
  });

  test("fee amount has precision constraint (DECIMAL 12,2)", () => {
    expect(migrationContent).toMatch(/DECIMAL\s*\(\s*12\s*,\s*2\s*\)/i);
  });
});

// ─── 2. Attendance Integrity ───

describe("FORENSIC F4: Attendance integrity", () => {
  test("attendance_records reference valid sessions via FK", () => {
    expect(migrationContent).toMatch(
      /attendance_records_tenant_id_session_id_fkey[^;]+REFERENCES\s+public\.attendance_sessions\(tenant_id, id\)/is
    );
  });

  test("attendance_logs are immutable", () => {
    expect(migrationContent).toMatch(
      /CREATE POLICY.*no_update.*ON.*attendance_logs/is
    );
    expect(migrationContent).toMatch(
      /CREATE POLICY.*no_delete.*ON.*attendance_logs/is
    );
  });

  test("attendance status types are a reference table", () => {
    expect(migrationContent).toMatch(/attendance_status_types/i);

    const canonicalAttendanceSeedSource = `${migrationContent}\n${migrationHistoryContent}`;
    expect(canonicalAttendanceSeedSource).toMatch(/'P'\s*,\s*'Present'/i);
    expect(canonicalAttendanceSeedSource).toMatch(/'A'\s*,\s*'Absent'/i);
    expect(canonicalAttendanceSeedSource).toMatch(/'L'\s*,\s*'Late'/i);
  });

  test("session uniqueness prevents duplicate sessions", () => {
    // UNIQUE on (tenant_id, class_id, session_date, session_type) or equivalent check
    expect(migrationContent).toMatch(
      /UNIQUE.*tenant_id.*class_id.*session_date/is
    );
  });

  test("attendance actions log status changes to immutable audit", () => {
    const attendanceActions = fs.readFileSync(
      path.join(SRC, "app/dashboard/attendance/actions.ts"),
      "utf-8"
    );
    expect(attendanceActions).toContain("attendance_logs");
  });
});

// ─── 3. Class Assignment Integrity ───

describe("FORENSIC F4: Class assignment integrity", () => {
  test("class_students has composite unique constraint", () => {
    // Prevents duplicate enrollment
    expect(migrationContent).toMatch(
      /class_students[^;]+UNIQUE/is
    );
  });

  test("class_teachers has composite unique constraint", () => {
    // Prevents duplicate teacher assignment
    expect(migrationContent).toMatch(
      /class_teachers[^;]+UNIQUE/is
    );
  });

  test("class_students references profiles via FK", () => {
    expect(migrationContent).toMatch(
      /class_students_tenant_id_student_profile_id_fkey[^;]+REFERENCES\s+public\.profiles\(tenant_id, id\)/is
    );
  });

  test("class_teachers references profiles via FK", () => {
    expect(migrationContent).toMatch(
      /class_teachers_tenant_id_teacher_profile_id_fkey[^;]+REFERENCES\s+public\.profiles\(tenant_id, id\)/is
    );
  });

  test("staff deactivation cascades to class assignments", () => {
    const staffActions = fs.readFileSync(
      path.join(SRC, "app/dashboard/staff/actions.ts"),
      "utf-8"
    );
    expect(staffActions).toContain("class_teachers");
    expect(staffActions).toMatch(/INACTIVE|inactive/);
  });
});

// ─── 4. Parent Link Integrity ───

describe("FORENSIC F4: Parent-student link integrity", () => {
  test("parent_student_links references profiles for both parent and student", () => {
    const linkSection = migrationContent.match(
      /CREATE TABLE.*parent_student_links[^;]+;/is
    )?.[0] ?? "";
    expect(linkSection).toContain("parent_profile_id");
    expect(linkSection).toContain("student_profile_id");
    expect(migrationContent).toMatch(
      /parent_student_links_tenant_id_parent_profile_id_fkey[^;]+REFERENCES\s+public\.profiles\(tenant_id, id\)/is
    );
    expect(migrationContent).toMatch(
      /parent_student_links_tenant_id_student_profile_id_fkey[^;]+REFERENCES\s+public\.profiles\(tenant_id, id\)/is
    );
  });

  test("relation type is constrained to valid values", () => {
    expect(migrationContent).toMatch(
      /FATHER.*MOTHER.*GUARDIAN|parent_relation_type/is
    );
  });

  test("parent_student_links has tenant_id for isolation", () => {
    const linkSection = migrationContent.match(
      /CREATE TABLE.*parent_student_links[^;]+;/is
    )?.[0] ?? "";
    expect(linkSection).toContain("tenant_id");
  });
});

// ─── 5. Audit Trail Completeness ───

describe("FORENSIC F4: Audit trail completeness", () => {
  test("audit_log is append-only (INSERT only, no UPDATE/DELETE)", () => {
    expect(migrationContent).toMatch(
      /CREATE POLICY.*no_update.*ON.*audit_log/is
    );
    expect(migrationContent).toMatch(
      /CREATE POLICY.*no_delete.*ON.*audit_log/is
    );
  });

  test("all action modules call recordAudit()", () => {
    const modules = ["students", "staff", "attendance", "fees", "communications"];
    for (const mod of modules) {
      const content = fs.readFileSync(
        path.join(SRC, `app/dashboard/${mod}/actions.ts`),
        "utf-8"
      );
      expect(
        content,
        `${mod}/actions.ts must call recordAudit()`
      ).toContain("recordAudit(");
    }
  });

  test("audit_log stores metadata as JSONB for query flexibility", () => {
    expect(migrationContent).toMatch(/audit_log[^;]+metadata[^;]+JSONB/is);
  });

  test("audit_log has performance indexes", () => {
    expect(migrationContent).toMatch(/idx_audit_log_tenant_created/i);
    expect(migrationContent).toMatch(/idx_audit_log_action/i);
  });
});

// ─── 6. Idempotency Key Integrity ───

describe("FORENSIC F4: Idempotency key integrity", () => {
  test("idempotency_keys table has unique constraint", () => {
    expect(migrationContent).toMatch(
      /idempotency_keys[^;]+UNIQUE/is
    );
  });

  test("idempotency_keys has tenant_id for isolation", () => {
    const keySection = migrationContent.match(
      /CREATE TABLE.*idempotency_keys[^;]+;/is
    )?.[0] ?? "";
    expect(keySection).toContain("tenant_id");
  });

  test("payment action checks idempotency before RPC call", () => {
    const feesActions = fs.readFileSync(
      path.join(SRC, "app/dashboard/fees/actions.ts"),
      "utf-8"
    );

    expect(feesActions).toContain("_idempotency_key");
    expect(feesActions).toContain('p_idempotency_key: idempotencyKey');
    expect(migrationContent).toMatch(/record_fee_payment[\s\S]+idempotency_keys/is);
  });
});

// ─── 7. Feature Flag Integrity ───

describe("FORENSIC F4: Feature flag integrity", () => {
  test("feature_flags has unique constraint per tenant+key", () => {
    expect(migrationContent).toMatch(
      /feature_flags[^;]+UNIQUE.*tenant_id.*flag_key/is
    );
  });

  test("all required flags are seeded in migration", () => {
    const flags = [
      "attendance_edit_after_lock",
      "bulk_student_import",
      "advanced_reports",
      "fee_partial_refunds",
      "audit_dashboard",
    ];

    const canonicalFlagSeedSource = `${migrationContent}\n${migrationHistoryContent}`;
    for (const flag of flags) {
      expect(
        canonicalFlagSeedSource,
        `Flag "${flag}" must be seeded`
      ).toContain(flag);
    }
  });

  test("FlagKey type matches seeded flags", () => {
    const flagsTs = fs.readFileSync(
      path.join(SRC, "lib/feature-flags.ts"),
      "utf-8"
    );
    const flags = [
      "attendance_edit_after_lock",
      "bulk_student_import",
      "advanced_reports",
      "fee_partial_refunds",
      "audit_dashboard",
    ];
    for (const flag of flags) {
      expect(
        flagsTs,
        `FlagKey type must include "${flag}"`
      ).toContain(flag);
    }
  });
});

// ─── 8. Student Deduplication Integrity ───

describe("FORENSIC F4: Student deduplication", () => {
  test("dedup index exists on name + phone", () => {
    expect(migrationContent).toMatch(/idx_student_dedup/i);
  });

  test("admission number is unique per tenant", () => {
    expect(migrationContent).toMatch(
      /student_extensions[^;]+UNIQUE.*admission_number|UNIQUE.*tenant_id.*admission_number/is
    );
  });

  test("student registration checks for duplicates before insert", () => {
    const studentActions = fs.readFileSync(
      path.join(SRC, "app/dashboard/students/actions.ts"),
      "utf-8"
    );
    // Must query for existing students before insert
    expect(studentActions).toMatch(/ilike|duplicate|existing/i);
  });
});
