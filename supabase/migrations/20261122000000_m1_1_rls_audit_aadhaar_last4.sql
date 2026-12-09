-- Migration: M1-1 security — row-level security audit of the M1 tables, fee data (F3/F4),
--            Aadhaar last 4 digits only (item A), private storage buckets (item C).
-- Date: 2026-11-22
-- Author: QR-Ashram dev (plan doc 4C.10, 4C.16 PR M1-1; M2 report F3/F4, owner answer Q9 2026-11-22)
-- Reversible: partly. The dropped student_extensions.aadhaar_number column held no real data
--             (owner decision 2026-11-17, plan 4C.13). Everything else can be undone (see DOWN notes).
--
-- Role rule used below (same as S1): the role comes from the caller's ACTIVE profile row in the
-- JWT tenant (public.current_profile_role()), not from editable claims. Existing platform_admin_all
-- policies are unchanged.
--   ADMIN  = school_admin, platform_admin
--   STAFF  = ADMIN + teacher + staff
--   FAMILY = a parent's linked children, or a student's own record
-- Owner rules (2026-11-22): fee discounts are school_admin only; parents see only their own
-- children's fee data, students only their own; teachers see no fee data until M2 question Q7.

BEGIN;

-- ─── 1. Helpers (SECURITY DEFINER so policies never recurse through RLS) ───

CREATE OR REPLACE FUNCTION public.current_profile_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT profile_id FROM public.current_actor_profile();
$$;

-- Students the caller may see as family: a parent's active linked children, or the student self.
CREATE OR REPLACE FUNCTION public.my_student_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT psl.student_profile_id
    FROM public.current_actor_profile() a
    JOIN public.parent_student_links psl
      ON psl.parent_profile_id = a.profile_id AND psl.tenant_id = a.tenant_id AND psl.deleted_at IS NULL
   WHERE a.role = 'parent'
  UNION
  SELECT a.profile_id FROM public.current_actor_profile() a WHERE a.role = 'student';
$$;

-- Profiles the caller may see as family: self, my students, and the parents linked to my students.
CREATE OR REPLACE FUNCTION public.my_family_profile_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT profile_id FROM public.current_actor_profile()
  UNION
  SELECT public.my_student_ids()
  UNION
  SELECT psl.parent_profile_id
    FROM public.parent_student_links psl
   WHERE psl.student_profile_id IN (SELECT public.my_student_ids())
     AND psl.tenant_id = public.requesting_tenant_id()
     AND psl.deleted_at IS NULL;
$$;

REVOKE ALL ON FUNCTION public.current_profile_id() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_student_ids() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_family_profile_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_profile_id() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_student_ids() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_family_profile_ids() TO authenticated, service_role;

-- ─── 2. F3: fee_discounts had RLS OFF (anon could read every school's discounts and reasons) ───

ALTER TABLE public.fee_discounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.fee_discounts FROM anon;
DROP POLICY IF EXISTS fee_discounts_school_admin_all ON public.fee_discounts;
CREATE POLICY fee_discounts_school_admin_all ON public.fee_discounts FOR ALL TO authenticated
  USING ((SELECT public.current_profile_role()) = 'school_admin'
         AND EXISTS (SELECT 1 FROM public.fee_ledgers fl
                      WHERE fl.id = fee_discounts.ledger_id
                        AND fl.tenant_id = (SELECT public.requesting_tenant_id())))
  WITH CHECK ((SELECT public.current_profile_role()) = 'school_admin'
         AND EXISTS (SELECT 1 FROM public.fee_ledgers fl
                      WHERE fl.id = fee_discounts.ledger_id
                        AND fl.tenant_id = (SELECT public.requesting_tenant_id())));

-- ─── 3. F4: fee data — admins see the school; parents/students only their own; teachers none ───

DROP POLICY IF EXISTS tenant_isolation_select ON public.fee_ledgers;
DROP POLICY IF EXISTS fee_ledgers_admin_select ON public.fee_ledgers;
DROP POLICY IF EXISTS fee_ledgers_family_select ON public.fee_ledgers;
CREATE POLICY fee_ledgers_admin_select ON public.fee_ledgers FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));
CREATE POLICY fee_ledgers_family_select ON public.fee_ledgers FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND student_id IN (SELECT public.my_student_ids()));

