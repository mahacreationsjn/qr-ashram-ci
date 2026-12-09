-- Migration: document fee installment allocation invariant
-- Date: 2026-04-17

BEGIN;

COMMENT ON TABLE public.fee_installment_allocations IS
  'Persisted allocation truth for fee payments. One row stores the total allocated amount per transaction/installment pair.';

COMMENT ON CONSTRAINT fee_installment_allocations_transaction_installment_key
ON public.fee_installment_allocations IS
  'Intentional invariant: a payment transaction may persist at most one allocation total per installment. Aggregate sub-steps before insert; do not store multiple event rows for the same transaction/installment pair.';

COMMIT;
