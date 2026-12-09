-- Migration: Billing governance scheduler observability
-- Date: 2026-03-27
-- Scope: Run logging only; no scheduler core logic changes

CREATE TABLE IF NOT EXISTS billing_governance_run_logs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_timestamp       TIMESTAMPTZ NOT NULL DEFAULT now(),
  mode                TEXT NOT NULL,
  ok                  BOOLEAN NOT NULL,
  errors              JSONB NOT NULL DEFAULT '[]'::JSONB,
  step_states_summary JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_billing_governance_run_logs_timestamp
  ON billing_governance_run_logs(run_timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_billing_governance_run_logs_ok_timestamp
  ON billing_governance_run_logs(ok, run_timestamp DESC);

ALTER TABLE billing_governance_run_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_admin_read_governance_run_logs" ON billing_governance_run_logs;
CREATE POLICY "platform_admin_read_governance_run_logs"
  ON billing_governance_run_logs
  FOR SELECT
  USING ((auth.jwt() ->> 'role') = 'platform_admin');

COMMENT ON TABLE billing_governance_run_logs IS
  'Observability log for billing-governance scheduler runs, including run status, errors, and step-state summaries';

COMMENT ON COLUMN billing_governance_run_logs.step_states_summary IS
  'JSON summary of per-step statuses, counts, and non-ok steps for a scheduler run';
