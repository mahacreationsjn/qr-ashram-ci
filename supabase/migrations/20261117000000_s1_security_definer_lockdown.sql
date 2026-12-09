-- Migration: S1 SECURITY DEFINER lockdown and student extension privacy
-- Date: 2026-11-17
-- Author: QR-Ashram team
-- Reversible: yes — see down notes at the bottom as comments
BEGIN;

CREATE OR REPLACE FUNCTION public.is_trusted_backend() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT auth.role() = 'service_role' OR
 (nullif(current_setting('request.jwt.claims', true), '') IS NULL
 AND session_user NOT IN ('anon','authenticated','authenticator'));
$$;
CREATE OR REPLACE FUNCTION public.current_actor_profile()
RETURNS TABLE(profile_id uuid, tenant_id uuid, role text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT p.id, p.tenant_id, p.role FROM public.profiles p
 WHERE p.user_id = auth.uid() AND p.tenant_id = public.requesting_tenant_id()
 AND p.deleted_at IS NULL AND p.status = 'ACTIVE' LIMIT 1;
$$;
CREATE OR REPLACE FUNCTION public.authorize_tenant_action(p_tenant_id uuid, p_allowed_roles text[])
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE actor record;
BEGIN
 IF public.is_trusted_backend() THEN RETURN NULL; END IF;
 IF p_tenant_id IS NULL OR public.requesting_tenant_id() IS DISTINCT FROM p_tenant_id THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='tenant_mismatch';
 END IF;
 SELECT * INTO actor FROM public.current_actor_profile();
 IF NOT FOUND THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='no_active_profile';
 END IF;
 IF NOT COALESCE(actor.role = ANY(p_allowed_roles), false) THEN
  RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='role_not_allowed';
 END IF;
 RETURN actor.profile_id;
END;
$$;
CREATE OR REPLACE FUNCTION public.current_profile_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
 SELECT role FROM public.current_actor_profile();
$$;

CREATE OR REPLACE FUNCTION public.apply_fee_discount(p_ledger_id uuid, p_type text, p_value numeric, p_reason text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
SELECT (SELECT tenant_id FROM public.fee_ledgers WHERE id=p_ledger_id) INTO s1_tenant;
-- Unknown row: still authorize against the caller's own tenant (deny by default).
s1_actor := public.authorize_tenant_action(COALESCE(s1_tenant, public.requesting_tenant_id()), ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.cancel_fee_ledger_atomic(p_ledger_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
SELECT (SELECT tenant_id FROM public.fee_ledgers WHERE id=p_ledger_id) INTO s1_tenant;
-- Unknown row: still authorize against the caller's own tenant (deny by default).
s1_actor := public.authorize_tenant_action(COALESCE(s1_tenant, public.requesting_tenant_id()), ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.change_student_lifecycle_atomic(p_student_id uuid, p_target_status text, p_reason text DEFAULT NULL::text, p_effective_date date DEFAULT NULL::date, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(public.requesting_tenant_id(), ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.compute_final_amount(p_ledger_id uuid)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
SELECT (SELECT tenant_id FROM public.fee_ledgers WHERE id=p_ledger_id) INTO s1_tenant;
-- Unknown row: still authorize against the caller's own tenant (deny by default).
s1_actor := public.authorize_tenant_action(COALESCE(s1_tenant, public.requesting_tenant_id()), ARRAY['school_admin','platform_admin','teacher']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.compute_installment_status(p_installment_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
SELECT (SELECT fl.tenant_id FROM public.fee_installments fi JOIN public.fee_ledgers fl ON fl.id=fi.ledger_id WHERE fi.id=p_installment_id) INTO s1_tenant;
-- Unknown row: still authorize against the caller's own tenant (deny by default).
s1_actor := public.authorize_tenant_action(COALESCE(s1_tenant, public.requesting_tenant_id()), ARRAY['school_admin','platform_admin','teacher']);
DECLARE
	v_installment public.fee_installments%ROWTYPE;
	v_installment_tenant_id UUID;
	v_requesting_tenant_id UUID := public.requesting_tenant_id();
	v_requesting_role TEXT := public.requesting_user_role();
BEGIN
	SELECT fi.* INTO v_installment FROM public.fee_installments fi WHERE fi.id = p_installment_id;
	SELECT fl.tenant_id INTO v_installment_tenant_id FROM public.fee_ledgers fl WHERE fl.id = v_installment.ledger_id;
	IF v_installment.id IS NULL THEN PERFORM 1 WHERE false; END IF;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'Fee installment not found: %', p_installment_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_not_found';
	END IF;


	RETURN public.resolve_fee_installment_status(
		v_installment.amount,
		v_installment.paid_amount,
		v_installment.due_date
	);
END;
END;
$function$

;


CREATE OR REPLACE FUNCTION public.create_fee_installment_schedule(p_ledger_id uuid, p_installments jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
SELECT (SELECT tenant_id FROM public.fee_ledgers WHERE id=p_ledger_id) INTO s1_tenant;
-- Unknown row: still authorize against the caller's own tenant (deny by default).
s1_actor := public.authorize_tenant_action(COALESCE(s1_tenant, public.requesting_tenant_id()), ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.create_fee_ledger_atomic(p_tenant_id uuid, p_student_id uuid, p_fee_type text, p_amount numeric, p_due_date date, p_academic_year text, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=p_student_id AND tenant_id=p_tenant_id AND role='student') THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='student_not_in_tenant'; END IF;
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.create_pending_subscription_atomic(p_school_id uuid, p_plan text, p_student_count integer, p_price_per_student numeric DEFAULT 180.00)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
IF NOT public.is_trusted_backend() THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied'; END IF;
DECLARE
  v_existing_active UUID;
  v_existing_pending UUID;
  v_subscription_id UUID;
  v_annual_amount NUMERIC;
  v_safe_student_count INTEGER;
BEGIN
  PERFORM 1
  FROM schools
  WHERE id = p_school_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'School not found');
  END IF;

  v_safe_student_count := GREATEST(COALESCE(p_student_count, 0), 0);
  v_annual_amount := v_safe_student_count * p_price_per_student;

  SELECT id INTO v_existing_active
  FROM subscriptions
  WHERE school_id = p_school_id
    AND status = 'active'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_existing_active IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'Subscription is already active');
  END IF;

  SELECT id INTO v_existing_pending
  FROM subscriptions
  WHERE school_id = p_school_id
    AND status = 'pending'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_existing_pending IS NOT NULL THEN
    UPDATE subscriptions
    SET
      plan = p_plan,
      student_count = v_safe_student_count,
      price_per_student = p_price_per_student,
      annual_amount = v_annual_amount,
      updated_at = now()
    WHERE id = v_existing_pending;

    RETURN jsonb_build_object(
      'success', true,
      'subscription_id', v_existing_pending,
      'reused', true
    );
  END IF;

  INSERT INTO subscriptions (
    school_id,
    plan,
    student_count,
    price_per_student,
    annual_amount,
    status
  ) VALUES (
    p_school_id,
    p_plan,
    v_safe_student_count,
    p_price_per_student,
    v_annual_amount,
    'pending'
  ) RETURNING id INTO v_subscription_id;

  RETURN jsonb_build_object(
    'success', true,
    'subscription_id', v_subscription_id,
    'reused', false
  );
END;
END;
$function$

;


CREATE OR REPLACE FUNCTION public.mark_mobile_attendance_by_qr(p_class_id uuid, p_session_date date, p_session_type text, p_qr_hash text, p_status_code text, p_recorded_at timestamp with time zone, p_idempotency_key text, p_payload_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(public.requesting_tenant_id(), ARRAY['school_admin','platform_admin','teacher']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.move_student_atomic(p_student_id uuid, p_type text, p_target_class_id uuid, p_reason text, p_effective_date date, p_to_academic_year text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(public.requesting_tenant_id(), ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.record_fee_payment(p_tenant_id uuid, p_ledger_id uuid, p_amount numeric, p_payment_method text, p_transaction_ref text, p_received_by uuid, p_idempotency_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
IF s1_actor IS NOT NULL THEN p_received_by := s1_actor; END IF;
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.record_fee_refund(p_tenant_id uuid, p_ledger_id uuid, p_amount numeric, p_reason text, p_refunded_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
IF s1_actor IS NOT NULL THEN p_refunded_by := s1_actor; END IF;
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.register_staff_atomic(p_tenant_id uuid, p_first_name text, p_last_name text, p_profile_role text, p_contact_phone text, p_contact_email text, p_designation text, p_department text, p_joined_date date, p_staff_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.register_student_atomic(p_tenant_id uuid, p_first_name text, p_last_name text, p_admission_number text, p_roll_number text, p_gender text, p_dob date, p_academic_year text, p_contact_phone text, p_contact_email text, p_aadhaar_number text, p_religion text, p_social_category text, p_emergency_contact text, p_class_id uuid, p_blood_group text, p_allergies text[], p_special_instructions text, p_alert_flag boolean, p_parents jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
IF p_class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.classes WHERE id=p_class_id AND tenant_id=p_tenant_id) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='class_not_in_tenant'; END IF;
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
    contact_phone,
    contact_email
  ) VALUES (
    p_tenant_id,
    concat_ws(' ', p_first_name, p_last_name),
    p_first_name,
    p_last_name,
    'student',
    '',
    'ACTIVE',
    NULLIF(p_contact_phone, ''),
    NULLIF(p_contact_email, '')
  )
  RETURNING id INTO v_student_id;

  INSERT INTO student_extensions (
    profile_id,
    tenant_id,
    admission_number,
    roll_number,
    gender,
    aadhaar_number,
    religion,
    social_category,
    emergency_contact,
    dob,
    enrollment_date,
    academic_year
  ) VALUES (
    v_student_id,
    p_tenant_id,
    p_admission_number,
    NULLIF(p_roll_number, ''),
    p_gender,
    NULLIF(p_aadhaar_number, ''),
    NULLIF(p_religion, ''),
    NULLIF(UPPER(p_social_category), ''),
    NULLIF(p_emergency_contact, ''),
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.remove_fee_discount(p_discount_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
SELECT (SELECT fl.tenant_id FROM public.fee_discounts fd JOIN public.fee_ledgers fl ON fl.id=fd.ledger_id WHERE fd.id=p_discount_id) INTO s1_tenant;
-- Unknown row: still authorize against the caller's own tenant (deny by default).
s1_actor := public.authorize_tenant_action(COALESCE(s1_tenant, public.requesting_tenant_id()), ARRAY['school_admin','platform_admin']);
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.save_attendance_session_marks(p_tenant_id uuid, p_class_id uuid, p_session_date date, p_session_type text, p_marked_by uuid, p_marks jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin','teacher']);
IF p_class_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.classes WHERE id=p_class_id AND tenant_id=p_tenant_id) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='Access denied', DETAIL='class_not_in_tenant'; END IF;
IF s1_actor IS NOT NULL THEN p_marked_by := s1_actor; END IF;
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
END;
$function$

;


CREATE OR REPLACE FUNCTION public.send_communication_atomic(p_tenant_id uuid, p_title text, p_body text, p_sent_by uuid, p_target_type text, p_target_value text, p_channel text, p_recipient_ids uuid[], p_idempotency_key text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE s1_actor uuid; s1_tenant uuid;
BEGIN
s1_actor := public.authorize_tenant_action(p_tenant_id, ARRAY['school_admin','platform_admin']);
IF s1_actor IS NOT NULL THEN p_sent_by := s1_actor; END IF;
IF EXISTS (SELECT 1 FROM unnest(p_recipient_ids) r(id) WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id=r.id AND p.tenant_id=p_tenant_id)) THEN RAISE EXCEPTION USING ERRCODE='42501', MESSAGE='recipient_not_in_tenant'; END IF;
DECLARE
  v_communication_id UUID;
  v_notification_event_id UUID;
  v_recipient_count INTEGER := 0;
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
BEGIN
  IF v_idempotency_key IS NOT NULL THEN
    SELECT c.id
    INTO v_communication_id
    FROM public.communications c
    WHERE c.tenant_id = p_tenant_id
      AND c.idempotency_key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'success', true,
        'communication_id', v_communication_id,
        'duplicate', true
      );
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.communications (
      tenant_id,
      title,
      body,
      sent_by,
      target_type,
      target_value,
      channel,
      status,
      sent_at,
      idempotency_key
    ) VALUES (
      p_tenant_id,
      p_title,
      p_body,
      p_sent_by,
      p_target_type,
      NULLIF(p_target_value, ''),
      p_channel,
      'sent',
      now(),
      v_idempotency_key
    )
    RETURNING id INTO v_communication_id;
  EXCEPTION
    WHEN unique_violation THEN
      IF v_idempotency_key IS NOT NULL THEN
        SELECT c.id
        INTO v_communication_id
        FROM public.communications c
        WHERE c.tenant_id = p_tenant_id
          AND c.idempotency_key = v_idempotency_key
        LIMIT 1;

        IF FOUND THEN
          RETURN jsonb_build_object(
            'success', true,
            'communication_id', v_communication_id,
            'duplicate', true
          );
        END IF;
      END IF;

      RAISE;
  END;

  IF COALESCE(array_length(p_recipient_ids, 1), 0) > 0 THEN
    WITH recipient_ids AS (
      SELECT DISTINCT recipient_id
      FROM unnest(p_recipient_ids) AS recipient_id
      WHERE recipient_id IS NOT NULL
    )
    INSERT INTO public.communication_recipients (
      tenant_id,
      communication_id,
      recipient_id,
      delivered
    )
    SELECT
      p_tenant_id,
      v_communication_id,
      recipient_id,
      p_channel = 'in_app'
    FROM recipient_ids;

    GET DIAGNOSTICS v_recipient_count = ROW_COUNT;
  END IF;

  IF p_channel = 'in_app' AND v_recipient_count > 0 THEN
    INSERT INTO public.notification_events (
      tenant_id,
      source_domain,
      source_action,
      source_entity_type,
      source_entity_id,
      source_record_type,
      source_record_id,
      actor_profile_id,
      event_type,
      event_version,
      dedupe_key,
      payload
    ) VALUES (
      p_tenant_id,
      'communications',
      'send_communication_atomic',
      'communication',
      v_communication_id::text,
      'communication',
      v_communication_id::text,
      p_sent_by,
      'communication.sent',
      1,
      format('communication.sent:%s', v_communication_id),
      jsonb_build_object(
        'title', p_title,
        'message', p_body,
        'metadata', jsonb_build_object(
          'communication_id', v_communication_id,
          'channel', p_channel,
          'target_type', p_target_type,
          'target_value', NULLIF(p_target_value, ''),
          'recipient_count', v_recipient_count
        )
      )
    )
    RETURNING id INTO v_notification_event_id;

    PERFORM public.create_notification_fanout(
      p_tenant_id,
      v_notification_event_id,
      p_recipient_ids,
      format('/communications/%s', v_communication_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'communication_id', v_communication_id
  );
END;
END;
$function$

;


-- Item B: parent_student_links tenant SELECT permits parents to resolve their links.
DROP POLICY IF EXISTS tenant_isolation_select ON public.student_extensions;
DROP POLICY IF EXISTS staff_select ON public.student_extensions;
CREATE POLICY staff_select ON public.student_extensions FOR SELECT TO authenticated USING
 (tenant_id=(SELECT public.requesting_tenant_id()) AND (SELECT public.current_profile_role()) IN ('school_admin','platform_admin','teacher','staff'));
DROP POLICY IF EXISTS parent_select_own_children ON public.student_extensions;
CREATE POLICY parent_select_own_children ON public.student_extensions FOR SELECT TO authenticated USING
 (tenant_id=(SELECT public.requesting_tenant_id()) AND EXISTS
 (SELECT 1 FROM public.parent_student_links psl JOIN public.profiles pp ON pp.id=psl.parent_profile_id
 WHERE psl.student_profile_id=student_extensions.profile_id AND pp.user_id=(SELECT auth.uid())));
DROP POLICY IF EXISTS student_select_own ON public.student_extensions;
CREATE POLICY student_select_own ON public.student_extensions FOR SELECT TO authenticated USING
 (tenant_id=(SELECT public.requesting_tenant_id()) AND EXISTS
 (SELECT 1 FROM public.profiles p WHERE p.id=student_extensions.profile_id AND p.user_id=(SELECT auth.uid())));
REVOKE SELECT ON public.student_extensions FROM anon, authenticated;
GRANT SELECT (profile_id, tenant_id, admission_number, roll_number, gender, dob, enrollment_date,
 academic_year, previous_school, created_at, updated_at, emergency_contact, transport_mode,
 transport_route, transport_pickup_point, enrollment_status, enrollment_status_reason, enrollment_status_date)
 ON public.student_extensions TO authenticated;
CREATE OR REPLACE FUNCTION public.get_student_sensitive_fields(p_student_id uuid)
RETURNS TABLE(aadhaar_number text, religion text, social_category text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE student_tenant uuid;
BEGIN
 SELECT tenant_id INTO student_tenant FROM public.profiles WHERE id=p_student_id AND role='student';
 PERFORM public.authorize_tenant_action(student_tenant, ARRAY['school_admin','platform_admin']);
 RETURN QUERY SELECT se.aadhaar_number, se.religion, se.social_category
 FROM public.student_extensions se WHERE se.profile_id=p_student_id;
END;
$$;
DROP FUNCTION IF EXISTS public.record_fee_payment(uuid, uuid, numeric, text, text, uuid);
DROP FUNCTION IF EXISTS public.send_communication_atomic(uuid, text, text, uuid, text, text, text, uuid[]);

-- Only SD functions are closed; ordinary RLS/default helpers keep their privileges.
DO $$ DECLARE f record; BEGIN
 FOR f IN SELECT p.oid::regprocedure AS signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE n.nspname='public' AND p.prosecdef LOOP
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', f.signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f.signature);
  EXECUTE format('ALTER FUNCTION %s SET search_path = public, pg_temp', f.signature);
 END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION public.apply_fee_discount(uuid, text, numeric, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_fee_ledger_atomic(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.change_student_lifecycle_atomic(uuid, text, text, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.compute_final_amount(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.compute_installment_status(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_fee_installment_schedule(uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_fee_ledger_atomic(uuid, uuid, text, numeric, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_mobile_attendance_by_qr(uuid, date, text, text, text, timestamp with time zone, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.move_student_atomic(uuid, text, uuid, text, date, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_fee_payment(uuid, uuid, numeric, text, text, uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_fee_refund(uuid, uuid, numeric, text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_staff_atomic(uuid, text, text, text, text, text, text, text, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.register_student_atomic(uuid, text, text, text, text, text, date, text, text, text, text, text, text, text, uuid, text, text[], text, boolean, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.remove_fee_discount(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_attendance_session_marks(uuid, uuid, date, text, uuid, jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.send_communication_atomic(uuid, text, text, uuid, text, text, text, uuid[], text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.current_profile_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_student_sensitive_fields(uuid) TO authenticated;
-- New RPCs must GRANT EXECUTE explicitly.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='postgres') THEN
 ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC, anon, authenticated;
END IF; END $$;
ALTER VIEW public.financial_summary_view SET (security_invoker = true);
REVOKE ALL ON public.financial_summary_view FROM anon;
GRANT SELECT ON public.financial_summary_view TO authenticated, service_role;
ALTER VIEW public.installment_status_view SET (security_invoker = true);
REVOKE ALL ON public.installment_status_view FROM anon;
GRANT SELECT ON public.installment_status_view TO authenticated, service_role;
ALTER VIEW public.student_ledger_view SET (security_invoker = true);
REVOKE ALL ON public.student_ledger_view FROM anon;
GRANT SELECT ON public.student_ledger_view TO authenticated, service_role;
ALTER VIEW public.daily_collection_view SET (security_invoker = true);
REVOKE ALL ON public.daily_collection_view FROM anon;
GRANT SELECT ON public.daily_collection_view TO authenticated, service_role;
COMMIT;
-- DOWN notes: restore replaced function definitions and the two overloads from the prior migrations;
-- restore tenant_isolation_select and table SELECT privileges, remove the three new SELECT policies,
-- drop the four new helpers and sensitive-fields RPC after removing dependent policies;
-- reset view security_invoker and restore previous function/default EXECUTE grants deliberately.
