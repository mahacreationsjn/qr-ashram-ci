-- Migration: Fix RLS policies for GoTrue JWT structure
-- Date: 2026-03-15
-- Author: QR-Ashram DevOps
-- Reason: GoTrue stores tenant_id and role inside app_metadata,
--         but RLS policies read from top-level jwt() claims.
--         This migration creates helper functions and updates all policies.

BEGIN;

-- ═══ Helper functions ═══

CREATE OR REPLACE FUNCTION public.requesting_tenant_id()
RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    (auth.jwt() -> 'app_metadata' ->> 'tenant_id')::uuid,
    (auth.jwt() ->> 'tenant_id')::uuid
  );
$$;

CREATE OR REPLACE FUNCTION public.requesting_user_role()
RETURNS text LANGUAGE sql STABLE AS $$
  SELECT COALESCE(
    auth.jwt() -> 'app_metadata' ->> 'role',
    auth.jwt() ->> 'role'
  );
$$;

-- ═══ Policy updates ═══

DROP POLICY IF EXISTS "platform_admin_all" ON attendance_logs;
CREATE POLICY "platform_admin_all" ON attendance_logs
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_select" ON attendance_logs;
CREATE POLICY "tenant_admin_select" ON attendance_logs
  FOR SELECT
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));

DROP POLICY IF EXISTS "tenant_teacher_insert" ON attendance_logs;
CREATE POLICY "tenant_teacher_insert" ON attendance_logs
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "platform_admin_all" ON attendance_records;
CREATE POLICY "platform_admin_all" ON attendance_records
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_isolation_select" ON attendance_records;
CREATE POLICY "tenant_isolation_select" ON attendance_records
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "tenant_teacher_insert" ON attendance_records;
CREATE POLICY "tenant_teacher_insert" ON attendance_records
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_teacher_update" ON attendance_records;
CREATE POLICY "tenant_teacher_update" ON attendance_records
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "platform_admin_all" ON attendance_sessions;
CREATE POLICY "platform_admin_all" ON attendance_sessions
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_isolation_select" ON attendance_sessions;
CREATE POLICY "tenant_isolation_select" ON attendance_sessions
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "tenant_teacher_insert" ON attendance_sessions;
CREATE POLICY "tenant_teacher_insert" ON attendance_sessions
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_teacher_update" ON attendance_sessions;
CREATE POLICY "tenant_teacher_update" ON attendance_sessions
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "platform_admin_all" ON audit_log;
CREATE POLICY "platform_admin_all" ON audit_log
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_select" ON audit_log;
CREATE POLICY "tenant_admin_select" ON audit_log
  FOR SELECT
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = 'school_admin'::text)));

DROP POLICY IF EXISTS "tenant_insert" ON audit_log;
CREATE POLICY "tenant_insert" ON audit_log
  FOR INSERT
  WITH CHECK ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON class_students;
CREATE POLICY "platform_admin_all" ON class_students
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON class_students;
CREATE POLICY "tenant_admin_insert" ON class_students
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON class_students;
CREATE POLICY "tenant_isolation_select" ON class_students
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON class_teachers;
CREATE POLICY "platform_admin_all" ON class_teachers
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON class_teachers;
CREATE POLICY "tenant_admin_insert" ON class_teachers
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON class_teachers;
CREATE POLICY "tenant_isolation_select" ON class_teachers
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON classes;
CREATE POLICY "platform_admin_all" ON classes
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON classes;
CREATE POLICY "tenant_admin_insert" ON classes
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_update" ON classes;
CREATE POLICY "tenant_admin_update" ON classes
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON classes;
CREATE POLICY "tenant_isolation_select" ON classes
  FOR SELECT
  USING (((tenant_id = requesting_tenant_id()) AND (deleted_at IS NULL)));

