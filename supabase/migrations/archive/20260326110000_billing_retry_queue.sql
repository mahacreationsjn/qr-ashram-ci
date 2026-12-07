-- Migration: Billing retry queue + dead letter queue
-- Date: 2026-03-26
-- Authority: v1.1 Execution Brief — approved 2026-03-26 (event reliability capability)
-- Depends on: 20260326100000_billing_invoices.sql (generate_invoice_for_payment)

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Extend billing_events with retry tracking
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE billing_events
  ADD COLUMN IF NOT EXISTS retry_count   INTEGER     NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_retries   INTEGER     NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ;

-- Expand processing_status to include retry states
ALTER TABLE billing_events
  DROP CONSTRAINT IF EXISTS billing_events_processing_status_check;

ALTER TABLE billing_events
  ADD CONSTRAINT billing_events_processing_status_check
  CHECK (processing_status IN (
    'received', 'processed', 'failed', 'skipped', 'retrying', 'dead_letter'
  ));

-- Partial index for efficient retry queue polling
CREATE INDEX IF NOT EXISTS idx_billing_events_retry_queue
  ON billing_events(processing_status, retry_count, next_retry_at)
  WHERE processing_status IN ('failed', 'retrying');

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Add 'failed' to subscriptions status
--    Used when all payment retry attempts are exhausted on a pending subscription.
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE subscriptions
  DROP CONSTRAINT IF EXISTS subscriptions_status_check;

ALTER TABLE subscriptions
  ADD CONSTRAINT subscriptions_status_check
  CHECK (status IN ('pending', 'active', 'expired', 'cancelled', 'failed'));

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Fetch retryable events (called by billing-governance retry mode)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION get_retryable_billing_events(p_limit INTEGER DEFAULT 10)
RETURNS TABLE(
  id                UUID,
  event_type        TEXT,
  razorpay_order_id TEXT,
  payload           JSONB,
  retry_count       INTEGER,
  max_retries       INTEGER
)
LANGUAGE sql
SECURITY DEFINER
STABLE
AS $$
  SELECT
    id,
    event_type,
    razorpay_order_id,
    payload,
    retry_count,
    max_retries
  FROM billing_events
  WHERE processing_status IN ('failed', 'retrying')
    AND retry_count < max_retries
    AND (next_retry_at IS NULL OR next_retry_at <= now())
  ORDER BY created_at ASC
  LIMIT p_limit;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Mark event as dead letter (max retries exhausted)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION mark_billing_event_dead_letter(p_event_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  UPDATE billing_events
  SET
    processing_status = 'dead_letter',
    processed_at      = now(),
    error_message     = COALESCE(error_message || ' | ', '') || '[DLQ: max retries exceeded]'
  WHERE id = p_event_id;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. Atomic retry handler for payment.captured events
--    Replays the activation pipeline idempotently.
--    Webhook replay produces identical state — no additional side effects.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION retry_payment_captured_event(p_billing_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event               billing_events%ROWTYPE;
  v_razorpay_order_id   TEXT;
  v_razorpay_payment_id TEXT;
  v_razorpay_method     TEXT;
  v_payment             RECORD;
  v_today               DATE;
  v_renewal             DATE;
  v_invoice_result      JSONB;
BEGIN
  SELECT * INTO v_event
  FROM billing_events
  WHERE id = p_billing_event_id
  FOR UPDATE NOWAIT;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Event not found');
  END IF;

  -- Mark retrying before doing any work
  UPDATE billing_events
  SET
    processing_status = 'retrying',
    retry_count       = retry_count + 1
  WHERE id = p_billing_event_id;

  -- Extract identifiers from the original Razorpay webhook payload
  v_razorpay_order_id   := v_event.payload -> 'payload' -> 'payment' -> 'entity' ->> 'order_id';
  v_razorpay_payment_id := v_event.payload -> 'payload' -> 'payment' -> 'entity' ->> 'id';
  v_razorpay_method     := v_event.payload -> 'payload' -> 'payment' -> 'entity' ->> 'method';

  IF v_razorpay_order_id IS NULL THEN
    UPDATE billing_events
    SET
      processing_status = 'failed',
      error_message     = 'Retry: cannot extract order_id from payload'
    WHERE id = p_billing_event_id;
    RETURN jsonb_build_object('error', 'Cannot extract order_id from payload');
  END IF;

  -- Find the pending payment record
  SELECT id, subscription_id, school_id, status, amount
  INTO v_payment
  FROM payments
  WHERE razorpay_order_id = v_razorpay_order_id;

  IF NOT FOUND THEN
    UPDATE billing_events
    SET
      processing_status = 'failed',
      error_message     = 'Retry: no payment record found for order'
    WHERE id = p_billing_event_id;
    RETURN jsonb_build_object('error', 'Payment record not found');
  END IF;

  -- Idempotent: already activated — just ensure invoice exists and mark processed
  IF v_payment.status = 'success' THEN
    v_invoice_result := generate_invoice_for_payment(v_payment.id, p_billing_event_id);
    UPDATE billing_events
    SET
      processing_status = 'processed',
      processed_at      = now(),
      school_id         = v_payment.school_id
    WHERE id = p_billing_event_id;
    RETURN jsonb_build_object('status', 'already_activated', 'invoice', v_invoice_result);
  END IF;

  v_today   := CURRENT_DATE;
  v_renewal := v_today + INTERVAL '1 year';

  -- Activate payment → subscription → school (mirrors webhook handler; idempotent)
  UPDATE payments
  SET
    razorpay_payment_id = v_razorpay_payment_id,
    status              = 'success',
    payment_method      = v_razorpay_method
  WHERE id = v_payment.id;

  UPDATE subscriptions
  SET
    status       = 'active',
    start_date   = v_today,
    renewal_date = v_renewal,
    updated_at   = now()
  WHERE id = v_payment.subscription_id;

  UPDATE schools
  SET
    subscription_status = 'active',
    updated_at          = now()
  WHERE id = v_payment.school_id;

  -- Generate invoice (idempotent via unique index on payment_id)
  v_invoice_result := generate_invoice_for_payment(v_payment.id, p_billing_event_id);

  -- Mark processed
  UPDATE billing_events
  SET
    processing_status = 'processed',
    processed_at      = now(),
    school_id         = v_payment.school_id
  WHERE id = p_billing_event_id;

  RETURN jsonb_build_object(
    'status',          'activated',
    'payment_id',      v_payment.id,
    'subscription_id', v_payment.subscription_id,
    'invoice',         v_invoice_result
  );

EXCEPTION WHEN OTHERS THEN
  -- Record failure for this retry attempt; caller controls backoff + DLQ promotion
  UPDATE billing_events
  SET
    processing_status = 'failed',
    error_message     = SQLERRM
  WHERE id = p_billing_event_id;
  RETURN jsonb_build_object('error', SQLERRM);
END;
$$;
