-- Migration: fee lifecycle rpcs
-- Date: 2026-04-15

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_fee_ledger_payment_mutations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'Direct fee ledger deletes are not allowed. Use cancel_fee_ledger_atomic.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_ledger_delete_forbidden';
	END IF;

	IF current_setting('app.finance_payment_mutation', true) = 'on'
			OR current_setting('app.finance_fee_lifecycle_mutation', true) = 'on' THEN
		RETURN NEW;
	END IF;

	IF TG_OP = 'INSERT' THEN
		RAISE EXCEPTION 'Direct fee ledger inserts are not allowed. Use create_fee_ledger_atomic.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_ledger_create_rpc_required';
	END IF;

	RAISE EXCEPTION 'Direct fee ledger updates are not allowed. Use cancel_fee_ledger_atomic, record_fee_payment, or record_fee_refund.'
		USING ERRCODE = 'P0001', DETAIL = 'fee_ledger_update_rpc_required';
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_ledger_payment_mutations ON public.fee_ledgers;

CREATE TRIGGER trg_fee_ledger_payment_mutations
BEFORE INSERT OR UPDATE OR DELETE ON public.fee_ledgers
FOR EACH ROW
EXECUTE FUNCTION public.guard_fee_ledger_payment_mutations();

CREATE OR REPLACE FUNCTION public.create_fee_ledger_atomic(
	p_tenant_id UUID,
	p_student_id UUID,
	p_fee_type TEXT,
	p_amount NUMERIC,
	p_due_date DATE,
	p_academic_year TEXT,
	p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_fee_type TEXT := lower(NULLIF(trim(COALESCE(p_fee_type, '')), ''));
	v_academic_year TEXT := NULLIF(trim(COALESCE(p_academic_year, '')), '');
	v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
	v_cached_action TEXT;
	v_cached_result JSONB;
	v_result JSONB;
	v_guard RECORD;
	v_existing_ledger RECORD;
	v_ledger_id UUID;
	v_status TEXT := 'pending';
	v_lock_key TEXT;
BEGIN
	IF v_idempotency_key IS NULL THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'idempotency_key_required',
			'error', 'Idempotency key is required for fee creation.'
		);
	END IF;

	IF p_tenant_id IS NULL OR p_student_id IS NULL THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'invalid_request',
			'error', 'Tenant and student are required.'
		);
	END IF;

	IF v_fee_type IS NULL OR v_academic_year IS NULL OR p_due_date IS NULL THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'invalid_request',
			'error', 'Fee type, due date, and academic year are required.'
		);
	END IF;

	IF p_amount IS NULL OR p_amount <= 0 THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'invalid_amount',
			'error', 'Fee amount must be positive.'
		);
	END IF;

	SELECT action, result
	INTO v_cached_action, v_cached_result
	FROM public.idempotency_keys
	WHERE tenant_id = p_tenant_id
		AND key = v_idempotency_key
	LIMIT 1;

	IF FOUND THEN
		IF v_cached_action IS DISTINCT FROM 'createFeeLedger' THEN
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
			'error', 'This fee creation request is already being processed.'
		);
	END IF;

	BEGIN
		INSERT INTO public.idempotency_keys (tenant_id, key, action)
		VALUES (p_tenant_id, v_idempotency_key, 'createFeeLedger');
	EXCEPTION
		WHEN unique_violation THEN
			SELECT action, result
			INTO v_cached_action, v_cached_result
			FROM public.idempotency_keys
			WHERE tenant_id = p_tenant_id
				AND key = v_idempotency_key
			LIMIT 1;

			IF v_cached_action IS DISTINCT FROM 'createFeeLedger' THEN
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
				'error', 'This fee creation request is already being processed.'
			);
	END;

	SELECT *
	INTO v_guard
	FROM public.evaluate_student_finance_guard(p_tenant_id, p_student_id, 'fee_creation');

	IF NOT COALESCE(v_guard.allowed, false) THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'student_lifecycle_blocked',
			'error', format('Cannot create fee ledger for student in %s status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')),
			'enrollment_status', v_guard.enrollment_status
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = p_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	v_lock_key := concat_ws(':', 'fee_ledger', p_tenant_id::TEXT, p_student_id::TEXT, v_fee_type, p_due_date::TEXT, v_academic_year);
	PERFORM pg_advisory_xact_lock(hashtext(v_lock_key));

	SELECT id, status
	INTO v_existing_ledger
	FROM public.fee_ledgers
	WHERE tenant_id = p_tenant_id
		AND student_id = p_student_id
		AND fee_type = v_fee_type
		AND due_date = p_due_date
		AND academic_year = v_academic_year
		AND status <> 'cancelled'
	LIMIT 1
	FOR UPDATE;

	IF FOUND THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'fee_already_exists',
			'error', 'A matching fee ledger already exists.',
			'existing_ledger_id', v_existing_ledger.id,
			'existing_status', v_existing_ledger.status
		);

		UPDATE public.idempotency_keys
		SET result = v_result
		WHERE tenant_id = p_tenant_id
			AND key = v_idempotency_key;

		RETURN v_result;
	END IF;

	PERFORM set_config('app.finance_fee_lifecycle_mutation', 'on', true);

	INSERT INTO public.fee_ledgers (
		tenant_id,
		student_id,
		fee_type,
		amount,
		due_date,
		academic_year,
		status,
		paid_amount
	) VALUES (
		p_tenant_id,
		p_student_id,
		v_fee_type,
		p_amount,
		p_due_date,
		v_academic_year,
		'pending',
		0
	)
	RETURNING id INTO v_ledger_id;

	v_result := jsonb_build_object(
		'success', true,
		'ledger_id', v_ledger_id,
		'status', v_status
	);

	UPDATE public.idempotency_keys
	SET result = v_result
	WHERE tenant_id = p_tenant_id
		AND key = v_idempotency_key;

	RETURN v_result;
