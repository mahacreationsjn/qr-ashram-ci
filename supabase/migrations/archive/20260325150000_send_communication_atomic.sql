-- Migration: send communication atomically with recipients
-- Date: 2026-03-25
-- Purpose: prevent sent communications without recipient rows

CREATE OR REPLACE FUNCTION send_communication_atomic(
  p_tenant_id UUID,
  p_title TEXT,
  p_body TEXT,
  p_sent_by UUID,
  p_target_type TEXT,
  p_target_value TEXT,
  p_channel TEXT,
  p_recipient_ids UUID[]
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_communication_id UUID;
BEGIN
  INSERT INTO communications (
    tenant_id,
    title,
    body,
    sent_by,
    target_type,
    target_value,
    channel,
    status,
    sent_at
  ) VALUES (
    p_tenant_id,
    p_title,
    p_body,
    p_sent_by,
    p_target_type,
    NULLIF(p_target_value, ''),
    p_channel,
    'sent',
    now()
  )
  RETURNING id INTO v_communication_id;

  IF COALESCE(array_length(p_recipient_ids, 1), 0) > 0 THEN
    INSERT INTO communication_recipients (
      tenant_id,
      communication_id,
      recipient_id,
      delivered
    )
    SELECT
      p_tenant_id,
      v_communication_id,
      recipient_id,
      p_channel = 'in_app'
    FROM unnest(p_recipient_ids) AS recipient_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'communication_id', v_communication_id
  );
END;
$$;
