-- Migration: Fix academic_year inconsistency between class_students and classes
-- Date: 2026-04-13
-- Problem: class_students.academic_year can diverge from classes.academic_year,
--          breaking movement validation. The RPC also trusted class_students.academic_year
--          instead of deriving it from the canonical classes table.

BEGIN;

-- 1. Heal existing data: sync class_students.academic_year to classes.academic_year
UPDATE class_students cs
SET academic_year = c.academic_year
FROM classes c
WHERE c.id = cs.class_id
  AND c.tenant_id = cs.tenant_id
  AND cs.academic_year <> c.academic_year
  AND cs.deleted_at IS NULL;

-- 2. Trigger: prevent inserts/updates that create a mismatch
CREATE OR REPLACE FUNCTION enforce_class_students_academic_year()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_class_year TEXT;
BEGIN
  SELECT academic_year INTO v_class_year
  FROM classes
  WHERE id = NEW.class_id
    AND tenant_id = NEW.tenant_id
    AND deleted_at IS NULL;

  IF v_class_year IS NULL THEN
    RAISE EXCEPTION 'Referenced class does not exist or is deleted (class_id=%)', NEW.class_id;
  END IF;

  IF NEW.academic_year <> v_class_year THEN
    RAISE EXCEPTION 'class_students.academic_year (%) must match classes.academic_year (%)',
      NEW.academic_year, v_class_year;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_class_students_academic_year ON class_students;
CREATE TRIGGER trg_enforce_class_students_academic_year
BEFORE INSERT OR UPDATE OF academic_year, class_id ON class_students
FOR EACH ROW EXECUTE FUNCTION enforce_class_students_academic_year();