EXCEPTION
	WHEN OTHERS THEN
		v_result := jsonb_build_object(
			'success', false,
			'code', 'server_error',
			'error', 'Failed to create fee ledger.'
		);

		IF v_idempotency_key IS NOT NULL AND p_tenant_id IS NOT NULL THEN
			UPDATE public.idempotency_keys
			SET result = v_result
			WHERE tenant_id = p_tenant_id
				AND key = v_idempotency_key;
		END IF;

		RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_fee_ledger_atomic(
	p_ledger_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_ledger RECORD;
	v_transaction_count BIGINT;
BEGIN
	SELECT id, tenant_id, status
	INTO v_ledger
	FROM public.fee_ledgers
	WHERE id = p_ledger_id
	FOR UPDATE;

	IF NOT FOUND THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'fee_not_found',
			'error', 'Fee ledger not found.'
		);
	END IF;

	IF v_ledger.status = 'cancelled' THEN
		RETURN jsonb_build_object(
			'success', true,
			'ledger_id', v_ledger.id,
			'new_status', 'cancelled',
			'duplicate', true
		);
	END IF;

	SELECT COUNT(*)
	INTO v_transaction_count
	FROM public.fee_transactions
	WHERE ledger_id = p_ledger_id
		AND tenant_id = v_ledger.tenant_id;

	IF v_transaction_count > 0 THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'fee_has_transactions',
			'error', 'Fee ledger with transactions cannot be cancelled.'
		);
	END IF;

	PERFORM set_config('app.finance_fee_lifecycle_mutation', 'on', true);

	UPDATE public.fee_ledgers
	SET status = 'cancelled'
	WHERE id = p_ledger_id;

	RETURN jsonb_build_object(
		'success', true,
		'ledger_id', v_ledger.id,
		'new_status', 'cancelled'
	);
END;
$$;

COMMIT;
