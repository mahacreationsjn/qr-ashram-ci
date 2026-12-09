-- Migration: M1-1b security additions (main plan 4C.16, M1-1 row; PR #20 left these out)
-- Date: 2026-11-24
-- Items: A1, A4, A5 (attendance, M3 review), P3 (communications, M4 review),
--        X1, X2, X3, X4 (schools, audit log, system alerts, feature flags; M8 review).
--        A2 was already fixed in 20261122000000 (status list read-only); it is re-tested.
--        G3-G5 (exports) are app changes, not in this migration.
-- Reversible: yes — see the DOWN notes at the bottom.
BEGIN;

-- ─── A1: the five attendance statuses (a fresh install had none) ───
-- The web form sends ids 1-5; the mobile QR flow sends the codes.
INSERT INTO public.attendance_status_types (id, code, label, category)
SELECT v.id, v.code, v.label, v.category
  FROM (VALUES (1, 'P', 'Present',  'presence'),
               (2, 'A', 'Absent',   'absence'),
               (3, 'L', 'Late',     'partial'),
               (4, 'H', 'Half-Day', 'partial'),
               (5, 'E', 'Excused',  'absence')) AS v(id, code, label, category)
 WHERE NOT EXISTS (SELECT 1 FROM public.attendance_status_types t WHERE t.id = v.id OR t.code = v.code);
SELECT setval(pg_get_serial_sequence('public.attendance_status_types', 'id'),
              GREATEST((SELECT max(id) FROM public.attendance_status_types), 1));

-- ─── A4: no direct writes to attendance; finalize and reopen through logged RPCs ───
-- Teachers could reopen a finalized session and change marks with no change log.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.attendance_sessions, public.attendance_records, public.attendance_logs
  FROM anon, authenticated;
DROP POLICY IF EXISTS tenant_teacher_insert ON public.attendance_sessions;
DROP POLICY IF EXISTS tenant_teacher_update ON public.attendance_sessions;
DROP POLICY IF EXISTS tenant_teacher_insert ON public.attendance_records;
DROP POLICY IF EXISTS tenant_teacher_update ON public.attendance_records;
DROP POLICY IF EXISTS tenant_teacher_insert ON public.attendance_logs;

-- Lock a session. Teachers and admins of the session's school.
CREATE OR REPLACE FUNCTION public.finalize_attendance_session(p_session_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_session record;
  v_actor uuid;
BEGIN
  SELECT id, tenant_id, status INTO v_session FROM public.attendance_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Access denied', DETAIL = 'unknown_session';
  END IF;
  v_actor := public.authorize_tenant_action(v_session.tenant_id, ARRAY['school_admin','teacher','platform_admin']);
  IF v_session.status = 'finalized' THEN
    RETURN jsonb_build_object('success', false, 'error', 'This session is already finalized');
  END IF;
  UPDATE public.attendance_sessions
     SET status = 'finalized', marked_at = now(), updated_at = now()
   WHERE id = p_session_id;
  INSERT INTO public.audit_log (tenant_id, user_id, profile_id, action, entity_type, entity_id, metadata)
  VALUES (v_session.tenant_id, auth.uid(), v_actor, 'attendance.finalize', 'attendance_session', p_session_id, '{}'::jsonb);
  RETURN jsonb_build_object('success', true, 'session_id', p_session_id);
END;
$$;

-- Reopen a finalized session for a correction. School admin only, only when the
-- school's 'attendance_edit_after_lock' flag is on (checked here, not only in the
-- web code), with a reason. The marks changed afterwards are logged by
-- save_attendance_session_marks.
CREATE OR REPLACE FUNCTION public.reopen_attendance_session(p_session_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_session record;
  v_actor uuid;
  v_reason text := btrim(coalesce(p_reason, ''));
BEGIN
  SELECT id, tenant_id, status INTO v_session FROM public.attendance_sessions WHERE id = p_session_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Access denied', DETAIL = 'unknown_session';
  END IF;
  v_actor := public.authorize_tenant_action(v_session.tenant_id, ARRAY['school_admin','platform_admin']);
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RETURN jsonb_build_object('success', false, 'error', 'A reason (3 to 500 characters) is required');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.feature_flags ff
                  WHERE ff.tenant_id = v_session.tenant_id AND ff.flag_key = 'attendance_edit_after_lock' AND ff.enabled) THEN
    RETURN jsonb_build_object('success', false, 'error', 'Editing a finalized session is not enabled for this school');
  END IF;
  IF v_session.status <> 'finalized' THEN
    RETURN jsonb_build_object('success', true, 'session_id', p_session_id, 'already_open', true);
  END IF;
  UPDATE public.attendance_sessions SET status = 'open', updated_at = now() WHERE id = p_session_id;
  INSERT INTO public.audit_log (tenant_id, user_id, profile_id, action, entity_type, entity_id, metadata)
  VALUES (v_session.tenant_id, auth.uid(), v_actor, 'attendance.reopen', 'attendance_session', p_session_id,
          jsonb_build_object('reason', v_reason));
  RETURN jsonb_build_object('success', true, 'session_id', p_session_id);
END;
$$;

REVOKE ALL ON FUNCTION public.finalize_attendance_session(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.reopen_attendance_session(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.finalize_attendance_session(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reopen_attendance_session(uuid, text) TO authenticated, service_role;

-- ─── A5: attendance readable only by staff, by parents for their own children,
--         and by students for themselves (remarks can hold health details) ───
DROP POLICY IF EXISTS tenant_isolation_select ON public.attendance_records;
DROP POLICY IF EXISTS attendance_records_staff_select ON public.attendance_records;
DROP POLICY IF EXISTS attendance_records_family_select ON public.attendance_records;
CREATE POLICY attendance_records_staff_select ON public.attendance_records FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY attendance_records_family_select ON public.attendance_records FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND student_id IN (SELECT public.my_student_ids()));

DROP POLICY IF EXISTS tenant_isolation_select ON public.attendance_sessions;
DROP POLICY IF EXISTS attendance_sessions_staff_select ON public.attendance_sessions;
DROP POLICY IF EXISTS attendance_sessions_family_select ON public.attendance_sessions;
CREATE POLICY attendance_sessions_staff_select ON public.attendance_sessions FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY attendance_sessions_family_select ON public.attendance_sessions FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND EXISTS (SELECT 1 FROM public.attendance_records ar
                      WHERE ar.session_id = attendance_sessions.id
                        AND ar.student_id IN (SELECT public.my_student_ids())));

-- The change log stays readable by school admins and teachers only (unchanged rule,
-- now checked against the database role instead of the token claim).
DROP POLICY IF EXISTS tenant_admin_select ON public.attendance_logs;
CREATE POLICY tenant_admin_select ON public.attendance_logs FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher'));

-- ─── P3: messages readable only by the sender side and by each recipient ───
-- Any user of a school (students too) read every message, private ones included.
DROP POLICY IF EXISTS tenant_isolation_select ON public.communication_recipients;
DROP POLICY IF EXISTS communication_recipients_sender_select ON public.communication_recipients;
DROP POLICY IF EXISTS communication_recipients_own_select ON public.communication_recipients;
CREATE POLICY communication_recipients_sender_select ON public.communication_recipients FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));
CREATE POLICY communication_recipients_own_select ON public.communication_recipients FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND recipient_id = (SELECT public.current_profile_id()));

