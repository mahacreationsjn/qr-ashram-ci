-- Migration: persist fee installment allocations in payment rpc
-- Date: 2026-04-17

BEGIN;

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
	v_final_amount NUMERIC;
	v_status TEXT;
	v_receipt TEXT;
	v_txn_id UUID;
	v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
	v_cached_action TEXT;
	v_cached_result JSONB;
	v_result JSONB;
	v_guard RECORD;
	v_remaining_payment NUMERIC(12,2);
	v_installment_due NUMERIC(12,2);
	v_installment_count INTEGER := 0;
	v_applied_amount NUMERIC(12,2);
	v_installment RECORD;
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

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_paid
	FROM fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = p_tenant_id
		AND COALESCE(transaction_type, 'payment') = 'payment';

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_refunded
	FROM fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = p_tenant_id
		AND COALESCE(transaction_type, 'payment') = 'refund';

	v_net_paid := v_total_paid - v_total_refunded;
	v_final_amount := public.compute_final_amount(p_ledger_id);
	v_remaining_due := v_final_amount - v_net_paid;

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
	v_remaining_payment := ROUND(p_amount, 2);

	SELECT COUNT(*)
	INTO v_installment_count
	FROM public.fee_installments
	WHERE ledger_id = p_ledger_id;

	IF v_installment_count > 0 THEN
		FOR v_installment IN
			SELECT id, amount, paid_amount
			FROM public.fee_installments
			WHERE ledger_id = p_ledger_id
			ORDER BY sequence
			FOR UPDATE
		LOOP
			EXIT WHEN v_remaining_payment <= 0;

			v_installment_due := ROUND(v_installment.amount - v_installment.paid_amount, 2);

			IF v_installment_due <= 0 THEN
				CONTINUE;
			END IF;

			v_applied_amount := LEAST(v_remaining_payment, v_installment_due);

			INSERT INTO public.fee_installment_allocations (
				transaction_id,
				installment_id,
				amount
			) VALUES (
				v_txn_id,
				v_installment.id,
				v_applied_amount
			);

			UPDATE public.fee_installments
			SET paid_amount = ROUND(paid_amount + v_applied_amount, 2)
			WHERE id = v_installment.id;

			UPDATE public.fee_installments
			SET status = public.compute_installment_status(v_installment.id)
			WHERE id = v_installment.id;

			v_remaining_payment := ROUND(v_remaining_payment - v_applied_amount, 2);
		END LOOP;

		IF v_remaining_payment > 0 THEN
			RAISE EXCEPTION 'Installment allocation left unallocated payment (%) for ledger %.', v_remaining_payment, p_ledger_id
				USING ERRCODE = 'P0001', DETAIL = 'fee_installment_allocation_incomplete';
		END IF;

		PERFORM public.validate_fee_payment_allocation_total(v_txn_id, p_amount);
	END IF;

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

COMMIT;