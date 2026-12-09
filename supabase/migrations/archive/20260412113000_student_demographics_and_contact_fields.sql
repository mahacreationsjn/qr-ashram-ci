-- Migration: Add student demographic/contact fields + extend student registration RPC
-- Date: 2026-04-12
-- Author: GitHub Copilot
-- Reversible: no (forward-only)

-- 1) Extend student_extensions with high-impact profile fields.
ALTER TABLE student_extensions
  ADD COLUMN IF NOT EXISTS aadhaar_number TEXT,
  ADD COLUMN IF NOT EXISTS religion TEXT,
  ADD COLUMN IF NOT EXISTS social_category TEXT,
  ADD COLUMN IF NOT EXISTS emergency_contact TEXT;

-- Guardrails for data quality.
ALTER TABLE student_extensions
  DROP CONSTRAINT IF EXISTS student_extensions_aadhaar_number_check;

ALTER TABLE student_extensions
  ADD CONSTRAINT student_extensions_aadhaar_number_check
  CHECK (aadhaar_number IS NULL OR aadhaar_number ~ '^[0-9]{12}$');

ALTER TABLE student_extensions
  DROP CONSTRAINT IF EXISTS student_extensions_social_category_check;

ALTER TABLE student_extensions
  ADD CONSTRAINT student_extensions_social_category_check
  CHECK (social_category IS NULL OR social_category IN ('SC', 'ST', 'OBC'));

-- 2) Replace register_student_atomic with extended arguments for new fields.
DROP FUNCTION IF EXISTS register_student_atomic(
  UUID,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  TEXT,
  DATE,
  TEXT,
  TEXT,
  UUID,
  TEXT,
  TEXT[],
  TEXT,
  BOOLEAN,
  JSONB
);

CREATE OR REPLACE FUNCTION register_student_atomic(
  p_tenant_id UUID,
  p_first_name TEXT,
  p_last_name TEXT,
  p_admission_number TEXT,
  p_roll_number TEXT,
  p_gender TEXT,
  p_dob DATE,
  p_academic_year TEXT,
  p_contact_phone TEXT,
  p_contact_email TEXT,
  p_aadhaar_number TEXT,
  p_religion TEXT,
  p_social_category TEXT,
  p_emergency_contact TEXT,
  p_class_id UUID,
  p_blood_group TEXT,
  p_allergies TEXT[],
  p_special_instructions TEXT,
  p_alert_flag BOOLEAN,
  p_parents JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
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
    aadhaar_number,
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
    NULLIF(p_aadhaar_number, ''),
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
$$;
