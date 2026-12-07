-- Migration: Request rate limiting infrastructure
-- Date: 2026-03-27
-- Scope: Operational hardening for sensitive API routes

CREATE TABLE IF NOT EXISTS request_rate_limits (
  rate_limit_key     TEXT PRIMARY KEY,
  scope              TEXT NOT NULL,
  identifier         TEXT NOT NULL,
  window_started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  request_count      INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  last_request_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_metadata      JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_request_rate_limits_scope_updated
  ON request_rate_limits(scope, updated_at DESC);

ALTER TABLE request_rate_limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "platform_admin_read_request_rate_limits" ON request_rate_limits;
CREATE POLICY "platform_admin_read_request_rate_limits"
  ON request_rate_limits
  FOR SELECT
  USING ((auth.jwt() ->> 'role') = 'platform_admin');

DROP POLICY IF EXISTS "no_update_request_rate_limits" ON request_rate_limits;
CREATE POLICY "no_update_request_rate_limits"
  ON request_rate_limits
  FOR UPDATE
  USING (false);

DROP POLICY IF EXISTS "no_delete_request_rate_limits" ON request_rate_limits;
CREATE POLICY "no_delete_request_rate_limits"
  ON request_rate_limits
  FOR DELETE
  USING (false);

CREATE OR REPLACE FUNCTION consume_request_rate_limit(
  p_scope TEXT,
  p_identifier TEXT,
  p_window_seconds INTEGER,
  p_max_requests INTEGER,
  p_metadata JSONB DEFAULT '{}'::JSONB
)
RETURNS TABLE(
  allowed BOOLEAN,
  remaining INTEGER,
  retry_after_seconds INTEGER,
  current_count INTEGER,
  window_started_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_key TEXT;
  v_now TIMESTAMPTZ := now();
  v_window_start TIMESTAMPTZ;
  v_row request_rate_limits%ROWTYPE;
  v_next_count INTEGER;
  v_retry INTEGER;
BEGIN
  IF COALESCE(length(trim(p_scope)), 0) = 0 THEN
    RAISE EXCEPTION 'p_scope is required';
  END IF;

  IF COALESCE(length(trim(p_identifier)), 0) = 0 THEN
    RAISE EXCEPTION 'p_identifier is required';
  END IF;

  IF p_window_seconds <= 0 THEN
    RAISE EXCEPTION 'p_window_seconds must be positive';
  END IF;

  IF p_max_requests <= 0 THEN
    RAISE EXCEPTION 'p_max_requests must be positive';
  END IF;

  v_key := p_scope || ':' || p_identifier;

  INSERT INTO request_rate_limits (
    rate_limit_key,
    scope,
    identifier,
    window_started_at,
    request_count,
    last_request_at,
    last_metadata,
    created_at,
    updated_at
  ) VALUES (
    v_key,
    p_scope,
    p_identifier,
    v_now,
    0,
    v_now,
    COALESCE(p_metadata, '{}'::JSONB),
    v_now,
    v_now
  )
  ON CONFLICT (rate_limit_key) DO NOTHING;

  SELECT *
  INTO v_row
  FROM request_rate_limits
  WHERE rate_limit_key = v_key
  FOR UPDATE;

  v_window_start := v_row.window_started_at;

  IF v_now >= v_window_start + make_interval(secs => p_window_seconds) THEN
    UPDATE request_rate_limits
    SET request_count = 1,
        window_started_at = v_now,
        last_request_at = v_now,
        last_metadata = COALESCE(p_metadata, '{}'::JSONB),
        updated_at = v_now
    WHERE rate_limit_key = v_key;

    RETURN QUERY
    SELECT true, GREATEST(p_max_requests - 1, 0), 0, 1, v_now;
    RETURN;
  END IF;

  v_next_count := v_row.request_count + 1;

  IF v_next_count <= p_max_requests THEN
    UPDATE request_rate_limits
    SET request_count = v_next_count,
        last_request_at = v_now,
        last_metadata = COALESCE(p_metadata, '{}'::JSONB),
        updated_at = v_now
    WHERE rate_limit_key = v_key;

    RETURN QUERY
    SELECT true, GREATEST(p_max_requests - v_next_count, 0), 0, v_next_count, v_window_start;
    RETURN;
  END IF;

  v_retry := GREATEST(
    1,
    CEIL(EXTRACT(EPOCH FROM ((v_window_start + make_interval(secs => p_window_seconds)) - v_now)))::INTEGER
  );

  UPDATE request_rate_limits
  SET last_request_at = v_now,
      last_metadata = COALESCE(p_metadata, '{}'::JSONB),
      updated_at = v_now
  WHERE rate_limit_key = v_key;

  RETURN QUERY
  SELECT false, 0, v_retry, v_row.request_count, v_window_start;
END;
$$;

GRANT EXECUTE ON FUNCTION consume_request_rate_limit(TEXT, TEXT, INTEGER, INTEGER, JSONB)
  TO anon, authenticated, service_role;

COMMENT ON TABLE request_rate_limits IS
  'Operational rate-limit counters for sensitive API routes';

COMMENT ON FUNCTION consume_request_rate_limit(TEXT, TEXT, INTEGER, INTEGER, JSONB) IS
  'Consumes a request from a scoped rate-limit window and returns allowance state';
