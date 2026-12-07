-- Migration: Basic application error monitoring log
-- Date: 2026-03-27
-- Scope: Centralized error visibility for Vercel and Supabase runtime failures

CREATE TABLE IF NOT EXISTS error_monitoring_logs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  error_timestamp  TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_platform  TEXT NOT NULL CHECK (source_platform IN ('vercel', 'supabase')),
  category         TEXT NOT NULL CHECK (category IN ('api_500', 'edge_function_failure', 'auth_failure', 'payment_error')),
  source_service   TEXT NOT NULL,
  fingerprint      TEXT NOT NULL,
  message          TEXT NOT NULL,
  status_code      INTEGER,
  tenant_id        UUID REFERENCES schools(id) ON DELETE SET NULL,
  metadata         JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_error_monitoring_logs_timestamp
  ON error_monitoring_logs(error_timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_error_monitoring_logs_category_timestamp
  ON error_monitoring_logs(category, error_timestamp DESC);

CREATE INDEX IF NOT EXISTS idx_error_monitoring_logs_fingerprint_timestamp
  ON error_monitoring_logs(fingerprint, error_timestamp DESC);

ALTER TABLE error_monitoring_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_admin_read_error_monitoring_logs" ON error_monitoring_logs;
CREATE POLICY "platform_admin_read_error_monitoring_logs"
  ON error_monitoring_logs
  FOR SELECT
  USING ((auth.jwt() ->> 'role') = 'platform_admin');

DROP POLICY IF EXISTS "school_admin_read_error_monitoring_logs" ON error_monitoring_logs;
CREATE POLICY "school_admin_read_error_monitoring_logs"
  ON error_monitoring_logs
  FOR SELECT
  USING ((auth.jwt() ->> 'role') = 'school_admin');

COMMENT ON TABLE error_monitoring_logs IS
  'Centralized basic error monitoring events mirrored to stdout/stderr and persisted in Supabase for last-24h and recurring-error views';
