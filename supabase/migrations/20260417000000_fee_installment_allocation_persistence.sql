-- Migration: fee installment allocation persistence
-- Date: 2026-04-17

BEGIN;

CREATE TABLE public.fee_installment_allocations (
	id UUID DEFAULT gen_random_uuid() NOT NULL,
	transaction_id UUID NOT NULL,
	installment_id UUID NOT NULL,
	amount NUMERIC(12,2) NOT NULL,
	created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
	CONSTRAINT fee_installment_allocations_pkey PRIMARY KEY (id),
	CONSTRAINT fee_installment_allocations_transaction_id_fkey FOREIGN KEY (transaction_id) REFERENCES public.fee_transactions(id),
	CONSTRAINT fee_installment_allocations_installment_id_fkey FOREIGN KEY (installment_id) REFERENCES public.fee_installments(id),
	CONSTRAINT fee_installment_allocations_amount_check CHECK (amount > 0),
	CONSTRAINT fee_installment_allocations_transaction_installment_key UNIQUE (transaction_id, installment_id)
);

CREATE INDEX idx_fee_installment_allocations_transaction_id
	ON public.fee_installment_allocations (transaction_id);

CREATE INDEX idx_fee_installment_allocations_installment_id
	ON public.fee_installment_allocations (installment_id);

ALTER TABLE public.fee_installment_allocations ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_admin_all
	ON public.fee_installment_allocations
	USING (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY tenant_admin_select
	ON public.fee_installment_allocations
	FOR SELECT
	USING (
		EXISTS (
			SELECT 1
			FROM public.fee_transactions ft
			WHERE ft.id = fee_installment_allocations.transaction_id
				AND ft.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text])
	);

CREATE POLICY tenant_admin_insert
	ON public.fee_installment_allocations
	FOR INSERT
	WITH CHECK (
		EXISTS (
			SELECT 1
			FROM public.fee_transactions ft
			WHERE ft.id = fee_installment_allocations.transaction_id
				AND ft.tenant_id = public.requesting_tenant_id()
		)
		AND EXISTS (
			SELECT 1
			FROM public.fee_installments fi
			JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
			WHERE fi.id = fee_installment_allocations.installment_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	);

CREATE POLICY tenant_admin_update
	ON public.fee_installment_allocations
	FOR UPDATE
	USING (
		EXISTS (
			SELECT 1
			FROM public.fee_transactions ft
			WHERE ft.id = fee_installment_allocations.transaction_id
				AND ft.tenant_id = public.requesting_tenant_id()
		)
		AND EXISTS (
			SELECT 1
			FROM public.fee_installments fi
			JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
			WHERE fi.id = fee_installment_allocations.installment_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	)
	WITH CHECK (
		EXISTS (
			SELECT 1
			FROM public.fee_transactions ft
			WHERE ft.id = fee_installment_allocations.transaction_id
				AND ft.tenant_id = public.requesting_tenant_id()
		)
		AND EXISTS (
			SELECT 1
			FROM public.fee_installments fi
			JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
			WHERE fi.id = fee_installment_allocations.installment_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	);

CREATE POLICY tenant_admin_delete
	ON public.fee_installment_allocations
	FOR DELETE
	USING (
		EXISTS (
			SELECT 1
			FROM public.fee_transactions ft
			WHERE ft.id = fee_installment_allocations.transaction_id
				AND ft.tenant_id = public.requesting_tenant_id()
		)
		AND EXISTS (
			SELECT 1
			FROM public.fee_installments fi
			JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
			WHERE fi.id = fee_installment_allocations.installment_id
				AND fl.tenant_id = public.requesting_tenant_id()
		)
		AND public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
	);

CREATE OR REPLACE FUNCTION public.validate_fee_payment_allocation_total(
	p_transaction_id UUID,
	p_expected_amount NUMERIC
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
	v_allocated_total NUMERIC(12,2);
BEGIN
	SELECT ROUND(COALESCE(SUM(amount), 0), 2)
	INTO v_allocated_total
	FROM public.fee_installment_allocations
	WHERE transaction_id = p_transaction_id;

	IF ROUND(COALESCE(v_allocated_total, 0), 2) <> ROUND(COALESCE(p_expected_amount, 0), 2) THEN
		RAISE EXCEPTION 'Installment allocation total (%) must equal transaction amount (%) for transaction %.', v_allocated_total, p_expected_amount, p_transaction_id
			USING ERRCODE = 'P0001', DETAIL = 'fee_installment_allocation_total_mismatch';
	END IF;

	RETURN TRUE;
END;
$$;

COMMIT;
