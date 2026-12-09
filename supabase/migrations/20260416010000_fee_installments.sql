-- Migration: fee installments
-- Date: 2026-04-16

BEGIN;

CREATE TABLE public.fee_installments (
	id UUID DEFAULT gen_random_uuid() NOT NULL,
	ledger_id UUID NOT NULL,
	sequence INT NOT NULL,
	amount NUMERIC(12,2) NOT NULL,
	paid_amount NUMERIC(12,2) DEFAULT 0 NOT NULL,
	due_date TIMESTAMP WITH TIME ZONE NOT NULL,
	status TEXT NOT NULL DEFAULT 'pending',
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT fee_installments_pkey PRIMARY KEY (id),
	CONSTRAINT fee_installments_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.fee_ledgers(id) ON DELETE CASCADE,
	CONSTRAINT fee_installments_status_check CHECK (status IN ('pending', 'partial', 'paid', 'overdue')),
	CONSTRAINT fee_installments_amount_check CHECK (amount > 0),
	CONSTRAINT fee_installments_paid_amount_check CHECK (paid_amount >= 0 AND paid_amount <= amount),
	CONSTRAINT fee_installments_sequence_check CHECK (sequence > 0),
	CONSTRAINT fee_installments_ledger_sequence_key UNIQUE (ledger_id, sequence)
);

CREATE INDEX idx_fee_installments_ledger_id
	ON public.fee_installments (ledger_id);

CREATE INDEX idx_fee_installments_ledger_due_date
	ON public.fee_installments (ledger_id, due_date);

ALTER TABLE public.fee_installments ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_admin_all
	ON public.fee_installments
	USING (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY tenant_admin_select
	ON public.fee_installments
	FOR SELECT
	USING (
		EXISTS (
			SELECT 1
			FROM public.fee_ledgers fl
			WHERE fl.id = fee_installments.ledger_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text])
	);

CREATE POLICY tenant_admin_insert
	ON public.fee_installments
	FOR INSERT
	WITH CHECK (
		EXISTS (
			SELECT 1
			FROM public.fee_ledgers fl
			WHERE fl.id = fee_installments.ledger_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	);

CREATE POLICY tenant_admin_update
	ON public.fee_installments
	FOR UPDATE
	USING (
		EXISTS (
			SELECT 1
			FROM public.fee_ledgers fl
			WHERE fl.id = fee_installments.ledger_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	)
	WITH CHECK (
		EXISTS (
			SELECT 1
			FROM public.fee_ledgers fl
			WHERE fl.id = fee_installments.ledger_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	);

CREATE POLICY tenant_admin_delete
	ON public.fee_installments
	FOR DELETE
	USING (
		EXISTS (
			SELECT 1
			FROM public.fee_ledgers fl
			WHERE fl.id = fee_installments.ledger_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	);

CREATE OR REPLACE FUNCTION public.resolve_fee_installment_status(
	p_amount NUMERIC,
	p_paid_amount NUMERIC,
	p_due_date TIMESTAMP WITH TIME ZONE
)
RETURNS TEXT
LANGUAGE plpgsql
STABLE
AS $$
BEGIN
	IF COALESCE(p_paid_amount, 0) >= p_amount THEN
		RETURN 'paid';
	END IF;

	IF p_due_date < now() AND COALESCE(p_paid_amount, 0) < p_amount THEN
		RETURN 'overdue';
	END IF;

	IF COALESCE(p_paid_amount, 0) = 0 THEN
		RETURN 'pending';
	END IF;

	RETURN 'partial';
END;
$$;

CREATE OR REPLACE FUNCTION public.compute_installment_status(p_installment_id UUID)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_installment public.fee_installments%ROWTYPE;
	v_installment_tenant_id UUID;
	v_requesting_tenant_id UUID := public.requesting_tenant_id();
	v_requesting_role TEXT := public.requesting_user_role();
BEGIN
	-- Split row and scalar INTO targets: PostgreSQL forbids mixing a record with scalar targets.
	SELECT fi.* INTO v_installment FROM public.fee_installments fi WHERE fi.id = p_installment_id;
	IF NOT FOUND THEN
		RAISE EXCEPTION 'Fee installment not found: %', p_installment_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_not_found';
	END IF;
	SELECT fl.tenant_id INTO v_installment_tenant_id FROM public.fee_ledgers fl WHERE fl.id = v_installment.ledger_id;

	IF v_requesting_role IS DISTINCT FROM 'platform_admin'
		AND (v_requesting_tenant_id IS NULL OR v_installment_tenant_id <> v_requesting_tenant_id) THEN
		RAISE EXCEPTION 'Access denied for installment: %', p_installment_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_forbidden';
	END IF;

	RETURN public.resolve_fee_installment_status(
		v_installment.amount,
		v_installment.paid_amount,
		v_installment.due_date
	);
END;
$$;

CREATE OR REPLACE FUNCTION public.sync_fee_installment_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
	NEW.status := public.resolve_fee_installment_status(
		NEW.amount,
		NEW.paid_amount,
		NEW.due_date
	);

	RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_installments_sync_status ON public.fee_installments;

CREATE TRIGGER trg_fee_installments_sync_status
BEFORE INSERT OR UPDATE OF amount, paid_amount, due_date ON public.fee_installments
FOR EACH ROW
EXECUTE FUNCTION public.sync_fee_installment_status();

CREATE OR REPLACE FUNCTION public.validate_installment_total(p_ledger_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_installment_total NUMERIC(12,2);
	v_final_amount NUMERIC(12,2);
BEGIN
	PERFORM 1
	FROM public.fee_ledgers
	WHERE id = p_ledger_id;

	IF NOT FOUND THEN
		RAISE EXCEPTION 'Fee ledger not found: %', p_ledger_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_not_found';
	END IF;

	SELECT COALESCE(SUM(amount), 0)
	INTO v_installment_total
	FROM public.fee_installments
	WHERE ledger_id = p_ledger_id;

	v_final_amount := public.compute_final_amount(p_ledger_id);

	IF ROUND(v_installment_total, 2) <> ROUND(v_final_amount, 2) THEN
		RAISE EXCEPTION 'Installment total (%) must equal final amount (%) for ledger %.', v_installment_total, v_final_amount, p_ledger_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_total_mismatch';
	END IF;

	RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_fee_installment_total()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_ledger_id UUID;
BEGIN
	v_ledger_id := COALESCE(NEW.ledger_id, OLD.ledger_id);

	PERFORM public.validate_installment_total(v_ledger_id);

	RETURN COALESCE(NEW, OLD);
END;
$$;

DROP TRIGGER IF EXISTS trg_fee_installments_validate_total ON public.fee_installments;

CREATE CONSTRAINT TRIGGER trg_fee_installments_validate_total
AFTER INSERT OR UPDATE OR DELETE ON public.fee_installments
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW
EXECUTE FUNCTION public.enforce_fee_installment_total();

COMMIT;
