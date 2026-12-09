-- Migration: Severity-based alert delivery policy state
-- Date: 2026-03-27
-- Scope: Delivery layer only (dedupe, cooldown, escalation pacing)

CREATE TABLE IF NOT EXISTS alert_delivery_state (
  alert_type TEXT PRIMARY KEY,
  last_priority TEXT NOT NULL CHECK (last_priority IN ('P1', 'P2', 'P3')),
  last_sent_at TIMESTAMPTZ NOT NULL,
  delivery_count INTEGER NOT NULL DEFAULT 1,
  last_payload JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_alert_delivery_state_last_sent
  ON alert_delivery_state(last_sent_at DESC);

ALTER TABLE alert_delivery_state ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_admin_read_alert_delivery_state" ON alert_delivery_state;
CREATE POLICY "platform_admin_read_alert_delivery_state"
  ON alert_delivery_state
  FOR SELECT
  USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE OR REPLACE FUNCTION mark_alert_delivery_if_due(
  p_alert_type TEXT,
  p_priority TEXT,
  p_cooldown_minutes INTEGER,
  p_payload JSONB DEFAULT '{}'::JSONB
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_existing alert_delivery_state%ROWTYPE;
BEGIN
  IF p_alert_type IS NULL OR length(trim(p_alert_type)) = 0 THEN
    RETURN FALSE;
  END IF;

  IF p_priority NOT IN ('P1', 'P2', 'P3') THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_existing
  FROM alert_delivery_state
  WHERE alert_type = p_alert_type
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO alert_delivery_state (
      alert_type,
      last_priority,
      last_sent_at,
      delivery_count,
      last_payload,
      created_at,
      updated_at
    ) VALUES (
      p_alert_type,
      p_priority,
      v_now,
      1,
      COALESCE(p_payload, '{}'::JSONB),
      v_now,
      v_now
    );
    RETURN TRUE;
  END IF;

  IF v_existing.last_sent_at > (v_now - make_interval(mins => GREATEST(p_cooldown_minutes, 1))) THEN
    RETURN FALSE;
  END IF;

  UPDATE alert_delivery_state
  SET
    last_priority = p_priority,
    last_sent_at = v_now,
    delivery_count = alert_delivery_state.delivery_count + 1,
    last_payload = COALESCE(p_payload, '{}'::JSONB),
    updated_at = v_now
  WHERE alert_type = p_alert_type;

  RETURN TRUE;
END;
$$;

COMMENT ON TABLE alert_delivery_state IS
  'Tracks last delivery timestamp per alert type for dedupe, cooldown, and escalation pacing';

COMMENT ON FUNCTION mark_alert_delivery_if_due(TEXT, TEXT, INTEGER, JSONB) IS
  'Returns true when an alert delivery is due by policy; updates last sent timestamp atomically';