DROP POLICY IF EXISTS tenant_admin_select ON public.fee_transactions;
DROP POLICY IF EXISTS fee_transactions_admin_select ON public.fee_transactions;
DROP POLICY IF EXISTS fee_transactions_family_select ON public.fee_transactions;
CREATE POLICY fee_transactions_admin_select ON public.fee_transactions FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));
CREATE POLICY fee_transactions_family_select ON public.fee_transactions FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND ledger_id IN (SELECT fl.id FROM public.fee_ledgers fl
                            WHERE fl.student_id IN (SELECT public.my_student_ids())));

DROP POLICY IF EXISTS tenant_admin_select ON public.fee_installments;
DROP POLICY IF EXISTS fee_installments_admin_select ON public.fee_installments;
DROP POLICY IF EXISTS fee_installments_family_select ON public.fee_installments;
CREATE POLICY fee_installments_admin_select ON public.fee_installments FOR SELECT TO authenticated
  USING ((SELECT public.current_profile_role()) IN ('school_admin','platform_admin')
         AND EXISTS (SELECT 1 FROM public.fee_ledgers fl
                      WHERE fl.id = fee_installments.ledger_id
                        AND fl.tenant_id = (SELECT public.requesting_tenant_id())));
CREATE POLICY fee_installments_family_select ON public.fee_installments FOR SELECT TO authenticated
  USING (ledger_id IN (SELECT fl.id FROM public.fee_ledgers fl
                        WHERE fl.tenant_id = (SELECT public.requesting_tenant_id())
                          AND fl.student_id IN (SELECT public.my_student_ids())));

DROP POLICY IF EXISTS tenant_admin_select ON public.fee_installment_allocations;
DROP POLICY IF EXISTS fee_installment_allocations_admin_select ON public.fee_installment_allocations;
CREATE POLICY fee_installment_allocations_admin_select ON public.fee_installment_allocations FOR SELECT TO authenticated
  USING ((SELECT public.current_profile_role()) IN ('school_admin','platform_admin')
         AND EXISTS (SELECT 1 FROM public.fee_transactions ft
                      WHERE ft.id = fee_installment_allocations.transaction_id
                        AND ft.tenant_id = (SELECT public.requesting_tenant_id())));

-- ─── 4. RLS audit of the M1 tables (plan 4C.10, 5A.1 items 4 and 7) ───

-- profiles: every user of a school could read every profile (parent phones and emails).
DROP POLICY IF EXISTS tenant_isolation_select ON public.profiles;
DROP POLICY IF EXISTS profiles_staff_select ON public.profiles;
DROP POLICY IF EXISTS profiles_family_select ON public.profiles;
CREATE POLICY profiles_staff_select ON public.profiles FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id()) AND deleted_at IS NULL
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY profiles_family_select ON public.profiles FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id()) AND deleted_at IS NULL
         AND id IN (SELECT public.my_family_profile_ids()));

-- parent_student_links: readable by every user of the school.
DROP POLICY IF EXISTS tenant_isolation_select ON public.parent_student_links;
DROP POLICY IF EXISTS parent_student_links_staff_select ON public.parent_student_links;
DROP POLICY IF EXISTS parent_student_links_family_select ON public.parent_student_links;
CREATE POLICY parent_student_links_staff_select ON public.parent_student_links FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id()) AND deleted_at IS NULL
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY parent_student_links_family_select ON public.parent_student_links FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id()) AND deleted_at IS NULL
         AND student_profile_id IN (SELECT public.my_student_ids()));

