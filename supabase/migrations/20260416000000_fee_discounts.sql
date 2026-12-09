-- Migration: fee discounts and discounted final amount computation
-- Date: 2026-04-16

BEGIN;

CREATE TABLE public.fee_discounts (
	id UUID DEFAULT gen_random_uuid() NOT NULL,
	ledger_id UUID NOT NULL,
	discount_type TEXT NOT NULL,
	discount_value NUMERIC(12,2) NOT NULL,
	reason TEXT,
	created_by UUID,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT fee_discounts_pkey PRIMARY KEY (id),
	CONSTRAINT fee_discounts_discount_type_check CHECK (discount_type IN ('percentage', 'fixed')),
	CONSTRAINT fee_discounts_discount_value_check CHECK (
		(discount_type = 'percentage' AND discount_value >= 0 AND discount_value <= 100)
		OR
		(discount_type = 'fixed' AND discount_value >= 0)
	),
	CONSTRAINT fee_discounts_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.fee_ledgers(id)
);

CREATE INDEX idx_fee_discounts_ledger_id
	ON public.fee_discounts (ledger_id);

CREATE OR REPLACE FUNCTION public.guard_fee_discount_mutations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
	IF current_setting('app.finance_fee_discount_mutation', true) = 'on' THEN
		IF TG_OP = 'DELETE' THEN
			RETURN OLD;
		END IF;

		RETURN NEW;
	END IF;

	IF TG_OP = 'INSERT' THEN
		RAISE EXCEPTION 'Direct fee discount inserts are not allowed. Use apply_fee_discount.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_discount_insert_rpc_required';
	END IF;

	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'Direct fee discount deletes are not allowed. Use remove_fee_discount.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_discount_delete_rpc_required';
	END IF;

	RAISE EXCEPTION 'Direct fee discount updates are not allowed. Use apply_fee_discount or remove_fee_discount.'
		USING ERRCODE = 'P0001', DETAIL = 'fee_discount_update_forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_discount_mutations ON public.fee_discounts;

CREATE TRIGGER trg_fee_discount_mutations
BEFORE INSERT OR UPDATE OR DELETE ON public.fee_discounts
FOR EACH ROW
EXECUTE FUNCTION public.guard_fee_discount_mutations();

CREATE OR REPLACE FUNCTION public.compute_final_amount(p_ledger_id UUID)
RETURNS NUMERIC
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_base_amount NUMERIC(12,2);
	v_total_discounts NUMERIC(12,2) := 0;
BEGIN
	SELECT amount
	INTO v_base_amount
	FROM public.fee_ledgers
	WHERE id = p_ledger_id;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'Fee ledger not found: %', p_ledger_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_not_found';
	END IF;

	SELECT COALESCE(SUM(
		CASE
			WHEN discount_type = 'percentage' THEN ROUND((v_base_amount * discount_value) / 100.0, 2)
			ELSE discount_value
		END
	), 0)
	INTO v_total_discounts
	FROM public.fee_discounts
	WHERE ledger_id = p_ledger_id;

	RETURN ROUND(GREATEST(v_base_amount - v_total_discounts, 0), 2);
END;
$$;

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
	v_final_amount NUMERIC := 0;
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
	v_final_amount := public.compute_final_amount(p_ledger_id);

	IF v_ledger.status = 'cancelled' THEN
		v_status := 'cancelled';
	ELSIF v_total_paid >= v_final_amount THEN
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

