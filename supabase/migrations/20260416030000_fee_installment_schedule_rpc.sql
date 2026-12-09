-- Migration: fee installment schedule rpc and write guard
-- Date: 2026-04-16

BEGIN;

CREATE OR REPLACE FUNCTION public.guard_fee_installment_mutations()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
	IF current_setting('app.finance_fee_installment_mutation', true) = 'on'
		OR current_setting('app.finance_payment_mutation', true) = 'on' THEN
		IF TG_OP = 'DELETE' THEN
			RETURN OLD;
		END IF;

		RETURN NEW;
	END IF;

	IF TG_OP = 'INSERT' THEN
		RAISE EXCEPTION 'Direct fee installment inserts are not allowed. Use create_fee_installment_schedule.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_insert_rpc_required';
	END IF;

	IF TG_OP = 'DELETE' THEN
		RAISE EXCEPTION 'Direct fee installment deletes are not allowed. Use create_fee_installment_schedule.'
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_delete_rpc_required';
	END IF;

	RAISE EXCEPTION 'Direct fee installment updates are not allowed. Use fee lifecycle RPCs.'
		USING ERRCODE = 'P0001', DETAIL = 'fee_installment_update_rpc_required';
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_installment_mutations ON public.fee_installments;

CREATE TRIGGER trg_fee_installment_mutations
BEFORE INSERT OR UPDATE OR DELETE ON public.fee_installments
FOR EACH ROW
EXECUTE FUNCTION public.guard_fee_installment_mutations();

CREATE OR REPLACE FUNCTION public.create_fee_installment_schedule(
	p_ledger_id UUID,
	p_installments JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_tenant_id UUID := public.requesting_tenant_id();
	v_role TEXT := public.requesting_user_role();
	v_ledger RECORD;
	v_final_amount NUMERIC(12,2);
	v_total_amount NUMERIC(12,2) := 0;
	v_installment JSONB;
	v_sequence INTEGER;
	v_amount NUMERIC(12,2);
	v_due_date TIMESTAMP WITH TIME ZONE;
	v_items JSONB;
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
			'error', 'You do not have permission to create installment schedules.'
		);
	END IF;

	IF p_installments IS NULL OR jsonb_typeof(p_installments) <> 'array' OR jsonb_array_length(p_installments) = 0 THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'validation_failed',
			'error', 'At least one installment is required.'
		);
	END IF;

	SELECT fl.id, fl.status, fl.tenant_id
	INTO v_ledger
	FROM public.fee_ledgers fl
	WHERE fl.id = p_ledger_id
		AND fl.tenant_id = v_tenant_id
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
			'success', false,
			'code', 'fee_cancelled',
			'error', 'Cancelled fee ledgers cannot receive installments.'
		);
	END IF;

	IF EXISTS (
		SELECT 1
		FROM public.fee_installments
		WHERE ledger_id = p_ledger_id
	) THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'installments_already_exist',
			'error', 'Installment schedule already exists for this fee ledger.'
		);
	END IF;

	IF EXISTS (
		SELECT 1
		FROM (
			SELECT (item ->> 'sequence')::INT AS sequence_value
			FROM jsonb_array_elements(p_installments) AS item
		) sequences
		GROUP BY sequence_value
		HAVING COUNT(*) > 1
	) THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'duplicate_installment_sequence',
			'error', 'Installment sequences must be unique.'
		);
	END IF;

	v_final_amount := public.compute_final_amount(p_ledger_id);

	FOR v_installment IN
		SELECT value
		FROM jsonb_array_elements(p_installments)
	LOOP
		BEGIN
			v_sequence := (v_installment ->> 'sequence')::INT;
			v_amount := ROUND((v_installment ->> 'amount')::NUMERIC, 2);
			v_due_date := (v_installment ->> 'dueDate')::TIMESTAMP WITH TIME ZONE;
		EXCEPTION
			WHEN OTHERS THEN
				RETURN jsonb_build_object(
					'success', false,
					'code', 'validation_failed',
					'error', 'Invalid installment payload.'
				);
		END;

		IF v_sequence IS NULL OR v_sequence <= 0 OR v_amount IS NULL OR v_amount <= 0 OR v_due_date IS NULL THEN
			RETURN jsonb_build_object(
				'success', false,
				'code', 'validation_failed',
				'error', 'Each installment requires positive sequence, amount, and due date.'
			);
		END IF;

		v_total_amount := ROUND(v_total_amount + v_amount, 2);
	END LOOP;

	IF v_total_amount <> ROUND(v_final_amount, 2) THEN
		RETURN jsonb_build_object(
			'success', false,
			'code', 'installment_total_mismatch',
			'error', 'Installment total must equal final amount.',
			'final_amount', v_final_amount,
			'total_scheduled', v_total_amount
		);
	END IF;

	PERFORM set_config('app.finance_fee_installment_mutation', 'on', true);

	INSERT INTO public.fee_installments (ledger_id, sequence, amount, due_date)
	SELECT
		p_ledger_id,
		(item ->> 'sequence')::INT,
		ROUND((item ->> 'amount')::NUMERIC, 2),
		(item ->> 'dueDate')::TIMESTAMP WITH TIME ZONE
	FROM jsonb_array_elements(p_installments) AS item;

	PERFORM public.validate_installment_total(p_ledger_id);

	SELECT COALESCE(
		jsonb_agg(
			jsonb_build_object(
				'id', fi.id,
				'ledger_id', fi.ledger_id,
				'sequence', fi.sequence,
				'amount', fi.amount,
				'paid_amount', fi.paid_amount,
				'due_date', fi.due_date,
				'status', public.compute_installment_status(fi.id),
				'created_at', fi.created_at
			)
			ORDER BY fi.sequence
		),
		'[]'::jsonb
	)
	INTO v_items
	FROM public.fee_installments fi
	WHERE fi.ledger_id = p_ledger_id;

	RETURN jsonb_build_object(
		'success', true,
		'ledger_id', p_ledger_id,
		'final_amount', v_final_amount,
		'items', v_items
	);
END;
$$;

COMMIT;