-- 3. Rebuild move_student_atomic: derive academic_year from classes, never from class_students
CREATE OR REPLACE FUNCTION move_student_atomic(
  p_student_id UUID,
  p_type TEXT,
  p_target_class_id UUID,
  p_reason TEXT,
  p_effective_date DATE,
  p_to_academic_year TEXT DEFAULT NULL,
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
  v_actor_profile_id UUID;
  v_current_assignment_id UUID;
  v_current_class_id UUID;
  v_current_class_name TEXT;
  v_current_class_section TEXT;
  v_current_academic_year TEXT;
  v_target_class_name TEXT;
  v_target_class_section TEXT;
  v_target_academic_year TEXT;
  v_to_year TEXT;
  v_movement_id UUID;
  v_duplicate_movement_id UUID;
  v_effective_date DATE := COALESCE(p_effective_date, CURRENT_DATE);
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_cached_result JSONB;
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
      'error', 'You do not have permission to move students.'
    );
  END IF;

  IF p_type <> ALL (ARRAY['SECTION_CHANGE'::text, 'CLASS_CHANGE'::text, 'ACADEMIC_PROMOTION'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_type',
      'error', 'Invalid movement type.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_reason, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'reason_required',
      'error', 'Reason is required.'
    );
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT result
    INTO v_cached_result
    FROM idempotency_keys
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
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
      VALUES (v_tenant_id, v_idempotency_key, 'moveStudent');
    EXCEPTION
      WHEN unique_violation THEN
        SELECT result
        INTO v_cached_result
        FROM idempotency_keys
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key
        LIMIT 1;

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

  IF NOT EXISTS (
    SELECT 1
    FROM profiles
    WHERE id = p_student_id
      AND tenant_id = v_tenant_id
      AND role = 'student'
      AND deleted_at IS NULL
  ) THEN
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
      'code', 'actor_profile_not_found',
      'error', 'Your profile could not be resolved.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  -- KEY FIX: derive v_current_academic_year from classes (c.academic_year),
  -- never from class_students (cs.academic_year) which can drift.
  SELECT
    cs.id,
    cs.class_id,
    c.name,
    c.section,
    c.academic_year          -- was: cs.academic_year
  INTO
    v_current_assignment_id,
    v_current_class_id,
    v_current_class_name,
    v_current_class_section,
    v_current_academic_year
  FROM class_students cs
  JOIN classes c
    ON c.id = cs.class_id
   AND c.tenant_id = cs.tenant_id
   AND c.deleted_at IS NULL
  WHERE cs.tenant_id = v_tenant_id
    AND cs.student_profile_id = p_student_id
    AND cs.deleted_at IS NULL
  LIMIT 1
  FOR UPDATE;

  IF v_current_assignment_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'missing_assignment',
      'error', 'Student has no active class assignment.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  SELECT name, section, academic_year
  INTO v_target_class_name, v_target_class_section, v_target_academic_year
  FROM classes
  WHERE id = p_target_class_id
    AND tenant_id = v_tenant_id
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_target_class_name IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'invalid_class',
      'error', 'Selected class is invalid.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF v_current_class_id = p_target_class_id THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'same_class',
      'error', 'Cannot move to the same class.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF p_type = 'SECTION_CHANGE' THEN
    IF v_current_class_name IS DISTINCT FROM v_target_class_name
       OR v_current_class_section = v_target_class_section THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_section_change',
        'error', 'Section change requires same class level and different section.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;

    IF v_current_academic_year <> v_target_academic_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_section_year',
        'error', 'Section change must stay in the same academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;
  ELSIF p_type = 'CLASS_CHANGE' THEN
    IF v_current_academic_year <> v_target_academic_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_class_change_year',
        'error', 'Class change must stay in the same academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;
  ELSIF p_type = 'ACADEMIC_PROMOTION' THEN
    v_to_year := COALESCE(NULLIF(trim(COALESCE(p_to_academic_year, '')), ''), v_target_academic_year);

    IF v_to_year = v_current_academic_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_promotion_year',
        'error', 'Promotion must move to a different academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;

    IF v_target_academic_year <> v_to_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'promotion_year_mismatch',
        'error', 'Target class does not match the selected promotion year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM student_class_movements
      WHERE tenant_id = v_tenant_id
        AND student_id = p_student_id
        AND movement_type = 'ACADEMIC_PROMOTION'
        AND to_academic_year = v_to_year
      LIMIT 1
    ) THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'promotion_exists',
        'error', 'Student is already promoted for this academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;
  END IF;

  SELECT id
  INTO v_duplicate_movement_id
  FROM student_class_movements
  WHERE tenant_id = v_tenant_id
    AND student_id = p_student_id
    AND movement_type = p_type
    AND from_class_id = v_current_class_id
    AND to_class_id = p_target_class_id
    AND effective_date = v_effective_date
    AND lower(reason) = lower(trim(p_reason))
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_duplicate_movement_id IS NOT NULL THEN
    v_result := jsonb_build_object(
      'success', true,
      'duplicate', true,
      'movement_id', v_duplicate_movement_id,
      'previous_class', jsonb_build_object(
        'id', v_current_class_id,
        'name', v_current_class_name,
        'section', v_current_class_section,
        'academicYear', v_current_academic_year
      ),
      'current_class', jsonb_build_object(
        'id', p_target_class_id,
        'name', v_target_class_name,
        'section', v_target_class_section,
        'academicYear', v_target_academic_year
      )
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  INSERT INTO student_class_movements (
    tenant_id,
    student_id,
    from_class_id,
    to_class_id,
    movement_type,
    from_academic_year,
    to_academic_year,
    reason,
    moved_by,
    effective_date
  ) VALUES (
    v_tenant_id,
    p_student_id,
    v_current_class_id,
    p_target_class_id,
    p_type,
    v_current_academic_year,
    v_target_academic_year,
    trim(p_reason),
    v_actor_profile_id,
    v_effective_date
  )
  RETURNING id INTO v_movement_id;

  UPDATE class_students
  SET deleted_at = now()
  WHERE id = v_current_assignment_id;

  -- KEY FIX: academic_year derived from v_target_academic_year (from classes table)
  INSERT INTO class_students (
    tenant_id,
    class_id,
    student_profile_id,
    academic_year
  ) VALUES (
    v_tenant_id,
    p_target_class_id,
    p_student_id,
    v_target_academic_year   -- always from classes.academic_year
  );

  v_result := jsonb_build_object(
    'success', true,
    'movement_id', v_movement_id,
    'previous_class', jsonb_build_object(
      'id', v_current_class_id,
      'name', v_current_class_name,
      'section', v_current_class_section,
      'academicYear', v_current_academic_year
    ),
    'current_class', jsonb_build_object(
      'id', p_target_class_id,
      'name', v_target_class_name,
      'section', v_target_class_section,
      'academicYear', v_target_academic_year
    )
  );

  IF v_idempotency_key IS NOT NULL THEN
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key;
  END IF;

  RETURN v_result;
EXCEPTION
  WHEN unique_violation THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'promotion_exists',
      'error', 'Student is already promoted for this academic year.'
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

COMMIT;
