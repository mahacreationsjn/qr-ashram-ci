-- Migration: Alert lifecycle state machine
-- Date: 2026-03-28
-- Author: QR-Ashram Alert Hardening (Phase 2)
-- Reversible: yes (drop column, restore previous function versions)
-- Authority: P1 post-mortem closure — explicit lifecycle tracking
--
-- Adds alert_lifecycle column to system_alerts with 5 states:
--   pending_validation → validated → dispatched
--                      → suppressed
--                      → auto_resolved
--
-- Updates all alert-pipeline functions to drive lifecycle transitions.

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) Add alert_lifecycle column
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE system_alerts
  ADD COLUMN IF NOT EXISTS alert_lifecycle TEXT NOT NULL
    DEFAULT 'pending_validation'
    CHECK (alert_lifecycle IN (
      'pending_validation',
      'validated',
      'suppressed',
      'dispatched',
      'auto_resolved'
    ));

COMMENT ON COLUMN system_alerts.alert_lifecycle IS
  'Tracks dispatch pipeline state: pending_validation → validated → dispatched | suppressed | auto_resolved';

CREATE INDEX IF NOT EXISTS idx_system_alerts_lifecycle
  ON system_alerts(alert_lifecycle, created_at DESC)
  WHERE alert_lifecycle IN ('pending_validation', 'validated');

-- ═══════════════════════════════════════════════════════════════════════════
-- 2) Backfill existing rows
-- ═══════════════════════════════════════════════════════════════════════════

-- Already-dispatched alerts (have been notified)
UPDATE system_alerts
SET alert_lifecycle = 'dispatched'
WHERE last_notified_at IS NOT NULL
  AND alert_lifecycle = 'pending_validation';

-- Already-resolved alerts
UPDATE system_alerts
SET alert_lifecycle = 'auto_resolved'
WHERE status = 'resolved'
  AND alert_lifecycle = 'pending_validation';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Update create_system_alert_if_absent — new alerts start as
