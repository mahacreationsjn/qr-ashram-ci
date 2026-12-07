-- Migration: Ensure dead-letter transitions are operator-visible
-- Date: 2026-03-26
-- Scope: billing-only observability remediation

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

  -- Insert an operator-visible alert if one is not already open for this event.
  INSERT INTO system_alerts (
    alert_type,
    severity,
    source,
    entity_type,
    entity_id,
    school_id,
    message,
    status,
    metadata,
    created_at
  )
  SELECT
    'billing_event_dead_letter',
    'high',
    'governance',
    'billing_event',
    p_event_id::text,
    v_event.school_id,
    'Billing event moved to DLQ: ' || COALESCE(v_event.event_type, 'unknown'),
    'open',
    jsonb_build_object('billing_event_id', p_event_id::text, 'event_type', v_event.event_type),
    now()
  WHERE v_event.id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM system_alerts sa
      WHERE sa.alert_type = 'billing_event_dead_letter'
        AND sa.entity_type = 'billing_event'
        AND sa.entity_id = p_event_id::text
        AND sa.status = 'open'
    );
END;
$$;