DROP POLICY IF EXISTS tenant_isolation_select ON public.communications;
DROP POLICY IF EXISTS communications_sender_select ON public.communications;
DROP POLICY IF EXISTS communications_recipient_select ON public.communications;
CREATE POLICY communications_sender_select ON public.communications FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));
CREATE POLICY communications_recipient_select ON public.communications FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND id IN (SELECT cr.communication_id FROM public.communication_recipients cr
                     WHERE cr.recipient_id = (SELECT public.current_profile_id())));

-- ─── X1: school admins change only the profile fields of their school ───
-- Billing and system fields (subscription_status, current_plan, is_test, slug,
-- student_count, deleted_at) change only through our RPCs and the service key.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.schools FROM anon, authenticated;
GRANT UPDATE (name, address, contact_email, contact_phone, logo_path, school_type, board_affiliation, updated_at)
  ON public.schools TO authenticated;

CREATE OR REPLACE FUNCTION public.schools_guard_protected_columns()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  -- Our SECURITY DEFINER RPCs run as the table owner; direct API calls run as
  -- anon / authenticated. Only the latter are limited here (second line of
  -- defence behind the column grants).
  IF current_user IN ('anon', 'authenticated') AND (
       NEW.id IS DISTINCT FROM OLD.id
    OR NEW.slug IS DISTINCT FROM OLD.slug
    OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
    OR NEW.current_plan IS DISTINCT FROM OLD.current_plan
    OR NEW.is_test IS DISTINCT FROM OLD.is_test
    OR NEW.student_count IS DISTINCT FROM OLD.student_count
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Access denied', DETAIL = 'protected_school_field';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.schools_guard_protected_columns() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS schools_guard_protected_columns ON public.schools;
CREATE TRIGGER schools_guard_protected_columns BEFORE UPDATE ON public.schools
  FOR EACH ROW EXECUTE FUNCTION public.schools_guard_protected_columns();

-- ─── X2: audit rows only through record_audit(), actor taken from the login ───
-- The INSERT policy checked only tenant_id: a parent could write an entry in the
-- school admin's name.
DROP POLICY IF EXISTS tenant_insert ON public.audit_log;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_log FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.record_audit(p_action text, p_entity_type text, p_entity_id uuid, p_metadata jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_actor record;
BEGIN
  -- The actor is the caller's ACTIVE profile in the token's tenant; never a parameter.
  SELECT * INTO v_actor FROM public.current_actor_profile();
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Access denied', DETAIL = 'no_active_profile';
  END IF;
  IF p_action IS NULL OR p_action !~ '^[A-Za-z0-9_.:-]{1,100}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid audit action';
  END IF;
  IF p_entity_type IS NOT NULL AND p_entity_type !~ '^[A-Za-z0-9_.:-]{1,100}$' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid audit entity type';
  END IF;
  IF p_metadata IS NOT NULL AND (jsonb_typeof(p_metadata) <> 'object' OR octet_length(p_metadata::text) > 8192) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid audit metadata';
  END IF;
  INSERT INTO public.audit_log (tenant_id, user_id, profile_id, action, entity_type, entity_id, metadata)
  VALUES (v_actor.tenant_id, auth.uid(), v_actor.profile_id, p_action, p_entity_type, p_entity_id,
          coalesce(p_metadata, '{}'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.record_audit(text, text, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_audit(text, text, uuid, jsonb) TO authenticated, service_role;

-- ─── X3: our tickets and internal notes leave system_alerts ───
-- system_alerts was readable by every user of the school (parents and students
-- read "School A disputes invoice"). Tickets and notes get their own tables, for
-- our staff only (service key behind the /internal role check). A school admin
-- sees only alerts we mark visible to the school.
CREATE TABLE IF NOT EXISTS public.support_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid REFERENCES public.schools(id),
  subject text NOT NULL CHECK (length(subject) BETWEEN 1 AND 200),
  category text NOT NULL CHECK (category IN ('billing','access','data','performance','other')),
  priority text NOT NULL CHECK (priority IN ('low','medium','high','critical')),
  description text NOT NULL CHECK (length(description) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'new' CHECK (status IN ('new','in_progress','waiting_school','resolved')),
  filed_by_profile_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.internal_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id),
  note text NOT NULL CHECK (length(note) BETWEEN 1 AND 2000),
  author_user_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS support_tickets_school_created_idx ON public.support_tickets (school_id, created_at DESC);
CREATE INDEX IF NOT EXISTS internal_notes_school_created_idx ON public.internal_notes (school_id, created_at DESC);
ALTER TABLE public.support_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.internal_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.support_tickets, public.internal_notes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.support_tickets, public.internal_notes TO service_role;

-- Move existing tickets and CRM notes (test data only exists today).
INSERT INTO public.support_tickets (id, school_id, subject, category, priority, description, filed_by_profile_id, created_at)
SELECT sa.id, sa.school_id, left(sa.message, 200),
       CASE WHEN sa.metadata->>'category' IN ('billing','access','data','performance','other') THEN sa.metadata->>'category' ELSE 'other' END,
       CASE WHEN sa.metadata->>'priority' IN ('low','medium','high','critical') THEN sa.metadata->>'priority' ELSE 'medium' END,
       left(coalesce(nullif(sa.metadata->>'description', ''), sa.message), 4000),
       CASE WHEN sa.metadata->>'filed_by_profile_id' ~ '^[0-9a-f-]{36}$' THEN (sa.metadata->>'filed_by_profile_id')::uuid END,
       sa.created_at
  FROM public.system_alerts sa
 WHERE sa.entity_type = 'support_ticket'
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.internal_notes (id, school_id, note, author_user_id, created_at)
SELECT sa.id, sa.school_id, left(sa.message, 2000),
       CASE WHEN sa.metadata->>'author' ~ '^[0-9a-f-]{36}$' THEN (sa.metadata->>'author')::uuid END,
       sa.created_at
  FROM public.system_alerts sa
 WHERE sa.source = 'crm' AND sa.school_id IS NOT NULL
ON CONFLICT (id) DO NOTHING;
DELETE FROM public.system_alerts WHERE entity_type = 'support_ticket' OR source = 'crm';

ALTER TABLE public.system_alerts ADD COLUMN IF NOT EXISTS visible_to_school boolean NOT NULL DEFAULT false;
DROP POLICY IF EXISTS tenant_read_own_alerts ON public.system_alerts;
DROP POLICY IF EXISTS tenant_admin_update_own_alerts ON public.system_alerts;
DROP POLICY IF EXISTS platform_admin_read_all_alerts ON public.system_alerts;
DROP POLICY IF EXISTS platform_admin_update_alerts ON public.system_alerts;
DROP POLICY IF EXISTS system_alerts_school_admin_select ON public.system_alerts;
DROP POLICY IF EXISTS system_alerts_platform_admin_select ON public.system_alerts;
CREATE POLICY system_alerts_school_admin_select ON public.system_alerts FOR SELECT TO authenticated
  USING (visible_to_school
         AND school_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) = 'school_admin');
-- Replaces the policies that read the top-level 'role' claim (always 'authenticated').
CREATE POLICY system_alerts_platform_admin_select ON public.system_alerts FOR SELECT TO authenticated
  USING ((SELECT public.current_profile_role()) = 'platform_admin');
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.system_alerts FROM anon, authenticated;

-- ─── No privileges at all for anon on the tables above (row-level security
--     already returned no rows; this removes the grants as well) ───
REVOKE ALL ON public.attendance_sessions, public.attendance_records, public.attendance_logs,
              public.communications, public.communication_recipients,
              public.audit_log, public.system_alerts, public.feature_flags FROM anon;

-- ─── X4: feature flags are our rollout switches: schools only read them ───
DROP POLICY IF EXISTS tenant_admin_manage ON public.feature_flags;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.feature_flags FROM anon, authenticated;

COMMIT;

-- ─── DOWN (manual; run as the table owner, in one transaction) ───
-- A1: DELETE FROM attendance_status_types WHERE id BETWEEN 1 AND 5 AND NOT EXISTS (SELECT 1 FROM attendance_records r WHERE r.status_id = attendance_status_types.id);
-- A4: DROP FUNCTION finalize_attendance_session(uuid), reopen_attendance_session(uuid, text);
--     GRANT INSERT, UPDATE ON attendance_sessions, attendance_records TO authenticated; GRANT INSERT ON attendance_logs TO authenticated;
--     re-create the tenant_teacher_insert / tenant_teacher_update policies from 20260415000000_baseline.sql.
-- A5: drop attendance_*_staff_select / *_family_select; re-create tenant_isolation_select (tenant_id = requesting_tenant_id())
--     on attendance_sessions and attendance_records; restore attendance_logs.tenant_admin_select from the baseline.
-- P3: drop communications_* / communication_recipients_* select policies; re-create tenant_isolation_select on both.
-- X1: DROP TRIGGER schools_guard_protected_columns ON schools; DROP FUNCTION schools_guard_protected_columns();
--     GRANT UPDATE ON schools TO authenticated.
-- X2: DROP FUNCTION record_audit(text, text, uuid, jsonb); GRANT INSERT ON audit_log TO authenticated;
--     CREATE POLICY tenant_insert ON audit_log FOR INSERT WITH CHECK (tenant_id = requesting_tenant_id());
--     (the app's recordAudit() must then go back to a direct insert).
-- X3: move rows back from support_tickets / internal_notes into system_alerts if needed; DROP TABLE support_tickets, internal_notes;
--     drop the two system_alerts_* policies; re-create the four baseline policies; ALTER TABLE system_alerts DROP COLUMN visible_to_school.
-- X4: re-create tenant_admin_manage from the baseline; GRANT INSERT, UPDATE, DELETE ON feature_flags TO authenticated.
