-- Migration: Financial stabilization before fees lifecycle
-- Date: 2026-04-15
-- Purpose: enforce a single atomic fee payment path, add lifecycle guards,
--          and align invoice totals with stored payment amounts.

BEGIN;

INSERT INTO feature_flags (tenant_id, flag_key, enabled, description)
SELECT
  s.id,
  'allow_suspended_student_financial_operations',
  false,
  'Allow fee creation and fee payments for students in SUSPENDED lifecycle state'
FROM schools s
ON CONFLICT (tenant_id, flag_key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.finance_allows_suspended_student_operations(
  p_tenant_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT ff.enabled
      FROM feature_flags ff
      WHERE ff.tenant_id = p_tenant_id
        AND ff.flag_key = 'allow_suspended_student_financial_operations'
      LIMIT 1
    ),
    false
  );
$$;

CREATE OR REPLACE FUNCTION public.evaluate_student_finance_guard(
  p_tenant_id UUID,
  p_student_id UUID,
  p_operation TEXT
)
RETURNS TABLE(
  allowed BOOLEAN,
  enrollment_status TEXT,
  policy_reason TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_enrollment_status TEXT;
  v_profile_status TEXT;
  v_deleted_at TIMESTAMPTZ;
  v_allow_suspended BOOLEAN;
BEGIN
  SELECT
    COALESCE(
      se.enrollment_status,
      CASE
        WHEN p.status = 'ACTIVE' THEN 'ACTIVE'
        ELSE 'INACTIVE'
      END
    ),
    p.status,
    p.deleted_at
  INTO v_enrollment_status, v_profile_status, v_deleted_at
  FROM profiles p
  LEFT JOIN student_extensions se
    ON se.profile_id = p.id
   AND se.tenant_id = p.tenant_id
  WHERE p.tenant_id = p_tenant_id
    AND p.id = p_student_id
    AND p.role = 'student'
  LIMIT 1;

  IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
    RETURN QUERY SELECT false, 'UNKNOWN', format('student_not_found_for_%s', p_operation);
    RETURN;
  END IF;

  IF v_enrollment_status = 'LEFT' THEN
    RETURN QUERY SELECT false, v_enrollment_status, format('left_student_blocked_for_%s', p_operation);
    RETURN;
  END IF;

  IF v_enrollment_status = 'SUSPENDED' THEN
    v_allow_suspended := finance_allows_suspended_student_operations(p_tenant_id);

    RETURN QUERY SELECT
      v_allow_suspended,
      v_enrollment_status,
      CASE
        WHEN v_allow_suspended THEN format('suspended_student_allowed_for_%s', p_operation)
        ELSE format('suspended_student_blocked_for_%s', p_operation)
      END;
    RETURN;
  END IF;

  IF v_enrollment_status <> 'ACTIVE' OR v_profile_status <> 'ACTIVE' THEN
    RETURN QUERY SELECT false, COALESCE(v_enrollment_status, 'UNKNOWN'), format('non_active_student_blocked_for_%s', p_operation);
    RETURN;
  END IF;

  RETURN QUERY SELECT true, 'ACTIVE', format('active_student_allowed_for_%s', p_operation);
END;
$$;

CREATE OR REPLACE FUNCTION public.log_finance_lifecycle_decision(
  p_tenant_id UUID,
  p_student_id UUID,
  p_action TEXT,
  p_enrollment_status TEXT,
  p_policy_reason TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  SELECT p.id
  INTO v_profile_id
  FROM profiles p
  WHERE p.tenant_id = p_tenant_id
    AND p.user_id = v_user_id
  LIMIT 1;

  INSERT INTO audit_log (
    tenant_id,
    user_id,
    profile_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    p_tenant_id,
    v_user_id,
    v_profile_id,
    p_action,
    'student',
    p_student_id,
    jsonb_build_object(
      'enrollment_status', p_enrollment_status,
      'policy_reason', p_policy_reason
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_fee_ledger_lifecycle()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_guard RECORD;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.student_id IS NOT DISTINCT FROM OLD.student_id THEN
    RETURN NEW;
  END IF;

  SELECT *
  INTO v_guard
  FROM evaluate_student_finance_guard(NEW.tenant_id, NEW.student_id, 'fee_creation');

  IF NOT COALESCE(v_guard.allowed, false) THEN
    RAISE EXCEPTION 'Cannot create fee ledger for student in % status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')
      USING ERRCODE = 'P0001', DETAIL = COALESCE(v_guard.policy_reason, 'fee_creation_blocked');
  END IF;

  IF v_guard.enrollment_status = 'SUSPENDED' THEN
    PERFORM log_finance_lifecycle_decision(
      NEW.tenant_id,
      NEW.student_id,
      'finance.fee_creation.suspended_allowed',
      v_guard.enrollment_status,
      v_guard.policy_reason
    );
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_ledger_lifecycle_guard ON fee_ledgers;
CREATE TRIGGER trg_fee_ledger_lifecycle_guard
  BEFORE INSERT OR UPDATE OF student_id ON fee_ledgers
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_fee_ledger_lifecycle();

CREATE OR REPLACE FUNCTION public.guard_fee_ledger_payment_mutations()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.finance_payment_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.paid_amount, 0) <> 0 OR COALESCE(NEW.status, 'pending') <> 'pending' THEN
      RAISE EXCEPTION 'Fee ledgers must start with pending status and zero paid amount.'
        USING ERRCODE = 'P0001', DETAIL = 'fee_ledger_initial_state_required';
    END IF;
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.paid_amount, 0) IS DISTINCT FROM COALESCE(OLD.paid_amount, 0)
     OR COALESCE(NEW.status, '') IS DISTINCT FROM COALESCE(OLD.status, '') THEN
    RAISE EXCEPTION 'Direct fee payment mutations are not allowed. Use record_fee_payment or record_fee_refund.'
      USING ERRCODE = 'P0001', DETAIL = 'fee_payment_rpc_required';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_ledger_payment_mutations ON fee_ledgers;
CREATE TRIGGER trg_fee_ledger_payment_mutations
  BEFORE INSERT OR UPDATE ON fee_ledgers
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_fee_ledger_payment_mutations();

CREATE OR REPLACE FUNCTION public.guard_fee_transaction_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF current_setting('app.finance_payment_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Direct fee transaction inserts are not allowed. Use record_fee_payment or record_fee_refund.'
    USING ERRCODE = 'P0001', DETAIL = 'fee_transaction_rpc_required';
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_transaction_insert_guard ON fee_transactions;
CREATE TRIGGER trg_fee_transaction_insert_guard
  BEFORE INSERT ON fee_transactions
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_fee_transaction_insert();

CREATE OR REPLACE FUNCTION record_fee_payment(
  p_tenant_id UUID,
  p_ledger_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_transaction_ref TEXT,
  p_received_by UUID,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_cached_action TEXT;
  v_cached_result JSONB;
  v_result JSONB;
  v_guard RECORD;
BEGIN
  IF v_idempotency_key IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'idempotency_key_required',
      'error', 'Idempotency key is required for fee payments.'
    );
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_amount',
      'error', 'Payment amount must be positive'
    );
  END IF;

  SELECT action, result
  INTO v_cached_action, v_cached_result
  FROM idempotency_keys
  WHERE tenant_id = p_tenant_id
    AND key = v_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    IF v_cached_action IS DISTINCT FROM 'recordFeePayment' THEN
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
      'error', 'This payment request is already being processed.'
    );
  END IF;

  BEGIN
    INSERT INTO idempotency_keys (tenant_id, key, action)
    VALUES (p_tenant_id, v_idempotency_key, 'recordFeePayment');
  EXCEPTION
    WHEN unique_violation THEN
      SELECT action, result
      INTO v_cached_action, v_cached_result
      FROM idempotency_keys
      WHERE tenant_id = p_tenant_id
        AND key = v_idempotency_key
      LIMIT 1;

      IF v_cached_action IS DISTINCT FROM 'recordFeePayment' THEN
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
        'error', 'This payment request is already being processed.'
      );
  END;

  SELECT id, student_id, amount, status
  INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id
    AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'fee_not_found',
      'error', 'Fee ledger not found'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  SELECT *
  INTO v_guard
  FROM evaluate_student_finance_guard(p_tenant_id, v_ledger.student_id, 'payment');

  IF NOT COALESCE(v_guard.allowed, false) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_lifecycle_blocked',
      'error', format('Cannot record payment for student in %s status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')),
      'enrollment_status', v_guard.enrollment_status
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  IF v_guard.enrollment_status = 'SUSPENDED' THEN
    PERFORM log_finance_lifecycle_decision(
      p_tenant_id,
      v_ledger.student_id,
      'finance.payment.suspended_allowed',
      v_guard.enrollment_status,
      v_guard.policy_reason
    );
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
    v_result := jsonb_build_object(
      'success', false,
      'code', 'already_paid',
      'error', 'This fee has already been fully paid'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  IF p_amount > v_remaining_due THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'amount_exceeds_balance',
      'error', 'Payment exceeds balance due'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  v_receipt := 'RCP-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  PERFORM set_config('app.finance_payment_mutation', 'on', true);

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
  SET status = v_status,
      paid_amount = GREATEST(v_net_paid, 0)
  WHERE id = p_ledger_id
    AND tenant_id = p_tenant_id;

  v_result := jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'total_paid', v_net_paid
  );

  UPDATE idempotency_keys
  SET result = v_result
  WHERE tenant_id = p_tenant_id
    AND key = v_idempotency_key;

  RETURN v_result;
