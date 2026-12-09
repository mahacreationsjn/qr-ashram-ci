-- Migration: fee lifecycle status state
-- Date: 2026-04-15

BEGIN;

ALTER TABLE public.fee_ledgers
	ADD COLUMN IF NOT EXISTS status TEXT;

UPDATE public.fee_ledgers
SET status = 'pending'
WHERE status IS NULL;

ALTER TABLE public.fee_ledgers
	ALTER COLUMN status SET DEFAULT 'pending';

ALTER TABLE public.fee_ledgers
	ALTER COLUMN status SET NOT NULL;

ALTER TABLE public.fee_ledgers
	DROP CONSTRAINT IF EXISTS fee_ledgers_status_check;

ALTER TABLE public.fee_ledgers
	ADD CONSTRAINT fee_ledgers_status_check
	CHECK (status IN ('pending', 'partial', 'paid', 'overdue', 'cancelled'));

CREATE OR REPLACE FUNCTION public.recompute_fee_status(p_ledger_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_ledger public.fee_ledgers%ROWTYPE;
	v_total_payments NUMERIC := 0;
	v_total_refunds NUMERIC := 0;
	v_total_paid NUMERIC := 0;
	v_status TEXT;
BEGIN
	SELECT *
	INTO v_ledger
	FROM public.fee_ledgers
	WHERE id = p_ledger_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'Fee ledger not found: %', p_ledger_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_not_found';
	END IF;

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_payments
	FROM public.fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = v_ledger.tenant_id
		AND COALESCE(transaction_type, 'payment') = 'payment';

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_refunds
	FROM public.fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = v_ledger.tenant_id
		AND COALESCE(transaction_type, 'payment') = 'refund';

	v_total_paid := GREATEST(v_total_payments - v_total_refunds, 0);

	IF v_ledger.status = 'cancelled' THEN
		v_status := 'cancelled';
	ELSIF v_total_paid >= v_ledger.amount THEN
		v_status := 'paid';
	ELSIF v_ledger.due_date < now()::date THEN
		v_status := 'overdue';
	ELSIF v_total_paid > 0 THEN
		v_status := 'partial';
	ELSE
		v_status := 'pending';
	END IF;

	PERFORM set_config('app.finance_payment_mutation', 'on', true);

	UPDATE public.fee_ledgers
	SET status = v_status,
			paid_amount = v_total_paid
	WHERE id = p_ledger_id;

	RETURN v_status;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_fee_ledger_payment_mutations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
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
		RAISE EXCEPTION 'Direct fee ledger status updates are not allowed. Use recompute_fee_status, record_fee_payment, or record_fee_refund.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_payment_rpc_required';
	END IF;

	RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.record_fee_payment(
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
SET search_path TO 'public'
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

	IF v_ledger.status = 'cancelled' THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'fee_cancelled',
			'error', 'Cancelled fee ledgers cannot receive payments.'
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
	v_status := public.recompute_fee_status(p_ledger_id);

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

CREATE OR REPLACE FUNCTION public.record_fee_refund(
	p_tenant_id UUID,
	p_ledger_id UUID,
	p_amount NUMERIC,
	p_reason TEXT,
	p_refunded_by UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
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
	v_status := public.recompute_fee_status(p_ledger_id);

	RETURN jsonb_build_object(
		'success', true,
		'transaction_id', v_txn_id,
		'receipt_number', v_receipt,
		'new_status', v_status,
		'net_paid', v_net
	);
END;
$$;

SELECT public.recompute_fee_status(id)
FROM public.fee_ledgers;

COMMIT;
