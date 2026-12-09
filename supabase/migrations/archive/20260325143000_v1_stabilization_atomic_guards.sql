-- Migration: v1.0 stabilization atomic guards
-- Date: 2026-03-25
-- Purpose: eliminate partial writes in core onboarding, harden payment math, and enforce attendance roster integrity

ALTER TABLE staff_extensions
  DROP CONSTRAINT IF EXISTS staff_extensions_staff_role_check;

-- Align stored staff role values with the web application contract.
UPDATE staff_extensions
SET staff_role = CASE
  WHEN staff_role = 'ADMIN' THEN 'SCHOOL_ADMIN'
  WHEN staff_role = 'OPERATOR' THEN 'STAFF_OPERATOR'
  ELSE staff_role
END
WHERE staff_role IN ('ADMIN', 'OPERATOR');

ALTER TABLE staff_extensions
  ADD CONSTRAINT staff_extensions_staff_role_check
  CHECK (staff_role IN ('TEACHER', 'SCHOOL_ADMIN', 'STAFF_OPERATOR'));

CREATE OR REPLACE FUNCTION register_staff_atomic(
  p_tenant_id UUID,
  p_first_name TEXT,
  p_last_name TEXT,
  p_profile_role TEXT,
  p_contact_phone TEXT,
  p_contact_email TEXT,
  p_designation TEXT,
  p_department TEXT,
  p_joined_date DATE,
  p_staff_role TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_profile_id UUID;
BEGIN
  IF p_profile_role NOT IN ('teacher', 'school_admin', 'staff') THEN
    RETURN jsonb_build_object('error', 'Invalid profile role');
  END IF;

  IF p_staff_role NOT IN ('TEACHER', 'SCHOOL_ADMIN', 'STAFF_OPERATOR') THEN
    RETURN jsonb_build_object('error', 'Invalid staff role');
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
    p_profile_role,
    '',
    'ACTIVE',
    NULLIF(p_contact_phone, ''),
    NULLIF(p_contact_email, '')
  )
  RETURNING id INTO v_profile_id;

  INSERT INTO staff_extensions (
    profile_id,
    tenant_id,
    designation,
    department,
    joined_date,
    staff_role
  ) VALUES (
    v_profile_id,
    p_tenant_id,
    NULLIF(p_designation, ''),
    NULLIF(p_department, ''),
    p_joined_date,
    p_staff_role
  );

  RETURN jsonb_build_object('success', true, 'profile_id', v_profile_id);
