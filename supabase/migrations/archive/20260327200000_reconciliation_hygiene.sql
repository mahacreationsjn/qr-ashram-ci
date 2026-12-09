-- Reconciliation hygiene hardening:
-- 1) Deduplicate unresolved issue rows so each entity+issue has one open record.
-- 2) Enforce unresolved uniqueness for payment- and subscription-scoped issues.
-- 3) Make run_billing_reconciliation idempotent and auto-resolve healed issues.

-- Keep newest unresolved payment-scoped issue per issue_code+payment_id.
WITH ranked_payment_issues AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY issue_code, payment_id
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM billing_reconciliation_issues
  WHERE resolved = false
    AND payment_id IS NOT NULL
)
UPDATE billing_reconciliation_issues bri
SET
  resolved = true,
  details = COALESCE(bri.details, '{}'::jsonb) || jsonb_build_object(
    'resolution_reason', 'Auto-resolved duplicate unresolved issue row',
    'resolved_by', 'migration:20260327200000_reconciliation_hygiene',
    'resolved_at', now()
  )
FROM ranked_payment_issues r
WHERE bri.id = r.id
  AND r.rn > 1;

-- Keep newest unresolved subscription-scoped issue per issue_code+subscription_id.
WITH ranked_subscription_issues AS (
  SELECT
    id,
    ROW_NUMBER() OVER (
      PARTITION BY issue_code, subscription_id
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM billing_reconciliation_issues
  WHERE resolved = false
    AND payment_id IS NULL
    AND subscription_id IS NOT NULL
)
UPDATE billing_reconciliation_issues bri
SET
  resolved = true,
  details = COALESCE(bri.details, '{}'::jsonb) || jsonb_build_object(
    'resolution_reason', 'Auto-resolved duplicate unresolved issue row',
    'resolved_by', 'migration:20260327200000_reconciliation_hygiene',
    'resolved_at', now()
  )
FROM ranked_subscription_issues r
WHERE bri.id = r.id
  AND r.rn > 1;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bri_unresolved_payment_issue
  ON billing_reconciliation_issues(issue_code, payment_id)
  WHERE resolved = false
    AND payment_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_bri_unresolved_subscription_issue
  ON billing_reconciliation_issues(issue_code, subscription_id)
  WHERE resolved = false
    AND payment_id IS NULL
    AND subscription_id IS NOT NULL;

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

  -- Auto-resolve A) Success payment missing razorpay_payment_id when healed.
  UPDATE billing_reconciliation_issues bri
  SET
    resolved = true,
    details = COALESCE(bri.details, '{}'::jsonb) || jsonb_build_object(
      'resolution_reason', 'Invariant healed: success payment now has razorpay_payment_id or is no longer success',
      'resolved_by', 'run_billing_reconciliation',
      'resolved_at', now()
    )
  FROM payments p
  WHERE bri.resolved = false
    AND bri.issue_code = 'success_missing_razorpay_payment_id'
    AND bri.payment_id = p.id
    AND (p.status <> 'success' OR p.razorpay_payment_id IS NOT NULL);

  -- Auto-resolve B) Pending payment stale when no longer stale pending.
  UPDATE billing_reconciliation_issues bri
  SET
    resolved = true,
    details = COALESCE(bri.details, '{}'::jsonb) || jsonb_build_object(
      'resolution_reason', 'Invariant healed: pending payment is no longer stale',
      'resolved_by', 'run_billing_reconciliation',
      'resolved_at', now()
    )
  FROM payments p
  WHERE bri.resolved = false
    AND bri.issue_code = 'pending_payment_stale'
    AND bri.payment_id = p.id
    AND NOT (p.status = 'pending' AND p.created_at < now() - p_pending_stale_after);

  -- Auto-resolve C) Active subscription without success payment when healed.
  UPDATE billing_reconciliation_issues bri
  SET
    resolved = true,
    details = COALESCE(bri.details, '{}'::jsonb) || jsonb_build_object(
      'resolution_reason', 'Invariant healed: subscription is inactive or now has successful payment',
      'resolved_by', 'run_billing_reconciliation',
      'resolved_at', now()
    )
  FROM subscriptions s
  WHERE bri.resolved = false
    AND bri.issue_code = 'active_subscription_without_success_payment'
    AND bri.subscription_id = s.id
    AND (
      s.status <> 'active'
      OR EXISTS (
        SELECT 1
        FROM payments p
        WHERE p.subscription_id = s.id
          AND p.status = 'success'
      )
    );

  -- Auto-resolve D) Success payment subscription not active when healed.
  UPDATE billing_reconciliation_issues bri
  SET
    resolved = true,
    details = COALESCE(bri.details, '{}'::jsonb) || jsonb_build_object(
      'resolution_reason', 'Invariant healed: successful payment now linked to active subscription',
      'resolved_by', 'run_billing_reconciliation',
      'resolved_at', now()
    )
  FROM payments p
  JOIN subscriptions s ON s.id = p.subscription_id
  WHERE bri.resolved = false
    AND bri.issue_code = 'success_payment_subscription_not_active'
    AND bri.payment_id = p.id
    AND p.status = 'success'
    AND s.status = 'active';

  -- A) Success payment missing razorpay_payment_id.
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
    AND p.razorpay_payment_id IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.resolved = false
        AND bri.issue_code = 'success_missing_razorpay_payment_id'
        AND bri.payment_id = p.id
    );

  -- B) Pending payments stale beyond threshold.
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
    AND p.created_at < now() - p_pending_stale_after
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.resolved = false
        AND bri.issue_code = 'pending_payment_stale'
        AND bri.payment_id = p.id
    );

  -- C) Active subscription without successful payment row.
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
    )
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.resolved = false
        AND bri.issue_code = 'active_subscription_without_success_payment'
        AND bri.subscription_id = s.id
    );

  -- D) Success payment but subscription not active.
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
    AND s.status <> 'active'
    AND NOT EXISTS (
      SELECT 1
      FROM billing_reconciliation_issues bri
      WHERE bri.resolved = false
        AND bri.issue_code = 'success_payment_subscription_not_active'
        AND bri.payment_id = p.id
    );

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