CREATE OR REPLACE FUNCTION public.record_fee_payment(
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
BEGIN
	IF p_amount IS NULL OR p_amount <= 0 THEN
		RETURN jsonb_build_object('error', 'Payment amount must be positive');
	END IF;

	SELECT id, amount, status
	INTO v_ledger
	FROM fee_ledgers
	WHERE id = p_ledger_id
		AND tenant_id = p_tenant_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RETURN jsonb_build_object('error', 'Fee ledger not found');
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
		RETURN jsonb_build_object('error', 'This fee has already been fully paid');
	END IF;

	IF p_amount > v_remaining_due THEN
		RETURN jsonb_build_object('error', 'Payment exceeds balance due');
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
		WHEN v_net_paid >= v_final_amount THEN 'paid'
		WHEN v_net_paid > 0 THEN 'partial'
		ELSE 'pending'
	END;

	UPDATE fee_ledgers
	SET status = v_status,
		paid_amount = GREATEST(v_net_paid, 0)
	WHERE id = p_ledger_id
		AND tenant_id = p_tenant_id;

	RETURN jsonb_build_object(
		'success', true,
		'transaction_id', v_txn_id,
		'receipt_number', v_receipt,
		'new_status', v_status,
		'total_paid', v_net_paid
	);
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_fee_discount(
	p_ledger_id UUID,
	p_type TEXT,
	p_value NUMERIC,
	p_reason TEXT,
	p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_tenant_id UUID := public.requesting_tenant_id();
	v_role TEXT := public.requesting_user_role();
	v_user_id UUID := auth.uid();
	v_actor_profile_id UUID;
	v_discount_type TEXT := lower(NULLIF(trim(COALESCE(p_type, '')), ''));
	v_reason TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
	v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
	v_cached_action TEXT;
	v_cached_result JSONB;
	v_result JSONB;
	v_guard RECORD;
	v_ledger RECORD;
	v_total_payments NUMERIC := 0;
	v_total_refunds NUMERIC := 0;
	v_net_paid NUMERIC := 0;
	v_current_final_amount NUMERIC := 0;
	v_discount_id UUID;
	v_status TEXT;
	v_final_amount NUMERIC;
BEGIN
	IF v_tenant_id IS NULL OR v_role IS NULL OR v_user_id IS NULL THEN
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
			'error', 'You do not have permission to apply fee discounts.'
		);
	END IF;

	IF v_idempotency_key IS NULL THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'idempotency_key_required',
			'error', 'Idempotency key is required for fee discounts.'
		);
	END IF;

	IF v_discount_type NOT IN ('percentage', 'fixed') THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'invalid_discount_type',
			'error', 'Discount type must be percentage or fixed.'
		);
	END IF;

	IF p_value IS NULL OR p_value < 0 THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'invalid_discount_value',
			'error', 'Discount value must be non-negative.'
		);
	END IF;

	IF v_discount_type = 'percentage' AND p_value > 100 THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'invalid_discount_value',
			'error', 'Percentage discount cannot exceed 100.'
		);
	END IF;

	SELECT action, result
	INTO v_cached_action, v_cached_result
	FROM public.idempotency_keys
	WHERE tenant_id = v_tenant_id
		AND key = v_idempotency_key
	LIMIT 1;

	IF FOUND THEN
		IF v_cached_action IS DISTINCT FROM 'applyFeeDiscount' THEN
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
			'error', 'This discount request is already being processed.'
		);
	END IF;

	BEGIN
		INSERT INTO public.idempotency_keys (tenant_id, key, action)
		VALUES (v_tenant_id, v_idempotency_key, 'applyFeeDiscount');
	EXCEPTION
		WHEN unique_violation THEN
			SELECT action, result
			INTO v_cached_action, v_cached_result
			FROM public.idempotency_keys
			WHERE tenant_id = v_tenant_id
				AND key = v_idempotency_key
			LIMIT 1;

			IF v_cached_action IS DISTINCT FROM 'applyFeeDiscount' THEN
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
				'error', 'This discount request is already being processed.'
			);
	END;

	SELECT p.id
	INTO v_actor_profile_id
	FROM public.profiles p
	WHERE p.tenant_id = v_tenant_id
		AND p.user_id = v_user_id
	LIMIT 1;

	IF v_actor_profile_id IS NULL THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'actor_not_found',
			'error', 'Authenticated actor profile not found.'
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = v_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	SELECT fl.id, fl.tenant_id, fl.student_id, fl.status
	INTO v_ledger
	FROM public.fee_ledgers fl
	WHERE fl.id = p_ledger_id
		AND fl.tenant_id = v_tenant_id
	FOR UPDATE;

	IF NOT FOUND THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'fee_not_found',
			'error', 'Fee ledger not found.'
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = v_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	IF v_ledger.status = 'cancelled' THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'fee_cancelled',
			'error', 'Cancelled fee ledgers cannot receive discounts.'
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = v_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	SELECT *
	INTO v_guard
	FROM public.evaluate_student_finance_guard(v_tenant_id, v_ledger.student_id, 'discount');

	IF NOT COALESCE(v_guard.allowed, false) THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'student_lifecycle_blocked',
			'error', format('Cannot apply discount for student in %s status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')),
			'enrollment_status', v_guard.enrollment_status
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = v_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	IF v_guard.enrollment_status = 'SUSPENDED' THEN
		PERFORM public.log_finance_lifecycle_decision(
			v_tenant_id,
			v_ledger.student_id,
			'finance.discount.suspended_allowed',
			v_guard.enrollment_status,
			v_guard.policy_reason
		);
	END IF;

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_payments
	FROM public.fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = v_tenant_id
		AND COALESCE(transaction_type, 'payment') = 'payment';

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_refunds
	FROM public.fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = v_tenant_id
		AND COALESCE(transaction_type, 'payment') = 'refund';

	v_net_paid := GREATEST(v_total_payments - v_total_refunds, 0);
	v_current_final_amount := public.compute_final_amount(p_ledger_id);

	IF v_net_paid > 0 AND v_net_paid >= v_current_final_amount THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'discount_not_allowed_after_full_payment',
			'error', 'Discount cannot be applied after the fee is fully paid.'
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = v_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	PERFORM set_config('app.finance_fee_discount_mutation', 'on', true);

	INSERT INTO public.fee_discounts (
		ledger_id,
		discount_type,
		discount_value,
		reason,
		created_by
	) VALUES (
		p_ledger_id,
		v_discount_type,
		ROUND(p_value, 2),
		v_reason,
		v_actor_profile_id
	)
	RETURNING id INTO v_discount_id;

	v_status := public.recompute_fee_status(p_ledger_id);
	v_final_amount := public.compute_final_amount(p_ledger_id);

	v_result := jsonb_build_object(
		'success', true,
		'discount_id', v_discount_id,
		'ledger_id', p_ledger_id,
		'new_status', v_status,
		'final_amount', v_final_amount
	);

	UPDATE public.idempotency_keys
	SET result = v_result
	WHERE tenant_id = v_tenant_id
		AND key = v_idempotency_key;

	RETURN v_result;
