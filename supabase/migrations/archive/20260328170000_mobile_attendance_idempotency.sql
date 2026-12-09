-- Migration: Mobile attendance idempotency and safe QR write RPC
-- Date: 2026-03-28
-- Purpose: Additive server-safe mobile attendance write path before QR rollout
-- Rule: Preserves existing attendance contracts and billing isolation

ALTER TABLE idempotency_keys
  ADD COLUMN IF NOT EXISTS payload_hash TEXT;

CREATE OR REPLACE FUNCTION mark_mobile_attendance_by_qr(
  p_class_id UUID,
  p_session_date DATE,
  p_session_type TEXT,
  p_qr_hash TEXT,
  p_status_code TEXT,
  p_recorded_at TIMESTAMPTZ,
  p_idempotency_key TEXT,
  p_payload_hash TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_tenant_id UUID := requesting_tenant_id();
  v_role TEXT := requesting_user_role();
  v_actor_profile_id UUID;
  v_student_id UUID;
  v_student_name TEXT;
  v_status_id INTEGER;
  v_session_id UUID;
  v_session_status TEXT;
  v_existing_record_id UUID;
  v_existing_status_id INTEGER;
  v_existing_payload_hash TEXT;
  v_existing_result JSONB;
  v_result JSONB;
  v_reserved BOOLEAN := false;
BEGIN
  IF v_tenant_id IS NULL OR v_role IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'auth_required',
      'error', 'A valid tenant session is required.'
    );
  END IF;

  IF v_role NOT IN ('teacher', 'school_admin', 'platform_admin') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'This role cannot mark attendance.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'missing_idempotency_key',
      'error', 'Attendance requests must include an idempotency key.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_payload_hash, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'missing_payload_hash',
      'error', 'Attendance requests must include a payload hash.'
    );
  END IF;

  SELECT payload_hash, result
  INTO v_existing_payload_hash, v_existing_result
  FROM idempotency_keys
  WHERE tenant_id = v_tenant_id
    AND key = p_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_payload_hash IS NOT NULL AND v_existing_payload_hash <> p_payload_hash THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'idempotency_key_reused_with_different_payload',
        'error', 'This request key was already used for a different payload.'
      );
    END IF;

    IF v_existing_result IS NOT NULL THEN
      RETURN v_existing_result || jsonb_build_object('duplicate', true);
    END IF;

    RETURN jsonb_build_object(
      'success', false,
      'code', 'request_in_progress',
      'error', 'This attendance request is already being processed.'
    );
  END IF;

  BEGIN
    INSERT INTO idempotency_keys (tenant_id, key, action, payload_hash)
    VALUES (v_tenant_id, p_idempotency_key, 'markMobileAttendanceByQr', p_payload_hash);
    v_reserved := true;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT payload_hash, result
      INTO v_existing_payload_hash, v_existing_result
      FROM idempotency_keys
      WHERE tenant_id = v_tenant_id
        AND key = p_idempotency_key
      LIMIT 1;

      IF v_existing_payload_hash IS NOT NULL AND v_existing_payload_hash <> p_payload_hash THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'idempotency_key_reused_with_different_payload',
          'error', 'This request key was already used for a different payload.'
        );
      END IF;

      IF v_existing_result IS NOT NULL THEN
        RETURN v_existing_result || jsonb_build_object('duplicate', true);
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'code', 'request_in_progress',
        'error', 'This attendance request is already being processed.'
      );
  END;

  SELECT id
  INTO v_actor_profile_id
  FROM profiles
  WHERE tenant_id = v_tenant_id
    AND user_id = auth.uid()
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_actor_profile_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'profile_not_found',
      'error', 'No active profile exists for this authenticated user.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id
  INTO v_status_id
  FROM attendance_status_types
  WHERE code = p_status_code;

  IF v_status_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'invalid_status_code',
      'error', 'Attendance status code is invalid.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id, full_name
  INTO v_student_id, v_student_name
  FROM profiles
  WHERE tenant_id = v_tenant_id
    AND qr_hash = p_qr_hash
    AND role = 'student'
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_student_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_found',
      'error', 'No student matches this QR code.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM class_students
    WHERE tenant_id = v_tenant_id
      AND class_id = p_class_id
      AND student_profile_id = v_student_id
  ) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_enrolled',
      'error', 'This student is not enrolled in the selected class.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id, status
  INTO v_session_id, v_session_status
  FROM attendance_sessions
  WHERE tenant_id = v_tenant_id
    AND class_id = p_class_id
    AND session_date = p_session_date
    AND session_type = p_session_type
  FOR UPDATE;

  IF v_session_id IS NULL THEN
    INSERT INTO attendance_sessions (
      tenant_id,
      class_id,
      session_date,
      session_type,
      marked_by,
      marked_at,
      status
    ) VALUES (
      v_tenant_id,
      p_class_id,
      p_session_date,
      p_session_type,
      v_actor_profile_id,
      COALESCE(p_recorded_at, now()),
      'open'
    )
    RETURNING id INTO v_session_id;
  ELSIF v_session_status = 'finalized' THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'session_finalized',
      'error', 'This attendance session has already been finalized.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id, status_id
  INTO v_existing_record_id, v_existing_status_id
  FROM attendance_records
  WHERE tenant_id = v_tenant_id
    AND session_id = v_session_id
    AND student_id = v_student_id
  FOR UPDATE;

  IF v_existing_record_id IS NOT NULL THEN
    IF v_existing_status_id = v_status_id THEN
      v_result := jsonb_build_object(
        'success', true,
        'session_id', v_session_id,
        'record_id', v_existing_record_id,
        'student_id', v_student_id,
        'student_name', v_student_name,
        'already_marked', true
      );
    ELSE
      v_result := jsonb_build_object(
        'success', false,
        'code', 'attendance_already_recorded_with_different_status',
        'error', 'Attendance already exists for this student with a different status.',
        'session_id', v_session_id,
        'record_id', v_existing_record_id,
        'student_id', v_student_id,
        'student_name', v_student_name,
        'already_marked', true
      );
    END IF;

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  INSERT INTO attendance_records (
    tenant_id,
    session_id,
    student_id,
    status_id,
    marked_by,
    marked_at
  ) VALUES (
    v_tenant_id,
    v_session_id,
    v_student_id,
    v_status_id,
    v_actor_profile_id,
    COALESCE(p_recorded_at, now())
  )
  RETURNING id INTO v_existing_record_id;

  v_result := jsonb_build_object(
    'success', true,
    'session_id', v_session_id,
    'record_id', v_existing_record_id,
    'student_id', v_student_id,
    'student_name', v_student_name,
    'already_marked', false
  );

  UPDATE idempotency_keys
  SET result = v_result
  WHERE tenant_id = v_tenant_id
    AND key = p_idempotency_key;

  RETURN v_result;
EXCEPTION
  WHEN OTHERS THEN
    IF v_reserved THEN
      DELETE FROM idempotency_keys
      WHERE tenant_id = v_tenant_id
        AND key = p_idempotency_key
        AND result IS NULL;
    END IF;
    RETURN jsonb_build_object(
      'success', false,
      'code', 'server_error',
      'error', 'Attendance request failed unexpectedly. Please retry.'
    );
END;
$$;

COMMENT ON FUNCTION mark_mobile_attendance_by_qr(UUID, DATE, TEXT, TEXT, TEXT, TIMESTAMPTZ, TEXT, TEXT)
IS 'Mobile-safe attendance write path with tenant/role enforcement and idempotency key protection.';