-- sibling_links: readable by every user of the school.
DROP POLICY IF EXISTS tenant_isolation_select ON public.sibling_links;
DROP POLICY IF EXISTS sibling_links_staff_select ON public.sibling_links;
DROP POLICY IF EXISTS sibling_links_family_select ON public.sibling_links;
CREATE POLICY sibling_links_staff_select ON public.sibling_links FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY sibling_links_family_select ON public.sibling_links FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (student_a IN (SELECT public.my_student_ids()) OR student_b IN (SELECT public.my_student_ids())));

-- class_students: class and roll number of every student, readable by every user.
DROP POLICY IF EXISTS tenant_isolation_select ON public.class_students;
DROP POLICY IF EXISTS class_students_staff_select ON public.class_students;
DROP POLICY IF EXISTS class_students_family_select ON public.class_students;
CREATE POLICY class_students_staff_select ON public.class_students FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id()) AND deleted_at IS NULL
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY class_students_family_select ON public.class_students FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id()) AND deleted_at IS NULL
         AND student_profile_id IN (SELECT public.my_student_ids()));

-- student_class_movements: class history of every student, readable by every user.
DROP POLICY IF EXISTS tenant_select ON public.student_class_movements;
DROP POLICY IF EXISTS student_class_movements_staff_select ON public.student_class_movements;
DROP POLICY IF EXISTS student_class_movements_family_select ON public.student_class_movements;
CREATE POLICY student_class_movements_staff_select ON public.student_class_movements FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
CREATE POLICY student_class_movements_family_select ON public.student_class_movements FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND student_id IN (SELECT public.my_student_ids()));

-- student_documents (ID proofs, certificates): teachers could read every student's documents.
DROP POLICY IF EXISTS tenant_read_own ON public.student_documents;
DROP POLICY IF EXISTS tenant_insert_own ON public.student_documents;
DROP POLICY IF EXISTS student_documents_admin_select ON public.student_documents;
DROP POLICY IF EXISTS student_documents_admin_insert ON public.student_documents;
CREATE POLICY student_documents_admin_select ON public.student_documents FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));
CREATE POLICY student_documents_admin_insert ON public.student_documents FOR INSERT TO authenticated
  WITH CHECK (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));

-- student_health_records: teachers could read every student's health record.
-- Plan 5A.4: school_admin + designated staff. No "designated staff" flag exists yet (M5),
-- so for now: admins only.
DROP POLICY IF EXISTS tenant_admin_select ON public.student_health_records;
DROP POLICY IF EXISTS student_health_records_admin_select ON public.student_health_records;
CREATE POLICY student_health_records_admin_select ON public.student_health_records FOR SELECT TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin'));

-- ─── 5. Tables with RLS OFF and full anon write access ───

-- attendance_status_types: anon could insert, change or delete attendance status codes.
ALTER TABLE public.attendance_status_types ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.attendance_status_types FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.attendance_status_types FROM authenticated;
DROP POLICY IF EXISTS attendance_status_types_read ON public.attendance_status_types;
CREATE POLICY attendance_status_types_read ON public.attendance_status_types FOR SELECT TO authenticated
  USING (true);

-- schema_migrations: migration bookkeeping, writable by anon.
ALTER TABLE public.schema_migrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.schema_migrations FROM anon, authenticated;

-- TRUNCATE ignores row-level security; API roles never need it (nor REFERENCES / TRIGGER).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
            WHERE n.nspname = 'public' AND c.relkind IN ('r','p') LOOP
    EXECUTE format('REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.%I FROM anon, authenticated', t.relname);
  END LOOP;
END $$;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
  ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated;
END IF; END $$;

-- ─── 6. Item A: Aadhaar — keep only the last 4 digits (plan 4C.4 item 8, 5A.3) ───

ALTER TABLE public.student_extensions
  ADD COLUMN IF NOT EXISTS aadhaar_last4 text
    CONSTRAINT student_extensions_aadhaar_last4_check CHECK (aadhaar_last4 ~ '^[0-9]{4}$'),
  ADD COLUMN IF NOT EXISTS aadhaar_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS aadhaar_verified_by uuid REFERENCES public.profiles(id);
