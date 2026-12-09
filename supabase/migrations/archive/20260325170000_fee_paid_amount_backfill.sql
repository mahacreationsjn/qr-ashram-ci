CREATE OR REPLACE FUNCTION record_fee_payment(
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
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('error', 'Payment amount must be positive');
  END IF;

  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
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
    RETURN jsonb_build_object('error', 'This fee has already been fully paid');
  END IF;

  IF p_amount > v_remaining_due THEN
    RETURN jsonb_build_object('error', 'Payment exceeds balance due');
  END IF;

  v_receipt := 'RCP-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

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
    WHEN v_net_paid >= v_ledger.amount THEN 'paid'
    WHEN v_net_paid > 0 THEN 'partial'
    ELSE 'pending'
  END;

  UPDATE fee_ledgers
  SET status = v_status,
      paid_amount = GREATEST(v_net_paid, 0)
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'total_paid', v_net_paid
  );
END;
$$;

CREATE OR REPLACE FUNCTION record_fee_refund(
  p_tenant_id UUID,
  p_ledger_id UUID,
  p_amount NUMERIC,
  p_reason TEXT,
  p_refunded_by UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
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

  INSERT INTO fee_transactions (
    tenant_id, ledger_id, amount, payment_method,
    transaction_ref, received_by, received_at, receipt_number, transaction_type
  ) VALUES (
    p_tenant_id, p_ledger_id, p_amount, 'refund',
    COALESCE(p_reason, 'Staff correction'), p_refunded_by, now(), v_receipt, 'refund'
  ) RETURNING id INTO v_txn_id;

  v_net := v_net - p_amount;

  v_status := CASE
    WHEN v_net <= 0 THEN 'pending'
    WHEN v_net >= v_ledger.amount THEN 'paid'
    ELSE 'partial'
  END;

  UPDATE fee_ledgers
  SET status = v_status,
      paid_amount = GREATEST(v_net, 0)
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'net_paid', v_net
  );
END;
$$;

WITH ledger_totals AS (
  SELECT
    fl.id,
    COALESCE(SUM(CASE WHEN COALESCE(ft.transaction_type, 'payment') = 'payment' THEN ft.amount ELSE 0 END), 0) AS total_paid,
    COALESCE(SUM(CASE WHEN COALESCE(ft.transaction_type, 'payment') = 'refund' THEN ft.amount ELSE 0 END), 0) AS total_refunded
  FROM fee_ledgers fl
  LEFT JOIN fee_transactions ft
    ON ft.ledger_id = fl.id
   AND ft.tenant_id = fl.tenant_id
  GROUP BY fl.id
)
UPDATE fee_ledgers fl
SET paid_amount = GREATEST(ledger_totals.total_paid - ledger_totals.total_refunded, 0)
FROM ledger_totals
WHERE fl.id = ledger_totals.id
  AND COALESCE(fl.paid_amount, 0) IS DISTINCT FROM GREATEST(ledger_totals.total_paid - ledger_totals.total_refunded, 0);