--    pending_validation
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION create_system_alert_if_absent(
  p_alert_type  TEXT,
  p_severity    TEXT,
  p_source      TEXT,
  p_entity_type TEXT,
  p_entity_id   TEXT,
  p_school_id   UUID,
  p_message     TEXT,
  p_metadata    JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE(alert_id UUID, created BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_existing_id UUID;
  v_inserted_id UUID;
BEGIN
  SELECT id INTO v_existing_id
  FROM system_alerts
  WHERE source = p_source
    AND alert_type = p_alert_type
    AND entity_type = p_entity_type
    AND COALESCE(entity_id, '__none__') = COALESCE(p_entity_id, '__none__')
    AND status IN ('open', 'acknowledged')
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RETURN QUERY SELECT v_existing_id, false;
    RETURN;
  END IF;

  INSERT INTO system_alerts (
    school_id,
    alert_type,
    severity,
    source,
    entity_type,
    entity_id,
    message,
    metadata,
    status,
    alert_lifecycle
  ) VALUES (
    p_school_id,
    p_alert_type,
    p_severity,
    p_source,
    p_entity_type,
    p_entity_id,
    p_message,
    COALESCE(p_metadata, '{}'::JSONB),
    'open',
    'pending_validation'
  )
  RETURNING id INTO v_inserted_id;

  RETURN QUERY SELECT v_inserted_id, true;
END;
$$;

COMMENT ON FUNCTION create_system_alert_if_absent(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB)
IS 'Creates system alerts with open-alert dedup. New alerts start in pending_validation lifecycle.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 4) Update create_reconciliation_alerts_for_run — auto-resolve transitions
--    set lifecycle to auto_resolved; superseded alerts set to suppressed
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION create_reconciliation_alerts_for_run(
  p_run_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_created       INTEGER := 0;
  v_detected      INTEGER := 0;
  v_unresolved    INTEGER := 0;
  v_production    INTEGER := 0;
  v_test_skipped  INTEGER := 0;
BEGIN
  SELECT COUNT(*) INTO v_detected
  FROM billing_reconciliation_issues
  WHERE run_id = p_run_id;

  SELECT COUNT(*) INTO v_unresolved
  FROM billing_reconciliation_issues
  WHERE run_id = p_run_id
    AND resolved = false;

  SELECT COUNT(*) INTO v_production
  FROM billing_reconciliation_issues i
  WHERE i.run_id = p_run_id
    AND i.resolved = false
    AND i.severity IN ('high', 'critical')
    AND NOT is_test_tenant(i.school_id);

  SELECT COUNT(*) INTO v_test_skipped
  FROM billing_reconciliation_issues i
  WHERE i.run_id = p_run_id
    AND i.resolved = false
    AND i.severity IN ('high', 'critical')
    AND is_test_tenant(i.school_id);

  -- Supersede stale alerts from earlier runs → suppressed
  UPDATE system_alerts sa
  SET
    status = 'resolved',
    resolved_at = now(),
    alert_lifecycle = 'suppressed',
    metadata = sa.metadata || jsonb_build_object(
      'auto_resolved_reason', 'superseded_by_new_run',
      'superseding_run_id', p_run_id
    )
  WHERE sa.source = 'reconciliation'
    AND sa.alert_type = 'reconciliation_issue'
    AND sa.status IN ('open', 'acknowledged')
    AND (sa.metadata ->> 'run_id') IS DISTINCT FROM p_run_id::TEXT
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.id = (sa.metadata ->> 'issue_id')::UUID
        AND bri.resolved = false
    );

  -- Create alerts for production unresolved high/critical issues
  WITH eligible AS (
    SELECT
      i.id,
      i.school_id,
      i.payment_id,
      i.subscription_id,
      i.issue_code,
      i.severity,
      i.details
    FROM billing_reconciliation_issues i
    WHERE i.run_id = p_run_id
      AND i.resolved = false
      AND i.severity IN ('high', 'critical')
      AND NOT is_test_tenant(i.school_id)
  ), created_alerts AS (
    SELECT (create_system_alert_if_absent(
      'reconciliation_issue',
      CASE WHEN eligible.severity = 'critical' THEN 'critical' ELSE 'high' END,
      'reconciliation',
      CASE
        WHEN eligible.payment_id IS NOT NULL THEN 'payment'
        WHEN eligible.subscription_id IS NOT NULL THEN 'subscription'
        ELSE 'system'
      END,
      COALESCE(eligible.payment_id::TEXT, eligible.subscription_id::TEXT, eligible.id::TEXT),
      eligible.school_id,
      'Reconciliation issue: ' || eligible.issue_code,
      jsonb_build_object(
        'run_id', p_run_id,
        'issue_id', eligible.id,
        'issue_code', eligible.issue_code,
        'details', eligible.details,
        'run_counts', jsonb_build_object(
          'detected', v_detected,
          'unresolved', v_unresolved,
          'production', v_production,
          'test_skipped', v_test_skipped
        )
      )
    )).*
    FROM eligible
  )
  SELECT COUNT(*) INTO v_created
  FROM created_alerts
  WHERE created = true;

  RETURN v_created;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 5) Update revalidate_reconciliation_alerts — transitions lifecycle
--    pending_validation → validated  (if still unresolved production)
--    pending_validation → auto_resolved  (if issue healed)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION revalidate_reconciliation_alerts(p_run_id UUID)
RETURNS TABLE(
  still_unresolved INTEGER,
  production_only  INTEGER,
  test_only        INTEGER,
  auto_resolved    INTEGER,
  severity_map     JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_still_unresolved INTEGER := 0;
  v_production       INTEGER := 0;
  v_test_only        INTEGER := 0;
  v_auto_resolved    INTEGER := 0;
  v_severity_map     JSONB;
BEGIN
  SELECT COUNT(*) INTO v_still_unresolved
  FROM billing_reconciliation_issues
  WHERE run_id = p_run_id
    AND resolved = false;

  SELECT COUNT(*) INTO v_production
  FROM billing_reconciliation_issues i
  WHERE i.run_id = p_run_id
    AND i.resolved = false
    AND NOT is_test_tenant(i.school_id);

  SELECT COUNT(*) INTO v_test_only
  FROM billing_reconciliation_issues i
  WHERE i.run_id = p_run_id
    AND i.resolved = false
    AND is_test_tenant(i.school_id);

  -- Healed issues → auto_resolved
  UPDATE system_alerts sa
  SET
    status = 'resolved',
    resolved_at = now(),
    alert_lifecycle = 'auto_resolved',
    metadata = sa.metadata || jsonb_build_object(
      'auto_resolved_reason', 'issue_healed_before_dispatch',
      'revalidated_at', now()
    )
  WHERE sa.source = 'reconciliation'
    AND sa.alert_type = 'reconciliation_issue'
    AND sa.status = 'open'
    AND sa.alert_lifecycle IN ('pending_validation', 'validated')
    AND (sa.metadata ->> 'run_id') = p_run_id::TEXT
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.id = (sa.metadata ->> 'issue_id')::UUID
        AND bri.resolved = false
    );
  GET DIAGNOSTICS v_auto_resolved = ROW_COUNT;

  -- Still-valid alerts that survived validation → validated
  UPDATE system_alerts sa
  SET
    alert_lifecycle = 'validated',
    metadata = sa.metadata || jsonb_build_object('validated_at', now())
  WHERE sa.source = 'reconciliation'
    AND sa.alert_type = 'reconciliation_issue'
    AND sa.status = 'open'
    AND sa.alert_lifecycle = 'pending_validation'
    AND (sa.metadata ->> 'run_id') = p_run_id::TEXT;

  v_severity_map := jsonb_build_object(
    'P1', (
      SELECT COUNT(*)
      FROM billing_reconciliation_issues i
      WHERE i.run_id = p_run_id
        AND i.resolved = false
        AND i.severity = 'critical'
        AND NOT is_test_tenant(i.school_id)
    ),
    'P2', (
      SELECT COUNT(*)
      FROM billing_reconciliation_issues i
      WHERE i.run_id = p_run_id
        AND i.resolved = false
        AND i.severity IN ('high', 'warning')
        AND NOT is_test_tenant(i.school_id)
    ),
    'P3', (
      SELECT COUNT(*)
      FROM billing_reconciliation_issues i
      WHERE i.run_id = p_run_id
        AND i.resolved = true
    ),
    'ignore', v_test_only
  );

  RETURN QUERY SELECT v_still_unresolved, v_production, v_test_only, v_auto_resolved, v_severity_map;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6) Update fetch_high_alerts_for_dispatch — healed → auto_resolved;
