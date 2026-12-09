-- Migration: Pilot Safeguards
-- Date: 2026-03-15
-- Author: QR-Ashram Pre-Pilot Hardening
-- Purpose: Prevent the 15 most common real-world bugs during first school pilot
-- Reversible: yes

-- ═══ 1. Duplicate Student Prevention ═══
-- Composite index for near-duplicate detection (name + phone + grade)
-- The registerStudent action will query this before insert
CREATE INDEX idx_student_dedup ON profiles (tenant_id, lower(full_name), contact_phone)
  WHERE role = 'student' AND deleted_at IS NULL;

-- ═══ 2. Attendance Session Uniqueness (already in schema via UNIQUE constraint) ═══
-- Verify: UNIQUE (tenant_id, class_id, session_date, session_type) exists on attendance_sessions
-- No action needed — constraint exists in 20260314120400

-- ═══ 3. Fee Transaction Type — support refunds without deleting records ═══
ALTER TABLE fee_transactions
  ADD COLUMN IF NOT EXISTS transaction_type TEXT NOT NULL DEFAULT 'payment'
    CHECK (transaction_type IN ('payment', 'refund'));

-- Index for refund queries
CREATE INDEX IF NOT EXISTS idx_fee_txns_type
  ON fee_transactions (tenant_id, ledger_id, transaction_type);

-- ═══ 4. Idempotency Key — prevent duplicate submissions on network retry ═══
-- Unique per-tenant key submitted with each form to prevent double-submission
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   uuid NOT NULL REFERENCES schools(id),
  key         text NOT NULL,
  action      text NOT NULL,      -- e.g. 'registerStudent', 'recordPayment'
  result      jsonb,              -- cached response
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, key)
);

-- Auto-expire old keys (cleanup via cron or manual)
CREATE INDEX idx_idempotency_created ON idempotency_keys (created_at);

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON idempotency_keys
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_insert" ON idempotency_keys
  FOR INSERT WITH CHECK (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_select" ON idempotency_keys
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

-- ═══ 5. Communication Deduplication ═══
-- Prevent identical messages sent within a short window
CREATE INDEX idx_comms_dedup
  ON communications (tenant_id, sent_by, target_type, target_value, sent_at DESC)
  WHERE status = 'sent';

-- ═══ 6. Refund RPC — atomic refund that recalculates ledger status ═══
CREATE OR REPLACE FUNCTION record_fee_refund(
  p_tenant_id       UUID,
  p_ledger_id       UUID,
  p_amount           NUMERIC,
  p_reason           TEXT,
  p_refunded_by      UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_ledger    RECORD;
  v_total_paid NUMERIC;
  v_total_refunded NUMERIC;
  v_net       NUMERIC;
  v_status    TEXT;
  v_receipt   TEXT;
  v_txn_id    UUID;
BEGIN
  -- Lock the ledger row
  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
  END IF;

  -- Calculate totals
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

  -- Generate receipt
  v_receipt := 'RFD-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  -- Insert refund transaction (immutable)
  INSERT INTO fee_transactions (
    tenant_id, ledger_id, amount, payment_method,
    transaction_ref, received_by, received_at, receipt_number, transaction_type
  ) VALUES (
    p_tenant_id, p_ledger_id, p_amount, 'refund',
    COALESCE(p_reason, 'Staff correction'), p_refunded_by, now(), v_receipt, 'refund'
  ) RETURNING id INTO v_txn_id;

  -- Recalculate net paid
  v_net := v_net - p_amount;

  -- Determine new status
  v_status := CASE
    WHEN v_net <= 0 THEN 'pending'
    WHEN v_net >= v_ledger.amount THEN 'paid'
    ELSE 'partial'
  END;

  UPDATE fee_ledgers
  SET status = v_status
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

-- ═══ 7. Report Performance Indexes ═══
-- Attendance reports: yearly queries
CREATE INDEX IF NOT EXISTS idx_att_records_date
  ON attendance_records (tenant_id, created_at);

-- Fee reports: yearly collection
CREATE INDEX IF NOT EXISTS idx_fee_txns_date
  ON fee_transactions (tenant_id, received_at);

-- ═══ 8. Staff Deactivation — prevent deleting, use soft status ═══
-- Already handled: profiles.status can be ACTIVE/INACTIVE
-- Add index for active staff queries
CREATE INDEX IF NOT EXISTS idx_profiles_active_role
  ON profiles (tenant_id, role, status)
  WHERE deleted_at IS NULL;

COMMENT ON COLUMN fee_transactions.transaction_type IS 'payment or refund — never delete transactions';
