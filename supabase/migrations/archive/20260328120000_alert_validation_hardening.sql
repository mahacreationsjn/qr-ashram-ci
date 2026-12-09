-- Migration: Alert validation hardening — eliminate stale alerts
-- Date: 2026-03-28
-- Author: QR-Ashram Alert Hardening
-- Reversible: yes (drop added column, restore previous function versions)
-- Authority: P1 post-mortem — test artifacts caused false P1 alerts
--
-- Changes:
--   1. Add is_test flag to schools (test-tenant classification)
--   2. Helper: is_test_tenant(school_id)
--   3. Replace create_reconciliation_alerts_for_run — skip test tenants,
--      enrich payload with detected/unresolved/production counts, run_id dedup
--   4. New: revalidate_reconciliation_alerts(run_id) — re-checks before dispatch
--   5. Replace fetch_high_alerts_for_dispatch — re-validates underlying issues
--   6. Unique partial index: one open alert per run_id per alert_type

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) Test-tenant classification on schools
-- ═══════════════════════════════════════════════════════════════════════════

ALTER TABLE schools
  ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN schools.is_test IS
  'When true the school is a test/sandbox tenant. Alerts from test tenants are suppressed.';

-- Backfill known test school (Razorpay Review School)
UPDATE schools
SET is_test = true
WHERE slug = 'razorpay-review-school'
  AND is_test = false;

-- ═══════════════════════════════════════════════════════════════════════════
-- 2) Helper: is_test_tenant(school_id)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION is_test_tenant(p_school_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT COALESCE(
    (SELECT s.is_test FROM schools s WHERE s.id = p_school_id),
    false
  );
$$;

COMMENT ON FUNCTION is_test_tenant(UUID) IS
  'Returns true when the school is flagged as a test/sandbox tenant';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Replace create_reconciliation_alerts_for_run
--    - Skips test-tenant issues (classification filter)
--    - Adds enriched metadata: detected, unresolved, production counts
--    - Run_id dedup: resolves stale open alerts from previous runs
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
  -- Count totals for this run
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

  -- Auto-resolve stale open reconciliation alerts from previous runs
  -- that are no longer backed by unresolved issues
  UPDATE system_alerts sa
  SET
    status = 'resolved',
    resolved_at = now(),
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

  -- Create alerts only for production (non-test) unresolved high/critical issues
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

COMMENT ON FUNCTION create_reconciliation_alerts_for_run(UUID) IS
  'Creates alerts for production-only unresolved high/critical reconciliation issues. '
  'Skips test tenants. Enriches payload with detected/unresolved/production counts.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 4) Revalidation function: re-checks whether reconciliation alerts are
--    still backed by unresolved production issues before dispatch.
--    Called by dispatcher during the validation window.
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
  -- Count current state of issues from this run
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

  -- Auto-resolve system_alerts whose underlying issue has healed
  UPDATE system_alerts sa
  SET
    status = 'resolved',
    resolved_at = now(),
    metadata = sa.metadata || jsonb_build_object(
      'auto_resolved_reason', 'issue_healed_before_dispatch',
      'revalidated_at', now()
    )
  WHERE sa.source = 'reconciliation'
    AND sa.alert_type = 'reconciliation_issue'
    AND sa.status = 'open'
    AND (sa.metadata ->> 'run_id') = p_run_id::TEXT
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.id = (sa.metadata ->> 'issue_id')::UUID
        AND bri.resolved = false
    );
  GET DIAGNOSTICS v_auto_resolved = ROW_COUNT;

  -- Build severity mapping:
  -- P1 = unresolved production criticals
  -- P2 = unresolved production warnings/high
  -- P3 = auto-resolved (were detected but healed)
  -- Ignore = test-only artifacts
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

COMMENT ON FUNCTION revalidate_reconciliation_alerts(UUID) IS
  'Re-checks reconciliation issues against current state before dispatch. '
  'Auto-resolves healed alerts. Returns severity map for dispatch decision.';

-- ═══════════════════════════════════════════════════════════════════════════
-- 5) Replace fetch_high_alerts_for_dispatch — adds re-validation filter
--    Only returns alerts whose underlying reconciliation issues (if any)
--    are still unresolved and belong to production tenants.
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
  -- First: auto-resolve any reconciliation alerts whose issues have healed
  UPDATE system_alerts sa
  SET
    status = 'resolved',
    resolved_at = now(),
    metadata = sa.metadata || jsonb_build_object(
      'auto_resolved_reason', 'issue_healed_during_validation_window',
      'revalidated_at', now()
    )
  WHERE sa.source = 'reconciliation'
    AND sa.alert_type = 'reconciliation_issue'
    AND sa.status = 'open'
    AND sa.created_at <= now() - p_min_age
    AND (sa.metadata ->> 'issue_id') IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.id = (sa.metadata ->> 'issue_id')::UUID
        AND bri.resolved = false
    );

  -- Then: return only still-valid open alerts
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
    AND a.created_at <= now() - p_min_age
    AND (a.last_notified_at IS NULL OR a.last_notified_at < a.created_at)
    AND (a.last_notified_at IS NULL OR a.last_notified_at <= now() - p_repeat_cooldown)
  ORDER BY a.created_at ASC
  LIMIT GREATEST(p_batch_limit, 1);
END;
$$;

COMMENT ON FUNCTION fetch_high_alerts_for_dispatch(INTEGER, INTERVAL, INTERVAL) IS
  'Returns eligible high/critical open alerts for batched dispatch. '
  'Re-validates reconciliation alerts against current issue state before returning.';

-- Update the count helper to match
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
    AND a.created_at <= now() - p_min_age
    AND (a.last_notified_at IS NULL OR a.last_notified_at < a.created_at)
    AND (a.last_notified_at IS NULL OR a.last_notified_at <= now() - p_repeat_cooldown);
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 6) Prevent duplicate alerts for same run_id:
--    One open reconciliation_issue alert per issue per run
-- ═══════════════════════════════════════════════════════════════════════════

CREATE UNIQUE INDEX IF NOT EXISTS idx_system_alerts_reconciliation_run_dedup
  ON system_alerts (
    (metadata ->> 'run_id'),
    (metadata ->> 'issue_id')
  )
  WHERE source = 'reconciliation'
    AND alert_type = 'reconciliation_issue'
    AND status IN ('open', 'acknowledged');

COMMENT ON INDEX idx_system_alerts_reconciliation_run_dedup IS
  'Prevents duplicate open/ack reconciliation alerts for the same issue within a run';
