-- Migration: DBA schema hardening — timestamps, triggers, and documentation
-- Date: 2026-04-04
-- Author: QR-Ashram DBA audit
-- Reversible: yes (all ADD COLUMN IF NOT EXISTS, DO $$ trigger existence checks, COMMENT)
-- Authority: DBA Audit — IB governance cycle

-- ═══════════════════════════════════════════════════════════════════════════
-- OVERVIEW
-- Findings from audit of all 41 migrations (20260314120000 → 20260328170000):
--   1. 7 tables missing created_at / updated_at timestamps
--   2. subscriptions.updated_at column present but no auto-trigger (fragile)
--   3. Nullable tenant_id in error_monitoring_logs undocumented
--   4. Billing-domain school_id column naming convention undocumented
--
-- All changes are non-destructive (ADD COLUMN IF NOT EXISTS with DEFAULT,
-- DO $$ existence-guarded CREATE TRIGGER, COMMENT ON).
--
-- Immutable tables intentionally omitted:
--   payments, billing_events, audit_log, fee_transactions, invoices,
--   billing_reconciliation_runs, billing_reconciliation_issues
--   (all have explicit no_update policies)
-- ═══════════════════════════════════════════════════════════════════════════


-- ═══════════════════════════════════════════════════════════════════════════
-- GROUP 1: Add created_at to insert-only junction / link tables
-- These tables track enrollment, assignment, and relationship events.
-- created_at records when the link was established; no updated_at needed
-- because update policies are absent — these rows are insert+delete only.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE class_students
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE class_teachers
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE communication_recipients
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE parent_student_links
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Backfill: existing rows receive now() from the DEFAULT clause above.
-- No explicit UPDATE needed — ADD COLUMN with DEFAULT backfills atomically.

COMMENT ON COLUMN class_students.created_at        IS 'Timestamp of class enrollment.';
COMMENT ON COLUMN class_teachers.created_at         IS 'Timestamp of class teaching assignment.';
COMMENT ON COLUMN communication_recipients.created_at IS 'Timestamp of recipient assignment to communication.';
COMMENT ON COLUMN parent_student_links.created_at   IS 'Timestamp of parent–student relationship establishment.';


-- ═══════════════════════════════════════════════════════════════════════════
-- GROUP 2: Add created_at, updated_at, and auto-trigger to mutable
--          extension and health tables.
-- These tables store editable profile / clinical data (UPDATE policies exist)
-- and require full timestamp tracking.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE staff_extensions
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE student_extensions
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

ALTER TABLE student_health_records
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Auto-triggers: reuse the update_updated_at() function from 20260314120100
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_staff_extensions_updated_at'
  ) THEN
    CREATE TRIGGER trg_staff_extensions_updated_at
      BEFORE UPDATE ON staff_extensions
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_student_extensions_updated_at'
  ) THEN
    CREATE TRIGGER trg_student_extensions_updated_at
      BEFORE UPDATE ON student_extensions
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_student_health_records_updated_at'
  ) THEN
    CREATE TRIGGER trg_student_health_records_updated_at
      BEFORE UPDATE ON student_health_records
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;

COMMENT ON COLUMN staff_extensions.created_at    IS 'Timestamp of extension record creation.';
COMMENT ON COLUMN staff_extensions.updated_at    IS 'Auto-updated by trg_staff_extensions_updated_at on any row change.';
COMMENT ON COLUMN student_extensions.created_at  IS 'Timestamp of extension record creation.';
COMMENT ON COLUMN student_extensions.updated_at  IS 'Auto-updated by trg_student_extensions_updated_at on any row change.';
COMMENT ON COLUMN student_health_records.created_at IS 'Timestamp of health record creation.';
COMMENT ON COLUMN student_health_records.updated_at IS 'Auto-updated by trg_student_health_records_updated_at on any row change.';


-- ═══════════════════════════════════════════════════════════════════════════
-- GROUP 3: Add missing updated_at auto-trigger to subscriptions
-- The subscriptions table has an updated_at column (since 20260316100000)
-- but relies on app code to manually set it. A trigger is required to prevent
-- stale values when updated via service-role functions (e.g., billing lifecycle).
-- ═══════════════════════════════════════════════════════════════════════════

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger WHERE tgname = 'trg_subscriptions_updated_at'
  ) THEN
    CREATE TRIGGER trg_subscriptions_updated_at
      BEFORE UPDATE ON subscriptions
      FOR EACH ROW EXECUTE FUNCTION update_updated_at();
  END IF;