EXCEPTION
  WHEN OTHERS THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'server_error',
      'error', 'Failed to record payment.'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION record_fee_refund(
  p_tenant_id UUID,
  p_ledger_id UUID,
  p_amount NUMERIC,
  p_reason TEXT,
  p_refunded_by UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_ledger RECORD;
  v_total_paid NUMERIC;
  v_total_refunded NUMERIC;
  v_net NUMERIC;
  v_status TEXT;
  v_receipt TEXT;
  v_txn_id UUID;
BEGIN
  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_paid
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id AND tenant_id = p_tenant_id AND transaction_type = 'payment';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_refunded
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id AND tenant_id = p_tenant_id AND transaction_type = 'refund';

  v_net := v_total_paid - v_total_refunded;

  IF p_amount > v_net THEN
    RETURN jsonb_build_object('error', 'Refund amount exceeds net paid amount');
  END IF;

  v_receipt := 'RFD-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  PERFORM set_config('app.finance_payment_mutation', 'on', true);

  INSERT INTO fee_transactions (
    tenant_id, ledger_id, amount, payment_method,
    transaction_ref, received_by, received_at, receipt_number, transaction_type
  ) VALUES (
    p_tenant_id, p_ledger_id, p_amount, 'refund',
    COALESCE(p_reason, 'Staff correction'), p_refunded_by, now(), v_receipt, 'refund'
  ) RETURNING id INTO v_txn_id;

  v_net := v_net - p_amount;

  v_status := CASE
    WHEN v_net <= 0 THEN 'pending'
    WHEN v_net >= v_ledger.amount THEN 'paid'
    ELSE 'partial'
  END;

  UPDATE fee_ledgers
  SET status = v_status,
      paid_amount = GREATEST(v_net, 0)
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'net_paid', v_net
  );
