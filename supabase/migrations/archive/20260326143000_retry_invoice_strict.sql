-- Migration: Strict invoice guarantee in retry pipeline
-- Date: 2026-03-26
-- Scope: billing-only reliability remediation for v1.1 blockers
-- Safety: forward-only function replacement, no schema expansion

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

  -- Mark retrying before doing any work.
  UPDATE billing_events
  SET
    processing_status = 'retrying',
    retry_count       = retry_count + 1
  WHERE id = p_billing_event_id;

  -- Extract identifiers from original webhook payload.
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

  -- Idempotent path: already activated.
  IF v_payment.status = 'success' THEN
    v_invoice_result := generate_invoice_for_payment(v_payment.id, p_billing_event_id);

    IF v_invoice_result ? 'error' THEN
      UPDATE billing_events
      SET
        processing_status = 'failed',
        error_message     = COALESCE(v_invoice_result->>'error', 'Retry: invoice generation failed')
      WHERE id = p_billing_event_id;

      RETURN jsonb_build_object(
        'error', COALESCE(v_invoice_result->>'error', 'Invoice generation failed on already_activated path')
      );
    END IF;

    UPDATE billing_events
    SET
      processing_status = 'processed',
      processed_at      = now(),
      school_id         = v_payment.school_id,
      error_message     = NULL,
      next_retry_at     = NULL
    WHERE id = p_billing_event_id;

    RETURN jsonb_build_object('status', 'already_activated', 'invoice', v_invoice_result);
  END IF;

  v_today   := CURRENT_DATE;
  v_renewal := v_today + INTERVAL '1 year';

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

  v_invoice_result := generate_invoice_for_payment(v_payment.id, p_billing_event_id);

  IF v_invoice_result ? 'error' THEN
    UPDATE billing_events
    SET
      processing_status = 'failed',
      error_message     = COALESCE(v_invoice_result->>'error', 'Retry: invoice generation failed')
    WHERE id = p_billing_event_id;

    RETURN jsonb_build_object(
      'error', COALESCE(v_invoice_result->>'error', 'Invoice generation failed on activation path')
    );
  END IF;

  UPDATE billing_events
  SET
    processing_status = 'processed',
    processed_at      = now(),
    school_id         = v_payment.school_id,
    error_message     = NULL,
    next_retry_at     = NULL
  WHERE id = p_billing_event_id;

  RETURN jsonb_build_object(
    'status',          'activated',
    'payment_id',      v_payment.id,
    'subscription_id', v_payment.subscription_id,
    'invoice',         v_invoice_result
  );

EXCEPTION WHEN OTHERS THEN
  UPDATE billing_events
  SET
    processing_status = 'failed',
    error_message     = SQLERRM
  WHERE id = p_billing_event_id;

  RETURN jsonb_build_object('error', SQLERRM);
END;
$$;
