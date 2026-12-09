-- Fix: qualify ambiguous run_id reference in run_billing_reconciliation.
--
-- Root cause: RETURNS TABLE(run_id UUID, issue_count INTEGER) creates an
-- output column named "run_id" that shadows billing_reconciliation_issues.run_id
-- in the COUNT(*) query, causing PostgreSQL to raise an ambiguity error.
--
-- Fix: table-qualify the WHERE clause reference.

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

  -- FIX: table-qualify run_id to avoid ambiguity with RETURNS TABLE output column
  SELECT COUNT(*) INTO v_issue_count
  FROM billing_reconciliation_issues bri
  WHERE bri.run_id = v_run_id;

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