END;
$$;

CREATE OR REPLACE FUNCTION generate_invoice_for_payment(
  p_payment_id UUID,
  p_billing_event_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_payment        RECORD;
  v_invoice_number TEXT;
  v_invoice_id     UUID;
  v_existing_id    UUID;
  v_taxable        DECIMAL(12,2);
  v_gst_amount     DECIMAL(12,2);
  v_total_amount   DECIMAL(12,2);
  v_gst_rate       CONSTANT DECIMAL(5,2) := 18.00;
BEGIN
  SELECT id INTO v_existing_id FROM invoices WHERE payment_id = p_payment_id;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'invoice_id', v_existing_id, 'reused', true);
  END IF;

  SELECT id, school_id, subscription_id, amount
  INTO v_payment
  FROM payments
  WHERE id = p_payment_id AND status = 'success';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Payment not found or not in success status');
  END IF;

  v_total_amount := ROUND(v_payment.amount, 2);
  v_taxable := ROUND(v_total_amount / (1 + (v_gst_rate / 100.0)), 2);
  v_gst_amount := v_total_amount - v_taxable;

  v_invoice_number := generate_invoice_number();

  INSERT INTO invoices (
    invoice_number,
    school_id,
    subscription_id,
    payment_id,
    billing_event_id,
    taxable_amount,
    gst_rate,
    gst_amount,
    total_amount
  ) VALUES (
    v_invoice_number,
    v_payment.school_id,
    v_payment.subscription_id,
    v_payment.id,
    p_billing_event_id,
    v_taxable,
    v_gst_rate,
    v_gst_amount,
    v_total_amount
  )
  RETURNING id INTO v_invoice_id;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_number,
    'reused', false
  );
END;
$$;

WITH invoice_recalc AS (
  SELECT
    p.id AS payment_id,
    ROUND(p.amount, 2) AS total_amount,
    ROUND(ROUND(p.amount, 2) / 1.18, 2) AS taxable_amount
  FROM payments p
)
UPDATE invoices i
SET taxable_amount = ir.taxable_amount,
    gst_amount = ir.total_amount - ir.taxable_amount,
    total_amount = ir.total_amount
FROM invoice_recalc ir
WHERE i.payment_id = ir.payment_id
  AND (
    i.taxable_amount IS DISTINCT FROM ir.taxable_amount
    OR i.gst_amount IS DISTINCT FROM (ir.total_amount - ir.taxable_amount)
    OR i.total_amount IS DISTINCT FROM ir.total_amount
  );

COMMIT;