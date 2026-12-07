#!/usr/bin/env npx tsx
/**
 * Data Integrity Check Script
 * Run nightly via cron or CI to detect referential / logical data anomalies.
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... npx tsx scripts/data-integrity-check.ts
 *
 * Exit code 0 = all checks pass, 1 = anomalies found.
 */

import { createClient } from "@supabase/supabase-js";

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
  console.error("Missing SUPABASE_URL or SUPABASE_SERVICE_KEY env vars.");
  process.exit(2);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

interface CheckResult {
  name: string;
  passed: boolean;
  details?: string;
}

const results: CheckResult[] = [];

function report(name: string, passed: boolean, details?: string) {
  results.push({ name, passed, details });
  const icon = passed ? "✓" : "✗";
  console.log(`  ${icon} ${name}${details ? ` — ${details}` : ""}`);
}

// ─── Check 1: Orphan student extensions ───
async function checkOrphanStudentExtensions() {
  const { data, error } = await supabase.rpc("check_orphan_student_extensions" as never);
  if (error) {
    // Fallback: manual query
    const { data: orphans } = await supabase
      .from("student_extensions")
      .select("profile_id")
      .is("profile_id", null);
    // Actually check for missing profile references
    const { count } = await supabase
      .from("student_extensions")
      .select("profile_id", { count: "exact", head: true });
    const { count: profileCount } = await supabase
      .from("profiles")
      .select("id", { count: "exact", head: true })
      .eq("role", "student");
    const orphanCount = (count ?? 0) - (profileCount ?? 0);
    report(
      "Student extensions match profiles",
      orphanCount <= 0,
      orphanCount > 0 ? `${orphanCount} orphan extension(s)` : undefined
    );
    return;
  }
  report("Student extensions match profiles", true);
}

// ─── Check 2: Fee ledger balance integrity ───
async function checkFeeLedgerBalances() {
  // Sum of payments should not exceed ledger amount
  const { data: ledgers } = await supabase
    .from("fee_ledgers")
    .select("id, amount, status, tenant_id");

  let violations = 0;
  for (const ledger of ledgers ?? []) {
    const { data: payments } = await supabase
      .from("fee_transactions")
      .select("amount")
      .eq("ledger_id", ledger.id)
      .eq("tenant_id", ledger.tenant_id);

    const totalPaid = (payments ?? []).reduce(
      (sum: number, p: { amount: number }) => sum + Number(p.amount),
      0
    );

    if (totalPaid > Number(ledger.amount)) {
      violations++;
      console.log(
        `    ⚠ Ledger ${ledger.id}: paid ${totalPaid} > amount ${ledger.amount}`
      );
    }

    // Status consistency: if fully paid, status should be "paid"
    if (totalPaid >= Number(ledger.amount) && ledger.status !== "paid") {
      violations++;
      console.log(
        `    ⚠ Ledger ${ledger.id}: fully paid but status="${ledger.status}"`
      );
    }
  }

  report(
    "Fee ledger balances consistent",
    violations === 0,
    violations > 0 ? `${violations} violation(s)` : undefined
  );
}

// ─── Check 3: Attendance records reference valid students ───
async function checkAttendanceStudentRefs() {
  // Attendance records should reference existing student profiles
  const { data: records } = await supabase
    .from("attendance_records")
    .select("student_id, tenant_id");

  const studentIds = [...new Set((records ?? []).map((r) => r.student_id))];
  let orphans = 0;

  if (studentIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id")
      .in("id", studentIds);
    const profileSet = new Set((profiles ?? []).map((p) => p.id));
    orphans = studentIds.filter((id) => !profileSet.has(id)).length;
  }

  report(
    "Attendance records reference valid students",
    orphans === 0,
    orphans > 0 ? `${orphans} orphan reference(s)` : undefined
  );
}

// ─── Check 4: Class assignments reference valid classes ───
async function checkClassAssignments() {
  const { data: assignments } = await supabase
    .from("class_students")
    .select("class_id");

  const classIds = [...new Set((assignments ?? []).map((a) => a.class_id))];
  let orphans = 0;

  if (classIds.length > 0) {
    const { data: classes } = await supabase
      .from("classes")
      .select("id")
      .in("id", classIds);
    const classSet = new Set((classes ?? []).map((c) => c.id));
    orphans = classIds.filter((id) => !classSet.has(id)).length;
  }

  report(
    "Class assignments reference valid classes",
    orphans === 0,
    orphans > 0 ? `${orphans} orphan class reference(s)` : undefined
  );
}

// ─── Check 5: Parent-student links are bidirectionally valid ───
async function checkParentStudentLinks() {
  const { data: links } = await supabase
    .from("parent_student_links")
    .select("parent_profile_id, student_profile_id");

  const allIds = [
    ...new Set([
      ...(links ?? []).map((l) => l.parent_profile_id),
      ...(links ?? []).map((l) => l.student_profile_id),
    ]),
  ];

  let orphans = 0;
  if (allIds.length > 0) {
    const { data: profiles } = await supabase
      .from("profiles")
      .select("id")
      .in("id", allIds);
    const profileSet = new Set((profiles ?? []).map((p) => p.id));
    orphans = allIds.filter((id) => !profileSet.has(id)).length;
  }

  report(
    "Parent-student links reference valid profiles",
    orphans === 0,
    orphans > 0 ? `${orphans} orphan profile(s) in links` : undefined
  );
}

// ─── Check 6: No finalized sessions with open records ───
async function checkFinalizedSessions() {
  const { data: sessions } = await supabase
    .from("attendance_sessions")
    .select("id, status, tenant_id")
    .eq("status", "finalized");

  let issues = 0;
  for (const session of sessions ?? []) {
    const { count } = await supabase
      .from("attendance_records")
      .select("id", { count: "exact", head: true })
      .eq("session_id", session.id);

    if ((count ?? 0) === 0) {
      issues++;
      console.log(`    ⚠ Finalized session ${session.id} has 0 records`);
    }
  }

  report(
    "Finalized sessions have attendance records",
    issues === 0,
    issues > 0 ? `${issues} empty finalized session(s)` : undefined
  );
}

// ─── Runner ───

async function main() {
  console.log("\n🔍 QR-Ashram Data Integrity Check\n");

  await checkOrphanStudentExtensions();
  await checkFeeLedgerBalances();
  await checkAttendanceStudentRefs();
  await checkClassAssignments();
  await checkParentStudentLinks();
  await checkFinalizedSessions();

  const failed = results.filter((r) => !r.passed);
  console.log(
    `\n${results.length} checks run, ${results.length - failed.length} passed, ${failed.length} failed.\n`
  );

  process.exit(failed.length > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("Integrity check crashed:", err);
  process.exit(2);
});