--    only return validated or pending_validation alerts
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION fetch_high_alerts_for_dispatch(
  p_batch_limit     INTEGER  DEFAULT 20,
  p_min_age         INTERVAL DEFAULT INTERVAL '5 minutes',
  p_repeat_cooldown INTERVAL DEFAULT INTERVAL '5 minutes'
)
RETURNS TABLE (
  id         UUID,
  alert_type TEXT,
  severity   TEXT,
  source     TEXT,
  entity_type TEXT,
  entity_id  TEXT,
  message    TEXT,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
BEGIN
  -- Healed reconciliation alerts → auto_resolved
  UPDATE system_alerts sa
  SET
    status = 'resolved',
    resolved_at = now(),
    alert_lifecycle = 'auto_resolved',
    metadata = sa.metadata || jsonb_build_object(
      'auto_resolved_reason', 'issue_healed_during_validation_window',
      'revalidated_at', now()
    )
  WHERE sa.source = 'reconciliation'
    AND sa.alert_type = 'reconciliation_issue'
    AND sa.status = 'open'
    AND sa.alert_lifecycle IN ('pending_validation', 'validated')
    AND sa.created_at <= now() - p_min_age
    AND (sa.metadata ->> 'issue_id') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.id = (sa.metadata ->> 'issue_id')::UUID
        AND bri.resolved = false
    );

  -- Return only alerts that are still open and not yet dispatched
  RETURN QUERY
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
  WHERE a.severity IN ('high', 'critical')
    AND a.status = 'open'
    AND a.alert_lifecycle IN ('pending_validation', 'validated')
    AND a.created_at <= now() - p_min_age
    AND (a.last_notified_at IS NULL OR a.last_notified_at < a.created_at)
    AND (a.last_notified_at IS NULL OR a.last_notified_at <= now() - p_repeat_cooldown)
  ORDER BY a.created_at ASC
  LIMIT GREATEST(p_batch_limit, 1);
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 7) Update mark_alerts_dispatched — transitions to dispatched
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
    notification_count = notification_count + 1,
    alert_lifecycle = 'dispatched'
  WHERE id = ANY(p_alert_ids);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 8) Update count helper to respect lifecycle
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION count_high_alerts_for_dispatch(
  p_min_age         INTERVAL DEFAULT INTERVAL '5 minutes',
  p_repeat_cooldown INTERVAL DEFAULT INTERVAL '5 minutes'
)
RETURNS INTEGER
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT COUNT(*)::INTEGER
  FROM system_alerts a
  WHERE a.severity IN ('high', 'critical')
    AND a.status = 'open'
    AND a.alert_lifecycle IN ('pending_validation', 'validated')
    AND a.created_at <= now() - p_min_age
    AND (a.last_notified_at IS NULL OR a.last_notified_at < a.created_at)
    AND (a.last_notified_at IS NULL OR a.last_notified_at <= now() - p_repeat_cooldown);
$$;