END;
$$;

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
    contact_phone
  ) VALUES (
    p_tenant_id,
    concat_ws(' ', p_first_name, p_last_name),
    p_first_name,
    p_last_name,
    'student',
    '',
    'ACTIVE',
    NULLIF(p_contact_phone, '')
  )
  RETURNING id INTO v_student_id;

  INSERT INTO student_extensions (
    profile_id,
    tenant_id,
    admission_number,
    roll_number,
    gender,
    dob,
    enrollment_date,
    academic_year
  ) VALUES (
    v_student_id,
    p_tenant_id,
    p_admission_number,
    NULLIF(p_roll_number, ''),
    p_gender,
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

CREATE OR REPLACE FUNCTION save_attendance_session_marks(
  p_tenant_id UUID,
  p_class_id UUID,
  p_session_date DATE,
  p_session_type TEXT,
  p_marked_by UUID,
  p_marks JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_session_id UUID;
  v_existing_status TEXT;
  v_roster_count INTEGER;
  v_mark_count INTEGER;
  v_missing_count INTEGER;
  v_invalid_count INTEGER;
BEGIN
  IF jsonb_typeof(p_marks) <> 'array' OR jsonb_array_length(p_marks) = 0 THEN
    RETURN jsonb_build_object('error', 'At least one student mark is required');
  END IF;

  SELECT COUNT(*)
  INTO v_roster_count
  FROM class_students
  WHERE tenant_id = p_tenant_id
    AND class_id = p_class_id;

  IF v_roster_count = 0 THEN
    RETURN jsonb_build_object('error', 'Attendance cannot be marked because this class has no enrolled students');
  END IF;

  WITH submitted AS (
    SELECT DISTINCT (value->>'studentId')::UUID AS student_id
    FROM jsonb_array_elements(p_marks)
  )
  SELECT COUNT(*) INTO v_mark_count FROM submitted;

  IF v_mark_count <> jsonb_array_length(p_marks) THEN
    RETURN jsonb_build_object('error', 'Attendance contains duplicate student entries');
  END IF;

  WITH submitted AS (
    SELECT DISTINCT (value->>'studentId')::UUID AS student_id
    FROM jsonb_array_elements(p_marks)
  )
  SELECT COUNT(*)
  INTO v_invalid_count
  FROM (
    SELECT student_id FROM submitted
    EXCEPT
    SELECT student_profile_id FROM class_students WHERE tenant_id = p_tenant_id AND class_id = p_class_id
  ) invalid_students;

  IF v_invalid_count > 0 THEN
    RETURN jsonb_build_object('error', 'Attendance contains students who are not enrolled in the selected class');
  END IF;

  WITH submitted AS (
    SELECT DISTINCT (value->>'studentId')::UUID AS student_id
    FROM jsonb_array_elements(p_marks)
  )
  SELECT COUNT(*)
  INTO v_missing_count
  FROM (
    SELECT student_profile_id FROM class_students WHERE tenant_id = p_tenant_id AND class_id = p_class_id
    EXCEPT
    SELECT student_id FROM submitted
  ) missing_students;

  IF v_missing_count > 0 THEN
    RETURN jsonb_build_object('error', 'Attendance must include every enrolled student in the selected class');
  END IF;

  SELECT id, status
  INTO v_session_id, v_existing_status
  FROM attendance_sessions
  WHERE tenant_id = p_tenant_id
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
      p_tenant_id,
      p_class_id,
      p_session_date,
      p_session_type,
      p_marked_by,
      now(),
      'open'
    )
    RETURNING id INTO v_session_id;
  ELSIF v_existing_status = 'finalized' THEN
    RETURN jsonb_build_object('error', 'This session has been finalized and cannot be edited');
  END IF;

  WITH submitted AS (
    SELECT
      (value->>'studentId')::UUID AS student_id,
      (value->>'statusId')::INTEGER AS status_id,
      NULLIF(value->>'remarks', '') AS remarks
    FROM jsonb_array_elements(p_marks)
  ),
  changed AS (
    SELECT
      ar.id AS record_id,
      ar.status_id AS previous_status,
      s.status_id AS new_status,
      s.remarks
    FROM attendance_records ar
    JOIN submitted s ON s.student_id = ar.student_id
    WHERE ar.tenant_id = p_tenant_id
      AND ar.session_id = v_session_id
      AND ar.status_id <> s.status_id
  )
  INSERT INTO attendance_logs (
    tenant_id,
    record_id,
    previous_status,
    new_status,
    changed_by,
    changed_at,
    reason
  )
  SELECT
    p_tenant_id,
    record_id,
    previous_status,
    new_status,
    p_marked_by,
    now(),
    COALESCE(remarks, 'Status updated during marking')
  FROM changed;

  INSERT INTO attendance_records (
    tenant_id,
    session_id,
    student_id,
    status_id,
    remarks,
    marked_by,
    marked_at
  )
  SELECT
    p_tenant_id,
    v_session_id,
    (value->>'studentId')::UUID,
    (value->>'statusId')::INTEGER,
    NULLIF(value->>'remarks', ''),
    p_marked_by,
    now()
  FROM jsonb_array_elements(p_marks)
  ON CONFLICT (tenant_id, session_id, student_id)
  DO UPDATE SET
    status_id = EXCLUDED.status_id,
    remarks = EXCLUDED.remarks,
    marked_by = EXCLUDED.marked_by,
    marked_at = EXCLUDED.marked_at;

  RETURN jsonb_build_object(
    'success', true,
    'session_id', v_session_id,
    'mark_count', jsonb_array_length(p_marks)
  );
END;
$$;

CREATE OR REPLACE FUNCTION record_fee_payment(
  p_tenant_id UUID,
  p_ledger_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_transaction_ref TEXT,
  p_received_by UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ledger RECORD;
  v_total_paid NUMERIC;
  v_total_refunded NUMERIC;
  v_net_paid NUMERIC;
  v_remaining_due NUMERIC;
  v_status TEXT;
  v_receipt TEXT;
  v_txn_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('error', 'Payment amount must be positive');
  END IF;

  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_paid
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id
    AND tenant_id = p_tenant_id
    AND COALESCE(transaction_type, 'payment') = 'payment';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_refunded
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id
    AND tenant_id = p_tenant_id
    AND COALESCE(transaction_type, 'payment') = 'refund';

  v_net_paid := v_total_paid - v_total_refunded;
  v_remaining_due := v_ledger.amount - v_net_paid;

  IF v_remaining_due <= 0 THEN
    RETURN jsonb_build_object('error', 'This fee has already been fully paid');
  END IF;

  IF p_amount > v_remaining_due THEN
    RETURN jsonb_build_object('error', 'Payment exceeds balance due');
  END IF;

  v_receipt := 'RCP-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  INSERT INTO fee_transactions (
    tenant_id,
    ledger_id,
    amount,
    payment_method,
    transaction_ref,
    received_by,
    received_at,
    receipt_number,
    transaction_type
  ) VALUES (
    p_tenant_id,
    p_ledger_id,
    p_amount,
    p_payment_method,
    NULLIF(p_transaction_ref, ''),
    p_received_by,
    now(),
    v_receipt,
    'payment'
  )
  RETURNING id INTO v_txn_id;

  v_net_paid := v_net_paid + p_amount;

  v_status := CASE
    WHEN v_net_paid >= v_ledger.amount THEN 'paid'
    WHEN v_net_paid > 0 THEN 'partial'
    ELSE 'pending'
  END;

  UPDATE fee_ledgers
  SET status = v_status
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'total_paid', v_net_paid
  );
END;
$$;
