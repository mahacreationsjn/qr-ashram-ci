-- Migration: High-severity alert dispatcher support (hardening phase)
-- Date: 2026-03-23
-- Author: QR-Ashram Hardening Phase
-- Reversible: yes
-- Authority: Institutional Hardening Mode — controlled batched escalation

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) Schema extension for notification tracking
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE system_alerts
  ADD COLUMN IF NOT EXISTS last_notified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS notification_count INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_system_alerts_dispatch_high
  ON system_alerts (severity, status, created_at, last_notified_at)
  WHERE severity = 'high' AND status = 'open';

COMMENT ON COLUMN system_alerts.last_notified_at IS 'Last successful notification dispatch timestamp';
COMMENT ON COLUMN system_alerts.notification_count IS 'Number of successful notifications sent for this alert';

-- ═══════════════════════════════════════════════════════════════════════════
-- 2) Eligible-high-alert fetcher (stateless + idempotent selection)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fetch_high_alerts_for_dispatch(
  p_batch_limit INTEGER DEFAULT 20,
  p_min_age INTERVAL DEFAULT INTERVAL '5 minutes',
  p_repeat_cooldown INTERVAL DEFAULT INTERVAL '5 minutes'
)
RETURNS TABLE (
  id UUID,
  alert_type TEXT,
  severity TEXT,
  source TEXT,
  entity_type TEXT,
  entity_id TEXT,
  message TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT
    a.id,
    a.alert_type,
    a.severity,
    a.source,
    a.entity_type,
    a.entity_id,
    a.message,
    a.created_at
  FROM system_alerts a
  WHERE a.severity = 'high'
    AND a.status = 'open'
    AND a.created_at <= now() - p_min_age
    AND (a.last_notified_at IS NULL OR a.last_notified_at < a.created_at)
    AND (a.last_notified_at IS NULL OR a.last_notified_at <= now() - p_repeat_cooldown)
  ORDER BY a.created_at ASC
  LIMIT GREATEST(p_batch_limit, 1);
$$;

COMMENT ON FUNCTION fetch_high_alerts_for_dispatch(INTEGER, INTERVAL, INTERVAL)
IS 'Returns eligible high-severity open alerts for controlled batched dispatch';

-- Count helper for overflow summaries (>20 alerts)
CREATE OR REPLACE FUNCTION count_high_alerts_for_dispatch(
  p_min_age INTERVAL DEFAULT INTERVAL '5 minutes',
  p_repeat_cooldown INTERVAL DEFAULT INTERVAL '5 minutes'
)
RETURNS INTEGER
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT COUNT(*)::INTEGER
  FROM system_alerts a
  WHERE a.severity = 'high'
    AND a.status = 'open'
    AND a.created_at <= now() - p_min_age
    AND (a.last_notified_at IS NULL OR a.last_notified_at < a.created_at)
    AND (a.last_notified_at IS NULL OR a.last_notified_at <= now() - p_repeat_cooldown);
$$;

COMMENT ON FUNCTION count_high_alerts_for_dispatch(INTERVAL, INTERVAL)
IS 'Counts eligible high alerts for batched dispatch summary/overflow handling';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Mark-dispatched function (only after successful email)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION mark_alerts_dispatched(
  p_alert_ids UUID[]
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_updated INTEGER := 0;
BEGIN
  UPDATE system_alerts
  SET
    last_notified_at = now(),
    notification_count = notification_count + 1
  WHERE id = ANY(p_alert_ids);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

COMMENT ON FUNCTION mark_alerts_dispatched(UUID[])
IS 'Marks alerts as notified after successful dispatcher email delivery';
