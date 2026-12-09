-- Migration: Billing lifecycle automation + reconciliation engine
-- Date: 2026-03-23
-- Author: QR-Ashram Forensic Audit remediation
-- Reversible: yes
-- Authority: Deep Forensic Audit remaining gaps #1 and #2

-- ═══════════════════════════════════════════════════════════════════════════
-- 1) Reconciliation run + issues tables
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE billing_reconciliation_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at  TIMESTAMPTZ,
  status        TEXT NOT NULL DEFAULT 'running'
    CHECK (status IN ('running', 'completed', 'failed')),
  summary       JSONB NOT NULL DEFAULT '{}',
  error_message TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE billing_reconciliation_issues (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id           UUID NOT NULL REFERENCES billing_reconciliation_runs(id) ON DELETE CASCADE,
  school_id        UUID REFERENCES schools(id) ON DELETE SET NULL,
  payment_id       UUID REFERENCES payments(id) ON DELETE SET NULL,
  subscription_id  UUID REFERENCES subscriptions(id) ON DELETE SET NULL,
  issue_code       TEXT NOT NULL,
  severity         TEXT NOT NULL DEFAULT 'warning'
    CHECK (severity IN ('warning', 'high', 'critical')),
  details          JSONB NOT NULL DEFAULT '{}',
  resolved         BOOLEAN NOT NULL DEFAULT false,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_billing_recon_runs_status ON billing_reconciliation_runs(status, started_at DESC);
CREATE INDEX idx_billing_recon_issues_run ON billing_reconciliation_issues(run_id);
CREATE INDEX idx_billing_recon_issues_unresolved ON billing_reconciliation_issues(resolved, created_at DESC);
CREATE INDEX idx_billing_recon_issues_school ON billing_reconciliation_issues(school_id, created_at DESC);

ALTER TABLE billing_reconciliation_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing_reconciliation_issues ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_read_runs" ON billing_reconciliation_runs
  FOR SELECT USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "platform_admin_read_issues" ON billing_reconciliation_issues
  FOR SELECT USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_read_own_issues" ON billing_reconciliation_issues
  FOR SELECT USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

CREATE POLICY "no_update_runs" ON billing_reconciliation_runs FOR UPDATE USING (false);
CREATE POLICY "no_delete_runs" ON billing_reconciliation_runs FOR DELETE USING (false);
CREATE POLICY "no_update_issues" ON billing_reconciliation_issues FOR UPDATE USING (false);
CREATE POLICY "no_delete_issues" ON billing_reconciliation_issues FOR DELETE USING (false);

COMMENT ON TABLE billing_reconciliation_runs IS 'Execution records for periodic billing reconciliation jobs';
COMMENT ON TABLE billing_reconciliation_issues IS 'Detected mismatches between billing state and expected invariants';

-- ═══════════════════════════════════════════════════════════════════════════
-- 2) Subscription lifecycle automation
--    Marks active subscriptions as expired when renewal_date passes.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION process_subscription_expiry(
  p_as_of_date DATE DEFAULT CURRENT_DATE
)
RETURNS TABLE(expired_count INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_expired_count INTEGER := 0;
BEGIN
  WITH expired AS (
    UPDATE subscriptions s
    SET
      status = 'expired',
      updated_at = now()
    WHERE s.status = 'active'
      AND s.renewal_date IS NOT NULL
      AND s.renewal_date < p_as_of_date
    RETURNING s.id, s.school_id
  ), events AS (
    INSERT INTO billing_events (
      school_id,
      event_source,
      event_type,
      payload,
      processing_status,
      processed_at
    )
    SELECT
      e.school_id,
      'system_cron',
      'subscription.expired',
      jsonb_build_object(
        'subscription_id', e.id,
        'as_of_date', p_as_of_date
      ),
      'processed',
      now()
    FROM expired e
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_expired_count FROM expired;

  -- Keep schools.subscription_status in sync when no active subscription remains.
  UPDATE schools sc
  SET
    subscription_status = 'expired',
    updated_at = now()
  WHERE sc.id IN (
    SELECT s.school_id
    FROM subscriptions s
    GROUP BY s.school_id
    HAVING bool_or(s.status = 'active') = false
       AND bool_or(s.status = 'expired') = true
  );

  RETURN QUERY SELECT v_expired_count;
END;
$$;

COMMENT ON FUNCTION process_subscription_expiry(DATE) IS 'Automates active->expired transition based on renewal_date';

-- ═══════════════════════════════════════════════════════════════════════════
-- 3) Baseline reconciliation engine (internal invariants)
--    External Razorpay checks are handled by scheduled edge function.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION run_billing_reconciliation(
  p_pending_stale_after INTERVAL DEFAULT INTERVAL '2 days'
)
RETURNS TABLE(run_id UUID, issue_count INTEGER)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_run_id UUID;
  v_issue_count INTEGER := 0;
BEGIN
  INSERT INTO billing_reconciliation_runs (status)
  VALUES ('running')
  RETURNING id INTO v_run_id;

  -- A) Success payment missing razorpay_payment_id
  INSERT INTO billing_reconciliation_issues (
    run_id, school_id, payment_id, subscription_id, issue_code, severity, details
  )
  SELECT
    v_run_id,
    p.school_id,
    p.id,
    p.subscription_id,
    'success_missing_razorpay_payment_id',
    'critical',
    jsonb_build_object('payment_status', p.status)
  FROM payments p
  WHERE p.status = 'success'
    AND p.razorpay_payment_id IS NULL;

  -- B) Pending payments stale beyond threshold
  INSERT INTO billing_reconciliation_issues (
    run_id, school_id, payment_id, subscription_id, issue_code, severity, details
  )
  SELECT
    v_run_id,
    p.school_id,
    p.id,
    p.subscription_id,
    'pending_payment_stale',
    'warning',
    jsonb_build_object('created_at', p.created_at, 'stale_after', p_pending_stale_after)
  FROM payments p
  WHERE p.status = 'pending'
    AND p.created_at < now() - p_pending_stale_after;

  -- C) Active subscription without successful payment row
  INSERT INTO billing_reconciliation_issues (
    run_id, school_id, subscription_id, issue_code, severity, details
  )
  SELECT
    v_run_id,
    s.school_id,
    s.id,
    'active_subscription_without_success_payment',
    'critical',
    jsonb_build_object('subscription_status', s.status)
  FROM subscriptions s
  WHERE s.status = 'active'
    AND NOT EXISTS (
      SELECT 1
      FROM payments p
      WHERE p.subscription_id = s.id
        AND p.status = 'success'
    );

  -- D) Success payment but subscription not active
  INSERT INTO billing_reconciliation_issues (
    run_id, school_id, payment_id, subscription_id, issue_code, severity, details
  )
  SELECT
    v_run_id,
    p.school_id,
    p.id,
    p.subscription_id,
    'success_payment_subscription_not_active',
    'critical',
    jsonb_build_object('subscription_status', s.status)
  FROM payments p
  JOIN subscriptions s ON s.id = p.subscription_id
  WHERE p.status = 'success'
    AND s.status <> 'active';

  SELECT COUNT(*) INTO v_issue_count
  FROM billing_reconciliation_issues
  WHERE run_id = v_run_id;

  UPDATE billing_reconciliation_runs
  SET
    status = 'completed',
    completed_at = now(),
    summary = jsonb_build_object('issue_count', v_issue_count)
  WHERE id = v_run_id;

  INSERT INTO billing_events (
    school_id,
    event_source,
    event_type,
    payload,
    processing_status,
    processed_at
  )
  VALUES (
    NULL,
    'system_cron',
    'billing.reconciliation.completed',
    jsonb_build_object('run_id', v_run_id, 'issue_count', v_issue_count),
    'processed',
    now()
  );

  RETURN QUERY SELECT v_run_id, v_issue_count;
EXCEPTION WHEN OTHERS THEN
  UPDATE billing_reconciliation_runs
  SET
    status = 'failed',
    completed_at = now(),
    error_message = SQLERRM
  WHERE id = v_run_id;

  INSERT INTO billing_events (
    school_id,
    event_source,
    event_type,
    payload,
    processing_status,
    error_message,
    processed_at
  )
  VALUES (
    NULL,
    'system_cron',
    'billing.reconciliation.failed',
    jsonb_build_object('run_id', v_run_id),
    'failed',
    SQLERRM,
    now()
  );

  RAISE;
END;
$$;

COMMENT ON FUNCTION run_billing_reconciliation(INTERVAL) IS 'Checks billing invariants and records issues in billing_reconciliation_issues';
