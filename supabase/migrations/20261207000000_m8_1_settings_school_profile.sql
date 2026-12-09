-- M8-1 / D2: school profile, settings and change history.
BEGIN;

ALTER TABLE public.schools
  ADD COLUMN telugu_name text CHECK (char_length(telugu_name) <= 200),
  ADD COLUMN udise_code text CHECK (udise_code ~ '^[0-9]{11}$'),
  ADD COLUMN recognition_number text CHECK (char_length(recognition_number) <= 100),
  ADD COLUMN medium text CHECK (char_length(medium) <= 100),
  ADD COLUMN principal_name text CHECK (char_length(principal_name) <= 200),
  ADD COLUMN signature_image_path text,
  ADD COLUMN seal_image_path text;

-- Extend only the existing X1 profile allowlist. Document marks require registration.
GRANT UPDATE (telugu_name, udise_code, recognition_number, medium, principal_name)
  ON public.schools TO authenticated;

CREATE TABLE public.school_settings (
  tenant_id uuid NOT NULL REFERENCES public.schools (id),
  section text NOT NULL,
  value jsonb NOT NULL,
  PRIMARY KEY (tenant_id, section),
  CONSTRAINT school_settings_value_check CHECK (
    section = 'language' AND value IN ('"en"'::jsonb, '"te"'::jsonb)
  )
);
ALTER TABLE public.school_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.school_settings FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.school_settings TO authenticated;
CREATE POLICY school_admin_settings ON public.school_settings FOR ALL TO authenticated
  USING (tenant_id = (SELECT public.requesting_tenant_id())
    AND (SELECT public.current_profile_role()) = 'school_admin')
  WITH CHECK (tenant_id = (SELECT public.requesting_tenant_id())
    AND (SELECT public.current_profile_role()) = 'school_admin');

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
  IF p_action IN ('school.profile.changed', 'school.language.changed') AND pg_trigger_depth() = 0 THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Settings history is recorded by the database';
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

CREATE FUNCTION public.audit_school_profile_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_field text;
  v_old jsonb := to_jsonb(OLD);
  v_new jsonb := to_jsonb(NEW);
BEGIN
  IF (SELECT public.is_trusted_backend()) THEN RETURN NEW; END IF;

  FOREACH v_field IN ARRAY ARRAY[
    'name', 'telugu_name', 'address', 'udise_code', 'recognition_number',
    'board_affiliation', 'medium', 'principal_name', 'contact_email',
    'contact_phone', 'logo_path', 'school_type', 'signature_image_path', 'seal_image_path'
  ] LOOP
    CONTINUE WHEN v_old->v_field IS NOT DISTINCT FROM v_new->v_field;
    PERFORM public.authorize_tenant_action(NEW.id, ARRAY['school_admin']);
    PERFORM public.record_audit('school.profile.changed', 'school', NEW.id,
      jsonb_build_object('field', v_field, 'old', v_old->v_field, 'new', v_new->v_field));
  END LOOP;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_school_profile_changes() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER audit_school_profile_changes
  AFTER UPDATE ON public.schools FOR EACH ROW EXECUTE FUNCTION public.audit_school_profile_changes();
CREATE TRIGGER m8_school_settings_updated_at
  BEFORE UPDATE ON public.schools FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE FUNCTION public.audit_school_setting_changes()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_previous jsonb := coalesce(OLD.value, '"en"'::jsonb);
BEGIN
  IF NEW.value IS DISTINCT FROM v_previous AND NOT (SELECT public.is_trusted_backend()) THEN
    PERFORM public.record_audit('school.language.changed', 'school', NEW.tenant_id,
      jsonb_build_object('field', 'language', 'old', v_previous, 'new', NEW.value));
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.audit_school_setting_changes() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER audit_school_setting_changes
  AFTER INSERT OR UPDATE ON public.school_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_school_setting_changes();

DO $$
BEGIN
  -- Plain PostgreSQL's security test fixture omits Supabase Storage.
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES ('school-document-marks', 'school-document-marks', false, 5242880,
      ARRAY['image/jpeg', 'image/png', 'image/webp']);
    CREATE POLICY school_document_marks_server_only ON storage.objects AS RESTRICTIVE
      FOR ALL TO anon, authenticated
      USING (bucket_id <> 'school-document-marks')
      WITH CHECK (bucket_id <> 'school-document-marks');
  END IF;
END;
$$;

CREATE FUNCTION public.register_school_document_mark(p_kind text, p_path text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_tenant uuid := public.requesting_tenant_id();
BEGIN
  PERFORM public.authorize_tenant_action(v_tenant, ARRAY['school_admin']);
  IF p_kind IS NULL OR p_kind NOT IN ('signature', 'seal') OR v_tenant IS NULL OR p_path IS NULL
    OR p_path !~ ('^' || v_tenant::text || '/' || p_kind || '/[0-9a-f-]{36}[.](png|jpg|webp)$') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Invalid document mark';
  END IF;
  IF to_regclass('storage.objects') IS NULL OR NOT EXISTS (
    SELECT 1 FROM storage.objects WHERE bucket_id = 'school-document-marks' AND name = p_path
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Document mark is missing';
  END IF;
  UPDATE public.schools SET
    signature_image_path = CASE WHEN p_kind = 'signature' THEN p_path ELSE signature_image_path END,
    seal_image_path = CASE WHEN p_kind = 'seal' THEN p_path ELSE seal_image_path END,
    updated_at = now()
  WHERE id = v_tenant AND deleted_at IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'School unavailable'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.register_school_document_mark(text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_school_document_mark(text, text) TO authenticated;

-- Preserve the school identity and private mark revisions used at issuance.
-- Existing payments can be printed without backdating a signature or seal.
ALTER TABLE public.fee_transactions ADD COLUMN issued_school_profile jsonb;

CREATE FUNCTION public.capture_fee_receipt_school_profile()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.issued_school_profile := OLD.issued_school_profile;
  ELSIF NEW.transaction_type = 'payment' THEN
    SELECT jsonb_build_object(
      'name', s.name, 'telugu_name', s.telugu_name, 'address', s.address,
      'principal_name', s.principal_name, 'logo_path', s.logo_path,
      'signature_image_path', s.signature_image_path, 'seal_image_path', s.seal_image_path
    ) INTO NEW.issued_school_profile
    FROM public.schools s WHERE s.id = NEW.tenant_id;
  ELSE
    NEW.issued_school_profile := NULL;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.capture_fee_receipt_school_profile() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER capture_fee_receipt_school_profile
  BEFORE INSERT OR UPDATE ON public.fee_transactions
  FOR EACH ROW EXECUTE FUNCTION public.capture_fee_receipt_school_profile();

COMMIT;

-- DOWN (manual, in a transaction after reverting the application):
-- 1. Export profile values and school_settings if they must be retained.
-- 2. Drop register_school_document_mark(text,text), audit_school_profile_changes
--    and m8_school_settings_updated_at on schools, and the school_settings table
--    (including its policy and trigger).
--    Drop the two audit trigger functions.
-- 3. Restore record_audit() from 20261124000000_m1_1b_security_additions.sql.
-- 4. Drop the capture_fee_receipt_school_profile trigger and function and export
--    then drop fee_transactions.issued_school_profile if receipt versions must
--    be retained. Drop the seven schools columns added above (also removes grants).
-- 5. Keep the private marks bucket and policy until objects have been exported or
--    removed through the Storage API, then drop the policy and remove the empty bucket.
-- Retain audit_log rows for changes already recorded.
