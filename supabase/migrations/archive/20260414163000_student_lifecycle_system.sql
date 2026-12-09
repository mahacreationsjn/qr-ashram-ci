-- Migration: Student lifecycle atomic transition RPC
-- Date: 2026-04-14
-- Scope: enrollment status transition validation + optional idempotency key handling

BEGIN;

CREATE OR REPLACE FUNCTION change_student_lifecycle_atomic(
  p_student_id UUID,
  p_target_status TEXT,
  p_reason TEXT DEFAULT NULL,
  p_effective_date DATE DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_tenant_id UUID := requesting_tenant_id();
  v_role TEXT := requesting_user_role();
  v_target_status TEXT := upper(trim(COALESCE(p_target_status, '')));
  v_reason TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_effective_date DATE := COALESCE(p_effective_date, CURRENT_DATE);
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_current_status TEXT;
  v_cached_action TEXT;
  v_cached_result JSONB;
  v_class_retired_count INTEGER := 0;
  v_result JSONB;
BEGIN
  IF v_tenant_id IS NULL OR v_role IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'auth_required',
      'error', 'Authentication required.'
    );
  END IF;

  IF v_role <> ALL (ARRAY['school_admin'::text, 'platform_admin'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'You do not have permission to change enrollment status.'
    );
  END IF;

  IF v_target_status <> ALL (ARRAY['ACTIVE'::text, 'LEFT'::text, 'SUSPENDED'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_target_status',
      'error', 'Invalid enrollment status.'
    );
  END IF;

  IF v_target_status <> 'ACTIVE' AND v_reason IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'reason_required',
      'error', 'Reason is required for LEFT and SUSPENDED transitions.'
    );
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT action, result
    INTO v_cached_action, v_cached_result
    FROM idempotency_keys
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      IF v_cached_action IS DISTINCT FROM 'changeEnrollmentStatus' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'idempotency_conflict',
          'error', 'This idempotency key is already used for a different action.'
        );
      END IF;

      IF v_cached_result IS NOT NULL THEN
        RETURN v_cached_result || jsonb_build_object('duplicate', true);
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'code', 'request_in_progress',
        'error', 'This request is already being processed.'
      );
    END IF;

    BEGIN
      INSERT INTO idempotency_keys (tenant_id, key, action)
      VALUES (v_tenant_id, v_idempotency_key, 'changeEnrollmentStatus');
    EXCEPTION
      WHEN unique_violation THEN
        SELECT action, result
        INTO v_cached_action, v_cached_result
        FROM idempotency_keys
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key
        LIMIT 1;

        IF v_cached_action IS DISTINCT FROM 'changeEnrollmentStatus' THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'idempotency_conflict',
            'error', 'This idempotency key is already used for a different action.'
          );
        END IF;

        IF v_cached_result IS NOT NULL THEN
          RETURN v_cached_result || jsonb_build_object('duplicate', true);
        END IF;

        RETURN jsonb_build_object(
          'success', false,
          'code', 'request_in_progress',
          'error', 'This request is already being processed.'
        );
    END;
  END IF;

  SELECT se.enrollment_status
  INTO v_current_status
  FROM student_extensions se
  JOIN profiles p
    ON p.id = se.profile_id
   AND p.tenant_id = se.tenant_id
  WHERE se.profile_id = p_student_id
    AND se.tenant_id = v_tenant_id
    AND p.role = 'student'
    AND p.deleted_at IS NULL
  LIMIT 1
  FOR UPDATE;

  IF v_current_status IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_found',
      'error', 'Student not found.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF NOT (
    (v_current_status = 'ACTIVE' AND v_target_status = ANY (ARRAY['SUSPENDED'::text, 'LEFT'::text])) OR
    (v_current_status = 'SUSPENDED' AND v_target_status = 'ACTIVE')
  ) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'invalid_transition',
      'error', format('Cannot transition enrollment status from %s to %s.', v_current_status, v_target_status)
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF v_current_status = 'ACTIVE' AND v_target_status = 'LEFT' THEN
    UPDATE class_students
    SET deleted_at = now()
    WHERE tenant_id = v_tenant_id
      AND student_profile_id = p_student_id
      AND deleted_at IS NULL;

    GET DIAGNOSTICS v_class_retired_count = ROW_COUNT;
  END IF;

  UPDATE student_extensions
  SET
    enrollment_status = v_target_status,
    enrollment_status_reason = v_reason,
    enrollment_status_date = v_effective_date
  WHERE profile_id = p_student_id
    AND tenant_id = v_tenant_id;

  UPDATE profiles
  SET status = CASE
    WHEN v_target_status = 'ACTIVE' THEN 'ACTIVE'
    ELSE 'INACTIVE'
  END
  WHERE id = p_student_id
    AND tenant_id = v_tenant_id;

  v_result := jsonb_build_object(
    'success', true,
    'previous_status', v_current_status,
    'current_status', v_target_status,
    'effective_date', v_effective_date,
    'class_assignment_cleared', (v_class_retired_count > 0)
  );

  IF v_idempotency_key IS NOT NULL THEN
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key;
  END IF;

  RETURN v_result;
EXCEPTION
  WHEN OTHERS THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'server_error',
      'error', 'Failed to change enrollment status.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
END;
$$;

COMMENT ON FUNCTION change_student_lifecycle_atomic(UUID, TEXT, TEXT, DATE, TEXT)
IS 'Atomically changes student lifecycle status with transition guards, profile sync, optional class retirement, and idempotency protection.';

COMMIT;
