-- Migration: Extend error monitoring categories for rate limiting
-- Date: 2026-03-27
-- Scope: Operational hardening observability

ALTER TABLE error_monitoring_logs
  DROP CONSTRAINT IF EXISTS error_monitoring_logs_category_check;

ALTER TABLE error_monitoring_logs
  ADD CONSTRAINT error_monitoring_logs_category_check
  CHECK (category IN (
    'api_500',
    'edge_function_failure',
    'auth_failure',
    'payment_error',
    'rate_limit'
  ));