UPDATE public.student_extensions SET aadhaar_last4 = right(aadhaar_number, 4)
 WHERE aadhaar_number ~ '^[0-9]{12}$' AND aadhaar_last4 IS NULL;
ALTER TABLE public.student_extensions DROP COLUMN aadhaar_number;
-- The new columns are NOT in the S1 column grant list, so normal SELECT cannot read them;
-- admins read them through get_student_sensitive_fields().

CREATE OR REPLACE FUNCTION public.register_student_atomic(p_tenant_id uuid, p_first_name text, p_last_name text, p_admission_number text, p_roll_number text, p_gender text, p_dob date, p_academic_year text, p_contact_phone text, p_contact_email text, p_aadhaar_number text, p_religion text, p_social_category text, p_emergency_contact text, p_class_id uuid, p_blood_group text, p_allergies text[], p_special_instructions text, p_alert_flag boolean, p_parents jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
-- M1-1 item A: only the last 4 Aadhaar digits may be stored. Never echo the input.
IF NULLIF(btrim(p_aadhaar_number), '') IS NOT NULL AND btrim(p_aadhaar_number) !~ '^[0-9]{4}$' THEN
  RAISE EXCEPTION USING ERRCODE='22023', MESSAGE='Aadhaar: only the last 4 digits may be stored';
END IF;
IF p_class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.classes WHERE id=p_class_id AND tenant_id=p_tenant_id) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='class_not_in_tenant'; END IF;
DECLARE
  v_student_id UUID;
  v_parent JSONB;
  v_parent_id UUID;
BEGIN
  IF jsonb_typeof(p_parents) <> 'array' OR jsonb_array_length(p_parents) = 0 THEN
    RETURN jsonb_build_object('error', 'At least one guardian is required');
  END IF;

  INSERT INTO profiles (
    tenant_id,
    full_name,
    first_name,
    last_name,
    role,
    qr_hash,
    status,
    contact_phone,
    contact_email
  ) VALUES (
    p_tenant_id,
    concat_ws(' ', p_first_name, p_last_name),
    p_first_name,
    p_last_name,
    'student',
    '',
    'ACTIVE',
    NULLIF(p_contact_phone, ''),
    NULLIF(p_contact_email, '')
  )
  RETURNING id INTO v_student_id;

  INSERT INTO student_extensions (
    profile_id,
    tenant_id,
    admission_number,
    roll_number,
    gender,
    aadhaar_last4,
    religion,
    social_category,
    emergency_contact,
    dob,
    enrollment_date,
    academic_year
  ) VALUES (
    v_student_id,
    p_tenant_id,
    p_admission_number,
    NULLIF(p_roll_number, ''),
    p_gender,
    NULLIF(btrim(p_aadhaar_number), ''),
    NULLIF(p_religion, ''),
    NULLIF(UPPER(p_social_category), ''),
    NULLIF(p_emergency_contact, ''),
    p_dob,
    CURRENT_DATE,
    p_academic_year
  );

  INSERT INTO student_health_records (
    student_profile_id,
    tenant_id,
    blood_group,
    allergies,
    special_instructions,
    alert_flag
  ) VALUES (
    v_student_id,
    p_tenant_id,
    NULLIF(p_blood_group, ''),
    COALESCE(p_allergies, ARRAY[]::TEXT[]),
    NULLIF(p_special_instructions, ''),
    COALESCE(p_alert_flag, false)
  );

  FOR v_parent IN SELECT value FROM jsonb_array_elements(p_parents)
  LOOP
    INSERT INTO profiles (
      tenant_id,
      full_name,
      first_name,
      last_name,
      role,
      qr_hash,
      status,
      contact_phone,
      contact_email
    ) VALUES (
      p_tenant_id,
      concat_ws(' ', v_parent->>'firstName', v_parent->>'lastName'),
      v_parent->>'firstName',
      v_parent->>'lastName',
      'parent',
      '',
      'ACTIVE',
      NULLIF(v_parent->>'phone', ''),
      NULLIF(v_parent->>'email', '')
    )
    RETURNING id INTO v_parent_id;

    INSERT INTO parent_student_links (
      tenant_id,
      parent_profile_id,
      student_profile_id,
      relation,
      is_emergency_contact
    ) VALUES (
      p_tenant_id,
      v_parent_id,
      v_student_id,
      (v_parent->>'relation')::TEXT,
      true
    );
  END LOOP;

  IF p_class_id IS NOT NULL THEN
    INSERT INTO class_students (
      tenant_id,
      class_id,
      student_profile_id,
      academic_year
    ) VALUES (
      p_tenant_id,
      p_class_id,
      v_student_id,
      p_academic_year
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'student_id', v_student_id);
END;
END;
$function$;