EXCEPTION
	WHEN OTHERS THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'server_error',
			'error', 'Failed to apply fee discount.'
		);

		IF v_tenant_id IS NOT NULL AND v_idempotency_key IS NOT NULL THEN
			UPDATE public.idempotency_keys
			SET result = v_result
			WHERE tenant_id = v_tenant_id
				AND key = v_idempotency_key;
		END IF;

		RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.remove_fee_discount(
	p_discount_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_tenant_id UUID := public.requesting_tenant_id();
	v_role TEXT := public.requesting_user_role();
	v_user_id UUID := auth.uid();
	v_discount RECORD;
	v_guard RECORD;
	v_total_payments NUMERIC := 0;
	v_total_refunds NUMERIC := 0;
	v_net_paid NUMERIC := 0;
	v_final_amount NUMERIC := 0;
	v_status TEXT;
BEGIN
	IF v_tenant_id IS NULL OR v_role IS NULL OR v_user_id IS NULL THEN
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
			'error', 'You do not have permission to remove fee discounts.'
		);
	END IF;

	SELECT fd.id,
		fd.ledger_id,
		fl.student_id,
		fl.status,
		fl.tenant_id
	INTO v_discount
	FROM public.fee_discounts fd
	JOIN public.fee_ledgers fl
		ON fl.id = fd.ledger_id
	WHERE fd.id = p_discount_id
		AND fl.tenant_id = v_tenant_id
	FOR UPDATE OF fd, fl;

	IF NOT FOUND THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'discount_not_found',
			'error', 'Fee discount not found.'
		);
	END IF;

	IF v_discount.status = 'cancelled' THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'fee_cancelled',
			'error', 'Cancelled fee ledgers cannot remove discounts.'
		);
	END IF;

	SELECT *
	INTO v_guard
	FROM public.evaluate_student_finance_guard(v_tenant_id, v_discount.student_id, 'discount_removal');

	IF NOT COALESCE(v_guard.allowed, false) THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'student_lifecycle_blocked',
			'error', format('Cannot remove discount for student in %s status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')),
			'enrollment_status', v_guard.enrollment_status
		);
	END IF;

	IF v_guard.enrollment_status = 'SUSPENDED' THEN
		PERFORM public.log_finance_lifecycle_decision(
			v_tenant_id,
			v_discount.student_id,
			'finance.discount_removal.suspended_allowed',
			v_guard.enrollment_status,
			v_guard.policy_reason
		);
	END IF;

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_payments
	FROM public.fee_transactions
	WHERE ledger_id = v_discount.ledger_id
		AND tenant_id = v_tenant_id
		AND COALESCE(transaction_type, 'payment') = 'payment';

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_refunds
	FROM public.fee_transactions
	WHERE ledger_id = v_discount.ledger_id
		AND tenant_id = v_tenant_id
		AND COALESCE(transaction_type, 'payment') = 'refund';

	v_net_paid := GREATEST(v_total_payments - v_total_refunds, 0);
	v_final_amount := public.compute_final_amount(v_discount.ledger_id);

	IF v_net_paid > 0 AND v_net_paid >= v_final_amount THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'discount_removal_not_allowed',
			'error', 'Discount can be removed only before payment or while the fee is partially paid.'
		);
	END IF;

	PERFORM set_config('app.finance_fee_discount_mutation', 'on', true);

	DELETE FROM public.fee_discounts
	WHERE id = p_discount_id;

	v_status := public.recompute_fee_status(v_discount.ledger_id);
	v_final_amount := public.compute_final_amount(v_discount.ledger_id);

	RETURN jsonb_build_object(
		'success', true,
		'removed_discount_id', p_discount_id,
		'ledger_id', v_discount.ledger_id,
		'new_status', v_status,
		'final_amount', v_final_amount
	);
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
	v_final_amount NUMERIC;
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

	v_status := CASE
		WHEN v_net_paid >= v_final_amount THEN 'paid'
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
	v_final_amount NUMERIC;
	v_status TEXT;
	v_receipt TEXT;
	v_txn_id UUID;