END $$;

COMMENT ON COLUMN subscriptions.updated_at IS 'Auto-updated by trg_subscriptions_updated_at. App code must NOT manually set this field.';


-- ═══════════════════════════════════════════════════════════════════════════
-- GROUP 4: Documentation comments for intentional design decisions
-- These resolve ambiguity without schema changes.
-- ═══════════════════════════════════════════════════════════════════════════

-- 4a. Nullable tenant_id in error_monitoring_logs
COMMENT ON COLUMN error_monitoring_logs.tenant_id IS
  'Nullable by design: system-level errors (e.g., infrastructure faults) '
  'may have no tenant context. Always populate when a tenant ID is available '
  'in the calling context. Must not be treated as globally unique tenant scope.';

-- 4b. Billing-domain school_id column naming convention
--     All billing tables use school_id (FK to schools.id) rather than tenant_id
--     to maintain billing-domain isolation. These are functionally equivalent
--     but kept distinct to prevent accidental cross-domain joins.
COMMENT ON COLUMN subscriptions.school_id IS
  'Billing-domain tenant reference. Functionally equivalent to tenant_id in '
  'school-domain tables. References schools.id. Uses school_id by convention '
  'to maintain billing-domain isolation.';

COMMENT ON COLUMN payments.school_id IS
  'Billing-domain tenant reference. Functionally equivalent to tenant_id in '
  'school-domain tables. References schools.id.';

COMMENT ON COLUMN billing_events.school_id IS
  'Billing-domain tenant reference. Functionally equivalent to tenant_id in '
  'school-domain tables. References schools.id.';

COMMENT ON COLUMN billing_reconciliation_issues.school_id IS
  'Billing-domain tenant reference. Functionally equivalent to tenant_id in '
  'school-domain tables. References schools.id.';

COMMENT ON COLUMN system_alerts.school_id IS
  'Nullable: system-level alerts (e.g., platform-wide failures) may have no '
  'school context. Billing-domain tenant reference when populated. '
  'Uses school_id by convention consistent with billing-domain tables.';

COMMENT ON COLUMN invoices.school_id IS
  'Billing-domain tenant reference. Functionally equivalent to tenant_id in '
  'school-domain tables. References schools.id.';

-- 4c. system_alerts timestamp design intent
COMMENT ON TABLE system_alerts IS
  'Institutional alerting layer for actionable system integrity failures. '
  'Does not use a generic updated_at column; status transitions are tracked '
  'via acknowledged_at and resolved_at lifecycle columns instead. '
  'Writes are exclusively via SECURITY DEFINER functions (service-role bypass).';

-- 4d. Immutable-table design intent
COMMENT ON TABLE billing_events IS
  'Append-only billing event log. No updated_at by design; rows are immutable '
  'after insert. Update and delete policies explicitly blocked.';

COMMENT ON TABLE audit_log IS
  'Append-only audit trail. No updated_at by design; rows are immutable '
  'after insert. Update and delete policies explicitly blocked.';

COMMENT ON TABLE fee_transactions IS
  'Append-only fee transaction ledger. No updated_at by design; rows are '
  'immutable after insert. Update and delete policies explicitly blocked.';

COMMENT ON TABLE invoices IS
  'Append-only billing invoices. No updated_at by design; rows are immutable '
  'after server-side insert. Update and delete policies explicitly blocked.';

COMMENT ON TABLE billing_reconciliation_issues IS
  'Append-only reconciliation issue log. Managed exclusively by '
  'run_billing_reconciliation() via service-role bypass. '
  'No updated_at by design; rows are immutable after insert.';

-- 4e. Server-managed tables: INSERT via service-role bypass only
COMMENT ON TABLE billing_reconciliation_runs IS
  'Operator-scoped reconciliation run registry. No INSERT policy intentional: '
  'all writes are via run_billing_reconciliation() SECURITY DEFINER function '
  'which bypasses RLS. Direct insertion by authenticated users is blocked.';

COMMENT ON TABLE error_monitoring_logs IS
  'Platform error log. No INSERT policy intentional: all writes originate '
  'from server-side instrumentation using the service role (RLS bypass). '
  'Read access is scoped to platform_admin and the logged tenant.';

COMMENT ON TABLE request_rate_limits IS
  'Rate-limit counter registry. No INSERT/UPDATE policy intentional: all '
  'writes are via check_rate_limit() SECURITY DEFINER function (service-role '
  'bypass). No tenant_id as limits are scope-key based (cross-tenant global).';