DROP FUNCTION IF EXISTS public.get_student_sensitive_fields(uuid);
CREATE FUNCTION public.get_student_sensitive_fields(p_student_id uuid)
RETURNS TABLE(aadhaar_last4 text, aadhaar_verified_at timestamptz, religion text, social_category text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE student_tenant uuid; actor uuid;
BEGIN
  SELECT p.tenant_id INTO student_tenant FROM public.profiles p WHERE p.id = p_student_id AND p.role = 'student';
  -- Unknown student: still authorize against the caller's own tenant (deny by default).
  actor := public.authorize_tenant_action(COALESCE(student_tenant, public.requesting_tenant_id()),
                                          ARRAY['school_admin','platform_admin']);
  -- Plan 5A.5: every read of sensitive data is logged (categories only, never values).
  IF student_tenant IS NOT NULL AND auth.uid() IS NOT NULL THEN
    INSERT INTO public.audit_log (tenant_id, user_id, profile_id, action, entity_type, entity_id, metadata)
    VALUES (student_tenant, auth.uid(), actor, 'student.sensitive_fields_read', 'student', p_student_id,
            jsonb_build_object('fields', jsonb_build_array('aadhaar_last4','religion','social_category')));
  END IF;
  RETURN QUERY SELECT se.aadhaar_last4, se.aadhaar_verified_at, se.religion, se.social_category
    FROM public.student_extensions se WHERE se.profile_id = p_student_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_student_sensitive_fields(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_student_sensitive_fields(uuid) TO authenticated, service_role;

-- ─── 7. Item C: storage buckets are private (applied only where the storage schema exists) ───

DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    EXECUTE $q$
      INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
        ('profile-images', 'profile-images', false, 2097152,  ARRAY['image/jpeg','image/png','image/webp']),
        ('certificates',   'certificates',   false, 10485760, ARRAY['application/pdf','image/jpeg','image/png']),
        ('school-assets',  'school-assets',  false, 5242880,  ARRAY['image/jpeg','image/png','image/webp'])
      ON CONFLICT (id) DO UPDATE SET public = false,
        file_size_limit = EXCLUDED.file_size_limit,
        allowed_mime_types = EXCLUDED.allowed_mime_types
    $q$;
  END IF;
END $$;

COMMIT;

-- DOWN notes (manual):
-- * Policies: drop the policies created above and re-create the previous ones
--   (tenant_isolation_select on profiles, parent_student_links, sibling_links, class_students, fee_ledgers;
--   tenant_select on student_class_movements; tenant_admin_select on fee_transactions, fee_installments,
--   fee_installment_allocations, student_health_records; tenant_read_own / tenant_insert_own on
--   student_documents — definitions in 20260415000000_baseline.sql and the fee migrations).
-- * fee_discounts / attendance_status_types / schema_migrations: DISABLE ROW LEVEL SECURITY and re-grant
--   (not recommended: that re-opens anon access).
-- * Aadhaar: re-add aadhaar_number text; the full numbers are gone by design (only last 4 kept).
-- * Functions: restore register_student_atomic and get_student_sensitive_fields from
--   20261117000000_s1_security_definer_lockdown.sql; drop current_profile_id, my_student_ids,
--   my_family_profile_ids after the policies that use them.
