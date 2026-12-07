-- Migration: Dead-letter alert emission via alert RPC
-- Date: 2026-03-26
-- Scope: billing-only observability remediation (v1.1)

CREATE OR REPLACE FUNCTION mark_billing_event_dead_letter(p_event_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_event RECORD;
BEGIN
  UPDATE billing_events
  SET
    processing_status = 'dead_letter',
    processed_at      = now(),
    error_message     = COALESCE(error_message || ' | ', '') || '[DLQ: max retries exceeded]'
  WHERE id = p_event_id;

  SELECT id, school_id, event_type INTO v_event
  FROM billing_events
  WHERE id = p_event_id;

  IF v_event.id IS NULL THEN
    RETURN;
  END IF;

  -- Emit an operator-visible alert with built-in dedup semantics.
  PERFORM create_system_alert_if_absent(
    'billing_event_dead_letter',
    'high',
    'governance',
    'billing_event',
    p_event_id::text,
    v_event.school_id,
    'Billing event moved to DLQ: ' || COALESCE(v_event.event_type, 'unknown'),
    jsonb_build_object('billing_event_id', p_event_id::text, 'event_type', v_event.event_type)
  );
END;
$$;