BEGIN
	SELECT id, amount, status
	INTO v_ledger
	FROM fee_ledgers
	WHERE id = p_ledger_id
		AND tenant_id = p_tenant_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RETURN jsonb_build_object('error', 'Fee ledger not found');
	END IF;

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_paid
	FROM fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = p_tenant_id
		AND transaction_type = 'payment';

	SELECT COALESCE(SUM(amount), 0)
	INTO v_total_refunded
	FROM fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = p_tenant_id
		AND transaction_type = 'refund';

	v_net := v_total_paid - v_total_refunded;
	v_final_amount := public.compute_final_amount(p_ledger_id);

	IF p_amount > v_net THEN
		RETURN jsonb_build_object('error', 'Refund amount exceeds net paid amount');
	END IF;

	v_receipt := 'RFD-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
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
		'refund',
		COALESCE(p_reason, 'Staff correction'),
		p_refunded_by,
		now(),
		v_receipt,
		'refund'
	)
	RETURNING id INTO v_txn_id;

	v_net := v_net - p_amount;

	v_status := CASE
		WHEN v_net <= 0 THEN 'pending'
		WHEN v_net >= v_final_amount THEN 'paid'
		ELSE 'partial'
	END;

	UPDATE fee_ledgers
	SET status = v_status,
		paid_amount = GREATEST(v_net, 0)
	WHERE id = p_ledger_id
		AND tenant_id = p_tenant_id;

	RETURN jsonb_build_object(
		'success', true,
		'transaction_id', v_txn_id,
		'receipt_number', v_receipt,
		'new_status', v_status,
		'net_paid', v_net
	);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_fee_discount_ledger_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_ledger_id UUID;
BEGIN
	v_ledger_id := COALESCE(NEW.ledger_id, OLD.ledger_id);

	PERFORM set_config('app.finance_payment_mutation', 'on', true);
	PERFORM public.recompute_fee_status(v_ledger_id);

	IF TG_OP = 'UPDATE' AND NEW.ledger_id IS DISTINCT FROM OLD.ledger_id THEN
		PERFORM public.recompute_fee_status(OLD.ledger_id);
	END IF;

	IF TG_OP = 'DELETE' THEN
		RETURN OLD;
	END IF;

	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_discounts_sync_status ON public.fee_discounts;

CREATE TRIGGER trg_fee_discounts_sync_status
AFTER INSERT OR UPDATE OR DELETE ON public.fee_discounts
FOR EACH ROW
EXECUTE FUNCTION public.sync_fee_discount_ledger_status();

COMMIT;