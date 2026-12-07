-- Migration: Atomic fee payment RPC function
-- Date: 2026-03-14
-- Author: QR-Ashram Stabilization
-- Reversible: yes
-- Authority: Security audit — eliminates TOCTOU race condition on payments

-- Sequence for tenant-scoped receipt numbers
CREATE SEQUENCE IF NOT EXISTS fee_receipt_seq START 1;

-- Atomic payment function: locks ledger row, inserts transaction, recalculates status
CREATE OR REPLACE FUNCTION record_fee_payment(
  p_tenant_id       UUID,
  p_ledger_id       UUID,
  p_amount           NUMERIC,
  p_payment_method   TEXT,
  p_transaction_ref  TEXT,
  p_received_by      UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ledger    RECORD;
  v_total     NUMERIC;
  v_status    TEXT;
  v_receipt   TEXT;
  v_txn_id    UUID;
BEGIN
  -- Lock the ledger row to prevent concurrent payments
  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
  END IF;

  IF v_ledger.status = 'paid' THEN
    RETURN jsonb_build_object('error', 'This fee has already been fully paid');
  END IF;

  -- Generate unique receipt number using sequence
  v_receipt := 'RCP-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  -- Insert immutable transaction
  INSERT INTO fee_transactions (
    tenant_id, ledger_id, amount, payment_method,
    transaction_ref, received_by, received_at, receipt_number
  ) VALUES (
    p_tenant_id, p_ledger_id, p_amount, p_payment_method,
    NULLIF(p_transaction_ref, ''), p_received_by, now(), v_receipt
  ) RETURNING id INTO v_txn_id;

  -- Recalculate total paid under lock
  SELECT COALESCE(SUM(amount), 0) INTO v_total
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id AND tenant_id = p_tenant_id;

  -- Determine new status
  v_status := CASE
    WHEN v_total >= v_ledger.amount THEN 'paid'
    ELSE 'partial'
  END;

  -- Update ledger status atomically
  UPDATE fee_ledgers
  SET status = v_status
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'total_paid', v_total
  );
END;
$$;