DROP POLICY IF EXISTS "platform_admin_all" ON communication_recipients;
CREATE POLICY "platform_admin_all" ON communication_recipients
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON communication_recipients;
CREATE POLICY "tenant_admin_insert" ON communication_recipients
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON communication_recipients;
CREATE POLICY "tenant_isolation_select" ON communication_recipients
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON communications;
CREATE POLICY "platform_admin_all" ON communications
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON communications;
CREATE POLICY "tenant_admin_insert" ON communications
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON communications;
CREATE POLICY "tenant_isolation_select" ON communications
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON feature_flags;
CREATE POLICY "platform_admin_all" ON feature_flags
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_manage" ON feature_flags;
CREATE POLICY "tenant_admin_manage" ON feature_flags
  FOR ALL
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON feature_flags;
CREATE POLICY "tenant_isolation_select" ON feature_flags
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON fee_ledgers;
CREATE POLICY "platform_admin_all" ON fee_ledgers
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON fee_ledgers;
CREATE POLICY "tenant_admin_insert" ON fee_ledgers
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_update" ON fee_ledgers;
CREATE POLICY "tenant_admin_update" ON fee_ledgers
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON fee_ledgers;
CREATE POLICY "tenant_isolation_select" ON fee_ledgers
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON fee_transactions;
CREATE POLICY "platform_admin_all" ON fee_transactions
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON fee_transactions;
CREATE POLICY "tenant_admin_insert" ON fee_transactions
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_select" ON fee_transactions;
CREATE POLICY "tenant_admin_select" ON fee_transactions
  FOR SELECT
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));

DROP POLICY IF EXISTS "platform_admin_all" ON idempotency_keys;
CREATE POLICY "platform_admin_all" ON idempotency_keys
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_insert" ON idempotency_keys;
CREATE POLICY "tenant_insert" ON idempotency_keys
  FOR INSERT
  WITH CHECK ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "tenant_select" ON idempotency_keys;
CREATE POLICY "tenant_select" ON idempotency_keys
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON parent_student_links;
CREATE POLICY "platform_admin_all" ON parent_student_links
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON parent_student_links;
CREATE POLICY "tenant_admin_insert" ON parent_student_links
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON parent_student_links;
CREATE POLICY "tenant_isolation_select" ON parent_student_links
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON profiles;
CREATE POLICY "platform_admin_all" ON profiles
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON profiles;
CREATE POLICY "tenant_admin_insert" ON profiles
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_update" ON profiles;
CREATE POLICY "tenant_admin_update" ON profiles
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON profiles;
CREATE POLICY "tenant_isolation_select" ON profiles
  FOR SELECT
  USING (((tenant_id = requesting_tenant_id()) AND (deleted_at IS NULL)));

DROP POLICY IF EXISTS "platform_admin_all" ON schools;
CREATE POLICY "platform_admin_all" ON schools
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_read_own" ON schools;
CREATE POLICY "tenant_read_own" ON schools
  FOR SELECT
  USING ((id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON staff_extensions;
CREATE POLICY "platform_admin_all" ON staff_extensions
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON staff_extensions;
CREATE POLICY "tenant_admin_insert" ON staff_extensions
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_update" ON staff_extensions;
CREATE POLICY "tenant_admin_update" ON staff_extensions
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON staff_extensions;
CREATE POLICY "tenant_isolation_select" ON staff_extensions
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON student_extensions;
CREATE POLICY "platform_admin_all" ON student_extensions
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON student_extensions;
CREATE POLICY "tenant_admin_insert" ON student_extensions
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_update" ON student_extensions;
CREATE POLICY "tenant_admin_update" ON student_extensions
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_isolation_select" ON student_extensions;
CREATE POLICY "tenant_isolation_select" ON student_extensions
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()));

DROP POLICY IF EXISTS "platform_admin_all" ON student_health_records;
CREATE POLICY "platform_admin_all" ON student_health_records
  FOR ALL
  USING ((requesting_user_role() = 'platform_admin'::text));

DROP POLICY IF EXISTS "tenant_admin_insert" ON student_health_records;
CREATE POLICY "tenant_admin_insert" ON student_health_records
  FOR INSERT
  WITH CHECK (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

DROP POLICY IF EXISTS "tenant_admin_select" ON student_health_records;
CREATE POLICY "tenant_admin_select" ON student_health_records
  FOR SELECT
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));

DROP POLICY IF EXISTS "tenant_admin_update" ON student_health_records;
CREATE POLICY "tenant_admin_update" ON student_health_records
  FOR UPDATE
  USING (((tenant_id = requesting_tenant_id()) AND (requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));

COMMIT;
