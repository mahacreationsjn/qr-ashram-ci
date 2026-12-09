-- Migration: Institutional alerting layer (hardening phase)
-- Date: 2026-03-23
-- Author: QR-Ashram Hardening Phase
-- Reversible: yes
-- Authority: Institutional Hardening Mode — Phase 1 Alerting

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) system_alerts table
--    Purpose: actionable system-failure alerts only (not user notifications)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE system_alerts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       UUID REFERENCES schools(id) ON DELETE SET NULL,
  alert_type      TEXT NOT NULL,
  severity        TEXT NOT NULL
    CHECK (severity IN ('critical', 'high', 'medium', 'low')),
  source          TEXT NOT NULL
    CHECK (source IN ('reconciliation', 'webhook', 'governance', 'integrity')),
  entity_type     TEXT NOT NULL,
  entity_id       TEXT,
  message         TEXT NOT NULL,
  metadata        JSONB NOT NULL DEFAULT '{}',
  status          TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'acknowledged', 'resolved')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at TIMESTAMPTZ,
  resolved_at     TIMESTAMPTZ
);

CREATE INDEX idx_system_alerts_status_created ON system_alerts(status, created_at DESC);
CREATE INDEX idx_system_alerts_severity ON system_alerts(severity, created_at DESC);
CREATE INDEX idx_system_alerts_school ON system_alerts(school_id, created_at DESC);
CREATE INDEX idx_system_alerts_source ON system_alerts(source, created_at DESC);

-- Dedup rule: avoid duplicate open/ack alerts for same source+type+entity
CREATE UNIQUE INDEX idx_system_alerts_open_dedup
  ON system_alerts (
    source,
    alert_type,
    entity_type,
    COALESCE(entity_id, '__none__')
  )
  WHERE status IN ('open', 'acknowledged');

ALTER TABLE system_alerts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_read_all_alerts" ON system_alerts
  FOR SELECT USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_read_own_alerts" ON system_alerts
  FOR SELECT USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

CREATE POLICY "platform_admin_update_alerts" ON system_alerts
  FOR UPDATE USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_admin_update_own_alerts" ON system_alerts
  FOR UPDATE USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
    AND (auth.jwt() ->> 'role') = 'school_admin'
  );

-- No deletion allowed
CREATE POLICY "no_delete_alerts" ON system_alerts FOR DELETE USING (false);

COMMENT ON TABLE system_alerts IS 'Institutional alerting layer for actionable system integrity failures';

-- ═══════════════════════════════════════════════════════════════════════════
-- 2) Alert creation function with deduplication
--    Returns alert id and whether a new alert was created.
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
    status
  ) VALUES (
    p_school_id,
    p_alert_type,
    p_severity,
    p_source,
    p_entity_type,
    p_entity_id,
    p_message,
    COALESCE(p_metadata, '{}'::JSONB),
    'open'
  )
  RETURNING id INTO v_inserted_id;

  RETURN QUERY SELECT v_inserted_id, true;
END;
$$;

COMMENT ON FUNCTION create_system_alert_if_absent(TEXT, TEXT, TEXT, TEXT, TEXT, UUID, TEXT, JSONB)
IS 'Creates actionable system alerts with open-alert deduplication';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Reconciliation -> alert hook
--    Creates alerts for unresolved high/critical reconciliation issues.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION create_reconciliation_alerts_for_run(
  p_run_id UUID
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_created INTEGER := 0;
BEGIN
  WITH cte AS (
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
  ), created_alerts AS (
    SELECT (create_system_alert_if_absent(
      'reconciliation_issue',
      CASE WHEN cte.severity = 'critical' THEN 'critical' ELSE 'high' END,
      'reconciliation',
      CASE
        WHEN cte.payment_id IS NOT NULL THEN 'payment'
        WHEN cte.subscription_id IS NOT NULL THEN 'subscription'
        ELSE 'system'
      END,
      COALESCE(cte.payment_id::TEXT, cte.subscription_id::TEXT, cte.id::TEXT),
      cte.school_id,
      'Reconciliation issue: ' || cte.issue_code,
      jsonb_build_object(
        'run_id', p_run_id,
        'issue_id', cte.id,
        'issue_code', cte.issue_code,
        'details', cte.details
      )
    )).*
    FROM cte
  )
  SELECT COUNT(*) INTO v_created
  FROM created_alerts
  WHERE created = true;

  RETURN v_created;
END;
$$;

COMMENT ON FUNCTION create_reconciliation_alerts_for_run(UUID)
IS 'Generates actionable alerts from unresolved high/critical reconciliation issues';

-- ═══════════════════════════════════════════════════════════════════════════
-- 4) Governance schedule-health check (missed run detector)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION check_governance_schedule_health(
  p_expected_interval INTERVAL DEFAULT INTERVAL '30 minutes'
)
RETURNS TABLE(alert_id UUID, created BOOLEAN)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_last_run TIMESTAMPTZ;
BEGIN
  SELECT MAX(started_at) INTO v_last_run
  FROM billing_reconciliation_runs;

  IF v_last_run IS NULL OR v_last_run < now() - p_expected_interval THEN
    RETURN QUERY
    SELECT * FROM create_system_alert_if_absent(
      'governance_job_missed_schedule',
      'high',
      'governance',
      'system',
      'billing-governance',
      NULL,
      'Billing governance job appears delayed beyond expected schedule',
      jsonb_build_object(
        'last_run', v_last_run,
        'expected_interval', p_expected_interval
      )
    );
    RETURN;
  END IF;

  RETURN QUERY SELECT NULL::UUID, false;
END;
$$;

COMMENT ON FUNCTION check_governance_schedule_health(INTERVAL)
IS 'Emits alert when governance runner appears delayed beyond threshold';
