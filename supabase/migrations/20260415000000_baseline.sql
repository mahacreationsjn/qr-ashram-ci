--
-- PostgreSQL database dump
--

-- Canonical baseline generated from the live school-db database on 2026-04-15.
-- Scope: application-managed public schema only.
-- Legacy migration history has been archived under supabase/migrations/archive/.

-- Dumped from database version 15.1 (Ubuntu 15.1-1.pgdg20.04+1)
-- Dumped by pg_dump version 15.4 (Ubuntu 15.4-1.pgdg20.04+1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: aal_level; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.aal_level AS ENUM (
    'aal1',
    'aal2',
    'aal3'
);


--
-- Name: code_challenge_method; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.code_challenge_method AS ENUM (
    's256',
    'plain'
);


--
-- Name: factor_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.factor_status AS ENUM (
    'unverified',
    'verified'
);


--
-- Name: factor_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.factor_type AS ENUM (
    'totp',
    'webauthn'
);


--
-- Name: change_student_lifecycle_atomic(uuid, text, text, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.change_student_lifecycle_atomic(p_student_id uuid, p_target_status text, p_reason text DEFAULT NULL::text, p_effective_date date DEFAULT NULL::date, p_idempotency_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_tenant_id UUID := requesting_tenant_id();
  v_role TEXT := requesting_user_role();
  v_target_status TEXT := upper(trim(COALESCE(p_target_status, '')));
  v_reason TEXT := NULLIF(trim(COALESCE(p_reason, '')), '');
  v_effective_date DATE := COALESCE(p_effective_date, CURRENT_DATE);
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_current_status TEXT;
  v_cached_action TEXT;
  v_cached_result JSONB;
  v_class_retired_count INTEGER := 0;
  v_result JSONB;
BEGIN
  IF v_tenant_id IS NULL OR v_role IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'auth_required',
      'error', 'Authentication required.'
    );
  END IF;

  IF v_role <> ALL (ARRAY['school_admin'::text, 'platform_admin'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'You do not have permission to change enrollment status.'
    );
  END IF;

  IF v_target_status <> ALL (ARRAY['ACTIVE'::text, 'LEFT'::text, 'SUSPENDED'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_target_status',
      'error', 'Invalid enrollment status.'
    );
  END IF;

  IF v_target_status <> 'ACTIVE' AND v_reason IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'reason_required',
      'error', 'Reason is required for LEFT and SUSPENDED transitions.'
    );
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT action, result
    INTO v_cached_action, v_cached_result
    FROM idempotency_keys
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      IF v_cached_action IS DISTINCT FROM 'changeEnrollmentStatus' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'idempotency_conflict',
          'error', 'This idempotency key is already used for a different action.'
        );
      END IF;

      IF v_cached_result IS NOT NULL THEN
        RETURN v_cached_result || jsonb_build_object('duplicate', true);
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'code', 'request_in_progress',
        'error', 'This request is already being processed.'
      );
    END IF;

    BEGIN
      INSERT INTO idempotency_keys (tenant_id, key, action)
      VALUES (v_tenant_id, v_idempotency_key, 'changeEnrollmentStatus');
    EXCEPTION
      WHEN unique_violation THEN
        SELECT action, result
        INTO v_cached_action, v_cached_result
        FROM idempotency_keys
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key
        LIMIT 1;

        IF v_cached_action IS DISTINCT FROM 'changeEnrollmentStatus' THEN
          RETURN jsonb_build_object(
            'success', false,
            'code', 'idempotency_conflict',
            'error', 'This idempotency key is already used for a different action.'
          );
        END IF;

        IF v_cached_result IS NOT NULL THEN
          RETURN v_cached_result || jsonb_build_object('duplicate', true);
        END IF;

        RETURN jsonb_build_object(
          'success', false,
          'code', 'request_in_progress',
          'error', 'This request is already being processed.'
        );
    END;
  END IF;

  SELECT se.enrollment_status
  INTO v_current_status
  FROM student_extensions se
  JOIN profiles p
    ON p.id = se.profile_id
   AND p.tenant_id = se.tenant_id
  WHERE se.profile_id = p_student_id
    AND se.tenant_id = v_tenant_id
    AND p.role = 'student'
    AND p.deleted_at IS NULL
  LIMIT 1
  FOR UPDATE;

  IF v_current_status IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_found',
      'error', 'Student not found.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF NOT (
    (v_current_status = 'ACTIVE' AND v_target_status = ANY (ARRAY['SUSPENDED'::text, 'LEFT'::text])) OR
    (v_current_status = 'SUSPENDED' AND v_target_status = 'ACTIVE')
  ) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'invalid_transition',
      'error', format('Cannot transition enrollment status from %s to %s.', v_current_status, v_target_status)
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF v_current_status = 'ACTIVE' AND v_target_status = 'LEFT' THEN
    UPDATE class_students
    SET deleted_at = now()
    WHERE tenant_id = v_tenant_id
      AND student_profile_id = p_student_id
      AND deleted_at IS NULL;

    GET DIAGNOSTICS v_class_retired_count = ROW_COUNT;
  END IF;

  UPDATE student_extensions
  SET
    enrollment_status = v_target_status,
    enrollment_status_reason = v_reason,
    enrollment_status_date = v_effective_date
  WHERE profile_id = p_student_id
    AND tenant_id = v_tenant_id;

  UPDATE profiles
  SET status = CASE
    WHEN v_target_status = 'ACTIVE' THEN 'ACTIVE'
    ELSE 'INACTIVE'
  END
  WHERE id = p_student_id
    AND tenant_id = v_tenant_id;

  v_result := jsonb_build_object(
    'success', true,
    'previous_status', v_current_status,
    'current_status', v_target_status,
    'effective_date', v_effective_date,
    'class_assignment_cleared', (v_class_retired_count > 0)
  );

  IF v_idempotency_key IS NOT NULL THEN
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key;
  END IF;

  RETURN v_result;
EXCEPTION
  WHEN OTHERS THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'server_error',
      'error', 'Failed to change enrollment status.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
END;
$$;


--
-- Name: FUNCTION change_student_lifecycle_atomic(p_student_id uuid, p_target_status text, p_reason text, p_effective_date date, p_idempotency_key text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.change_student_lifecycle_atomic(p_student_id uuid, p_target_status text, p_reason text, p_effective_date date, p_idempotency_key text) IS 'Atomically changes student lifecycle status with transition guards, profile sync, optional class retirement, and idempotency protection.';


--
-- Name: check_governance_schedule_health(interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_governance_schedule_health(p_expected_interval interval DEFAULT '00:30:00'::interval) RETURNS TABLE(alert_id uuid, created boolean)
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION check_governance_schedule_health(p_expected_interval interval); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.check_governance_schedule_health(p_expected_interval interval) IS 'Emits alert when governance runner appears delayed beyond threshold';


--
-- Name: consume_request_rate_limit(text, text, integer, integer, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.consume_request_rate_limit(p_scope text, p_identifier text, p_window_seconds integer, p_max_requests integer, p_metadata jsonb DEFAULT '{}'::jsonb) RETURNS TABLE(allowed boolean, remaining integer, retry_after_seconds integer, current_count integer, window_started_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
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


--
-- Name: FUNCTION consume_request_rate_limit(p_scope text, p_identifier text, p_window_seconds integer, p_max_requests integer, p_metadata jsonb); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.consume_request_rate_limit(p_scope text, p_identifier text, p_window_seconds integer, p_max_requests integer, p_metadata jsonb) IS 'Consumes a request from a scoped rate-limit window and returns allowance state';


--
-- Name: count_high_alerts_for_dispatch(interval, interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.count_high_alerts_for_dispatch(p_min_age interval DEFAULT '00:05:00'::interval, p_repeat_cooldown interval DEFAULT '00:05:00'::interval) RETURNS integer
    LANGUAGE sql SECURITY DEFINER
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


--
-- Name: FUNCTION count_high_alerts_for_dispatch(p_min_age interval, p_repeat_cooldown interval); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.count_high_alerts_for_dispatch(p_min_age interval, p_repeat_cooldown interval) IS 'Counts eligible high alerts for batched dispatch summary/overflow handling';


--
-- Name: create_pending_subscription_atomic(uuid, text, integer, numeric); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_pending_subscription_atomic(p_school_id uuid, p_plan text, p_student_count integer, p_price_per_student numeric DEFAULT 180.00) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_existing_active UUID;
  v_existing_pending UUID;
  v_subscription_id UUID;
  v_annual_amount NUMERIC;
  v_safe_student_count INTEGER;
BEGIN
  PERFORM 1
  FROM schools
  WHERE id = p_school_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'School not found');
  END IF;

  v_safe_student_count := GREATEST(COALESCE(p_student_count, 0), 0);
  v_annual_amount := v_safe_student_count * p_price_per_student;

  SELECT id INTO v_existing_active
  FROM subscriptions
  WHERE school_id = p_school_id
    AND status = 'active'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_existing_active IS NOT NULL THEN
    RETURN jsonb_build_object('error', 'Subscription is already active');
  END IF;

  SELECT id INTO v_existing_pending
  FROM subscriptions
  WHERE school_id = p_school_id
    AND status = 'pending'
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_existing_pending IS NOT NULL THEN
    UPDATE subscriptions
    SET
      plan = p_plan,
      student_count = v_safe_student_count,
      price_per_student = p_price_per_student,
      annual_amount = v_annual_amount,
      updated_at = now()
    WHERE id = v_existing_pending;

    RETURN jsonb_build_object(
      'success', true,
      'subscription_id', v_existing_pending,
      'reused', true
    );
  END IF;

  INSERT INTO subscriptions (
    school_id,
    plan,
    student_count,
    price_per_student,
    annual_amount,
    status
  ) VALUES (
    p_school_id,
    p_plan,
    v_safe_student_count,
    p_price_per_student,
    v_annual_amount,
    'pending'
  ) RETURNING id INTO v_subscription_id;

  RETURN jsonb_build_object(
    'success', true,
    'subscription_id', v_subscription_id,
    'reused', false
  );
END;
$$;


--
-- Name: create_reconciliation_alerts_for_run(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_reconciliation_alerts_for_run(p_run_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION create_reconciliation_alerts_for_run(p_run_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.create_reconciliation_alerts_for_run(p_run_id uuid) IS 'Creates alerts for production-only unresolved high/critical reconciliation issues. Skips test tenants. Enriches payload with detected/unresolved/production counts.';


--
-- Name: create_system_alert_if_absent(text, text, text, text, text, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.create_system_alert_if_absent(p_alert_type text, p_severity text, p_source text, p_entity_type text, p_entity_id text, p_school_id uuid, p_message text, p_metadata jsonb DEFAULT '{}'::jsonb) RETURNS TABLE(alert_id uuid, created boolean)
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION create_system_alert_if_absent(p_alert_type text, p_severity text, p_source text, p_entity_type text, p_entity_id text, p_school_id uuid, p_message text, p_metadata jsonb); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.create_system_alert_if_absent(p_alert_type text, p_severity text, p_source text, p_entity_type text, p_entity_id text, p_school_id uuid, p_message text, p_metadata jsonb) IS 'Creates system alerts with open-alert dedup. New alerts start in pending_validation lifecycle.';


--
-- Name: enforce_class_students_academic_year(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_class_students_academic_year() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_class_year TEXT;
BEGIN
  SELECT academic_year INTO v_class_year
  FROM classes
  WHERE id = NEW.class_id
    AND tenant_id = NEW.tenant_id
    AND deleted_at IS NULL;

  IF v_class_year IS NULL THEN
    RAISE EXCEPTION 'Referenced class does not exist or is deleted (class_id=%)', NEW.class_id;
  END IF;

  IF NEW.academic_year <> v_class_year THEN
    RAISE EXCEPTION 'class_students.academic_year (%) must match classes.academic_year (%)',
      NEW.academic_year, v_class_year;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: evaluate_student_finance_guard(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.evaluate_student_finance_guard(p_tenant_id uuid, p_student_id uuid, p_operation text) RETURNS TABLE(allowed boolean, enrollment_status text, policy_reason text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_enrollment_status TEXT;
  v_profile_status TEXT;
  v_deleted_at TIMESTAMPTZ;
  v_allow_suspended BOOLEAN;
BEGIN
  SELECT
    COALESCE(
      se.enrollment_status,
      CASE
        WHEN p.status = 'ACTIVE' THEN 'ACTIVE'
        ELSE 'INACTIVE'
      END
    ),
    p.status,
    p.deleted_at
  INTO v_enrollment_status, v_profile_status, v_deleted_at
  FROM profiles p
  LEFT JOIN student_extensions se
    ON se.profile_id = p.id
   AND se.tenant_id = p.tenant_id
  WHERE p.tenant_id = p_tenant_id
    AND p.id = p_student_id
    AND p.role = 'student'
  LIMIT 1;

  IF NOT FOUND OR v_deleted_at IS NOT NULL THEN
    RETURN QUERY SELECT false, 'UNKNOWN', format('student_not_found_for_%s', p_operation);
    RETURN;
  END IF;

  IF v_enrollment_status = 'LEFT' THEN
    RETURN QUERY SELECT false, v_enrollment_status, format('left_student_blocked_for_%s', p_operation);
    RETURN;
  END IF;

  IF v_enrollment_status = 'SUSPENDED' THEN
    v_allow_suspended := finance_allows_suspended_student_operations(p_tenant_id);

    RETURN QUERY SELECT
      v_allow_suspended,
      v_enrollment_status,
      CASE
        WHEN v_allow_suspended THEN format('suspended_student_allowed_for_%s', p_operation)
        ELSE format('suspended_student_blocked_for_%s', p_operation)
      END;
    RETURN;
  END IF;

  IF v_enrollment_status <> 'ACTIVE' OR v_profile_status <> 'ACTIVE' THEN
    RETURN QUERY SELECT false, COALESCE(v_enrollment_status, 'UNKNOWN'), format('non_active_student_blocked_for_%s', p_operation);
    RETURN;
  END IF;

  RETURN QUERY SELECT true, 'ACTIVE', format('active_student_allowed_for_%s', p_operation);
END;
$$;


--
-- Name: fetch_high_alerts_for_dispatch(integer, interval, interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.fetch_high_alerts_for_dispatch(p_batch_limit integer DEFAULT 20, p_min_age interval DEFAULT '00:05:00'::interval, p_repeat_cooldown interval DEFAULT '00:05:00'::interval) RETURNS TABLE(id uuid, alert_type text, severity text, source text, entity_type text, entity_id text, message text, created_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION fetch_high_alerts_for_dispatch(p_batch_limit integer, p_min_age interval, p_repeat_cooldown interval); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.fetch_high_alerts_for_dispatch(p_batch_limit integer, p_min_age interval, p_repeat_cooldown interval) IS 'Returns eligible high/critical open alerts for batched dispatch. Re-validates reconciliation alerts against current issue state before returning.';


--
-- Name: finance_allows_suspended_student_operations(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.finance_allows_suspended_student_operations(p_tenant_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT COALESCE(
    (
      SELECT ff.enabled
      FROM feature_flags ff
      WHERE ff.tenant_id = p_tenant_id
        AND ff.flag_key = 'allow_suspended_student_financial_operations'
      LIMIT 1
    ),
    false
  );
$$;


--
-- Name: generate_invoice_for_payment(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_invoice_for_payment(p_payment_id uuid, p_billing_event_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_payment        RECORD;
  v_invoice_number TEXT;
  v_invoice_id     UUID;
  v_existing_id    UUID;
  v_taxable        DECIMAL(12,2);
  v_gst_amount     DECIMAL(12,2);
  v_total_amount   DECIMAL(12,2);
  v_gst_rate       CONSTANT DECIMAL(5,2) := 18.00;
BEGIN
  SELECT id INTO v_existing_id FROM invoices WHERE payment_id = p_payment_id;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'invoice_id', v_existing_id, 'reused', true);
  END IF;

  SELECT id, school_id, subscription_id, amount
  INTO v_payment
  FROM payments
  WHERE id = p_payment_id AND status = 'success';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Payment not found or not in success status');
  END IF;

  v_total_amount := ROUND(v_payment.amount, 2);
  v_taxable := ROUND(v_total_amount / (1 + (v_gst_rate / 100.0)), 2);
  v_gst_amount := v_total_amount - v_taxable;

  v_invoice_number := generate_invoice_number();

  INSERT INTO invoices (
    invoice_number,
    school_id,
    subscription_id,
    payment_id,
    billing_event_id,
    taxable_amount,
    gst_rate,
    gst_amount,
    total_amount
  ) VALUES (
    v_invoice_number,
    v_payment.school_id,
    v_payment.subscription_id,
    v_payment.id,
    p_billing_event_id,
    v_taxable,
    v_gst_rate,
    v_gst_amount,
    v_total_amount
  )
  RETURNING id INTO v_invoice_id;

  RETURN jsonb_build_object(
    'success', true,
    'invoice_id', v_invoice_id,
    'invoice_number', v_invoice_number,
    'reused', false
  );
END;
$$;


--
-- Name: generate_invoice_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_invoice_number() RETURNS text
    LANGUAGE plpgsql
    AS $$
DECLARE
  v_year TEXT;
  v_seq  BIGINT;
BEGIN
  v_year := to_char(CURRENT_DATE, 'YYYY');
  v_seq  := nextval('billing_invoice_seq');
  RETURN 'INV-' || v_year || '-' || lpad(v_seq::text, 6, '0');
END;
$$;


--
-- Name: generate_qr_hash(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.generate_qr_hash(prefix text) RETURNS text
    LANGUAGE plpgsql
    AS $$
DECLARE
  chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result TEXT := '';
  i INT;
BEGIN
  FOR i IN 1..4 LOOP
    result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  END LOOP;
  RETURN 'QR-' || prefix || '-' || result;
END;
$$;


--
-- Name: get_retryable_billing_events(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_retryable_billing_events(p_limit integer DEFAULT 10) RETURNS TABLE(id uuid, event_type text, razorpay_order_id text, payload jsonb, retry_count integer, max_retries integer)
    LANGUAGE sql STABLE SECURITY DEFINER
    AS $$
  SELECT
    id,
    event_type,
    razorpay_order_id,
    payload,
    retry_count,
    max_retries
  FROM billing_events
  WHERE processing_status IN ('failed', 'retrying')
    AND retry_count < max_retries
    AND (next_retry_at IS NULL OR next_retry_at <= now())
  ORDER BY created_at ASC
  LIMIT p_limit;
$$;


--
-- Name: get_school_admin_email(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_school_admin_email(p_school_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    AS $$
  SELECT au.email
  FROM auth.users au
  INNER JOIN profiles p ON p.user_id = au.id
  WHERE p.tenant_id = p_school_id
    AND p.role      = 'school_admin'
    AND au.email    IS NOT NULL
  ORDER BY p.created_at ASC
  LIMIT 1;
$$;


--
-- Name: guard_fee_ledger_lifecycle(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_fee_ledger_lifecycle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_guard RECORD;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.student_id IS NOT DISTINCT FROM OLD.student_id THEN
    RETURN NEW;
  END IF;

  SELECT *
  INTO v_guard
  FROM evaluate_student_finance_guard(NEW.tenant_id, NEW.student_id, 'fee_creation');

  IF NOT COALESCE(v_guard.allowed, false) THEN
    RAISE EXCEPTION 'Cannot create fee ledger for student in % status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')
      USING ERRCODE = 'P0001', DETAIL = COALESCE(v_guard.policy_reason, 'fee_creation_blocked');
  END IF;

  IF v_guard.enrollment_status = 'SUSPENDED' THEN
    PERFORM log_finance_lifecycle_decision(
      NEW.tenant_id,
      NEW.student_id,
      'finance.fee_creation.suspended_allowed',
      v_guard.enrollment_status,
      v_guard.policy_reason
    );
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_fee_ledger_payment_mutations(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_fee_ledger_payment_mutations() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF current_setting('app.finance_payment_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF COALESCE(NEW.paid_amount, 0) <> 0 OR COALESCE(NEW.status, 'pending') <> 'pending' THEN
      RAISE EXCEPTION 'Fee ledgers must start with pending status and zero paid amount.'
        USING ERRCODE = 'P0001', DETAIL = 'fee_ledger_initial_state_required';
    END IF;
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.paid_amount, 0) IS DISTINCT FROM COALESCE(OLD.paid_amount, 0)
     OR COALESCE(NEW.status, '') IS DISTINCT FROM COALESCE(OLD.status, '') THEN
    RAISE EXCEPTION 'Direct fee payment mutations are not allowed. Use record_fee_payment or record_fee_refund.'
      USING ERRCODE = 'P0001', DETAIL = 'fee_payment_rpc_required';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_fee_transaction_insert(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_fee_transaction_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
  IF current_setting('app.finance_payment_mutation', true) = 'on' THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Direct fee transaction inserts are not allowed. Use record_fee_payment or record_fee_refund.'
    USING ERRCODE = 'P0001', DETAIL = 'fee_transaction_rpc_required';
END;
$$;


--
-- Name: is_test_tenant(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_test_tenant(p_school_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    AS $$
  SELECT COALESCE(
    (SELECT s.is_test FROM schools s WHERE s.id = p_school_id),
    false
  );
$$;


--
-- Name: FUNCTION is_test_tenant(p_school_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.is_test_tenant(p_school_id uuid) IS 'Returns true when the school is flagged as a test/sandbox tenant';


--
-- Name: log_finance_lifecycle_decision(uuid, uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_finance_lifecycle_decision(p_tenant_id uuid, p_student_id uuid, p_action text, p_enrollment_status text, p_policy_reason text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_profile_id UUID;
BEGIN
  IF v_user_id IS NULL THEN
    RETURN;
  END IF;

  SELECT p.id
  INTO v_profile_id
  FROM profiles p
  WHERE p.tenant_id = p_tenant_id
    AND p.user_id = v_user_id
  LIMIT 1;

  INSERT INTO audit_log (
    tenant_id,
    user_id,
    profile_id,
    action,
    entity_type,
    entity_id,
    metadata
  ) VALUES (
    p_tenant_id,
    v_user_id,
    v_profile_id,
    p_action,
    'student',
    p_student_id,
    jsonb_build_object(
      'enrollment_status', p_enrollment_status,
      'policy_reason', p_policy_reason
    )
  );
EXCEPTION
  WHEN OTHERS THEN
    RETURN;
END;
$$;


--
-- Name: mark_alert_delivery_if_due(text, text, integer, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_alert_delivery_if_due(p_alert_type text, p_priority text, p_cooldown_minutes integer, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_now TIMESTAMPTZ := now();
  v_existing alert_delivery_state%ROWTYPE;
BEGIN
  IF p_alert_type IS NULL OR length(trim(p_alert_type)) = 0 THEN
    RETURN FALSE;
  END IF;

  IF p_priority NOT IN ('P1', 'P2', 'P3') THEN
    RETURN FALSE;
  END IF;

  SELECT * INTO v_existing
  FROM alert_delivery_state
  WHERE alert_type = p_alert_type
  FOR UPDATE;

  IF NOT FOUND THEN
    INSERT INTO alert_delivery_state (
      alert_type,
      last_priority,
      last_sent_at,
      delivery_count,
      last_payload,
      created_at,
      updated_at
    ) VALUES (
      p_alert_type,
      p_priority,
      v_now,
      1,
      COALESCE(p_payload, '{}'::JSONB),
      v_now,
      v_now
    );
    RETURN TRUE;
  END IF;

  IF v_existing.last_sent_at > (v_now - make_interval(mins => GREATEST(p_cooldown_minutes, 1))) THEN
    RETURN FALSE;
  END IF;

  UPDATE alert_delivery_state
  SET
    last_priority = p_priority,
    last_sent_at = v_now,
    delivery_count = alert_delivery_state.delivery_count + 1,
    last_payload = COALESCE(p_payload, '{}'::JSONB),
    updated_at = v_now
  WHERE alert_type = p_alert_type;

  RETURN TRUE;
END;
$$;


--
-- Name: FUNCTION mark_alert_delivery_if_due(p_alert_type text, p_priority text, p_cooldown_minutes integer, p_payload jsonb); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.mark_alert_delivery_if_due(p_alert_type text, p_priority text, p_cooldown_minutes integer, p_payload jsonb) IS 'Returns true when an alert delivery is due by policy; updates last sent timestamp atomically';


--
-- Name: mark_alerts_dispatched(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_alerts_dispatched(p_alert_ids uuid[]) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION mark_alerts_dispatched(p_alert_ids uuid[]); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.mark_alerts_dispatched(p_alert_ids uuid[]) IS 'Marks alerts as notified after successful dispatcher email delivery';


--
-- Name: mark_billing_event_dead_letter(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_billing_event_dead_letter(p_event_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_event RECORD;
BEGIN
  UPDATE billing_events
  SET
    processing_status = 'dead_letter',
    processed_at      = now(),
    error_message     = COALESCE(error_message || ' | ', '') || '[DLQ: max retries exceeded]'
  WHERE id = p_event_id;

  SELECT id, school_id, event_type INTO v_event
  FROM billing_events
  WHERE id = p_event_id;

  IF v_event.id IS NULL THEN
    RETURN;
  END IF;

  -- Emit an operator-visible alert with built-in dedup semantics.
  PERFORM create_system_alert_if_absent(
    'billing_event_dead_letter',
    'high',
    'governance',
    'billing_event',
    p_event_id::text,
    v_event.school_id,
    'Billing event moved to DLQ: ' || COALESCE(v_event.event_type, 'unknown'),
    jsonb_build_object('billing_event_id', p_event_id::text, 'event_type', v_event.event_type)
  );
END;
$$;


--
-- Name: mark_mobile_attendance_by_qr(uuid, date, text, text, text, timestamp with time zone, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_mobile_attendance_by_qr(p_class_id uuid, p_session_date date, p_session_type text, p_qr_hash text, p_status_code text, p_recorded_at timestamp with time zone, p_idempotency_key text, p_payload_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_tenant_id UUID := requesting_tenant_id();
  v_role TEXT := requesting_user_role();
  v_actor_profile_id UUID;
  v_student_id UUID;
  v_student_name TEXT;
  v_status_id INTEGER;
  v_session_id UUID;
  v_session_status TEXT;
  v_existing_record_id UUID;
  v_existing_status_id INTEGER;
  v_existing_payload_hash TEXT;
  v_existing_result JSONB;
  v_result JSONB;
  v_reserved BOOLEAN := false;
BEGIN
  IF v_tenant_id IS NULL OR v_role IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'auth_required',
      'error', 'A valid tenant session is required.'
    );
  END IF;

  IF v_role NOT IN ('teacher', 'school_admin', 'platform_admin') THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'This role cannot mark attendance.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_idempotency_key, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'missing_idempotency_key',
      'error', 'Attendance requests must include an idempotency key.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_payload_hash, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'missing_payload_hash',
      'error', 'Attendance requests must include a payload hash.'
    );
  END IF;

  SELECT payload_hash, result
  INTO v_existing_payload_hash, v_existing_result
  FROM idempotency_keys
  WHERE tenant_id = v_tenant_id
    AND key = p_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    IF v_existing_payload_hash IS NOT NULL AND v_existing_payload_hash <> p_payload_hash THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'idempotency_key_reused_with_different_payload',
        'error', 'This request key was already used for a different payload.'
      );
    END IF;

    IF v_existing_result IS NOT NULL THEN
      RETURN v_existing_result || jsonb_build_object('duplicate', true);
    END IF;

    RETURN jsonb_build_object(
      'success', false,
      'code', 'request_in_progress',
      'error', 'This attendance request is already being processed.'
    );
  END IF;

  BEGIN
    INSERT INTO idempotency_keys (tenant_id, key, action, payload_hash)
    VALUES (v_tenant_id, p_idempotency_key, 'markMobileAttendanceByQr', p_payload_hash);
    v_reserved := true;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT payload_hash, result
      INTO v_existing_payload_hash, v_existing_result
      FROM idempotency_keys
      WHERE tenant_id = v_tenant_id
        AND key = p_idempotency_key
      LIMIT 1;

      IF v_existing_payload_hash IS NOT NULL AND v_existing_payload_hash <> p_payload_hash THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'idempotency_key_reused_with_different_payload',
          'error', 'This request key was already used for a different payload.'
        );
      END IF;

      IF v_existing_result IS NOT NULL THEN
        RETURN v_existing_result || jsonb_build_object('duplicate', true);
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'code', 'request_in_progress',
        'error', 'This attendance request is already being processed.'
      );
  END;

  SELECT id
  INTO v_actor_profile_id
  FROM profiles
  WHERE tenant_id = v_tenant_id
    AND user_id = auth.uid()
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_actor_profile_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'profile_not_found',
      'error', 'No active profile exists for this authenticated user.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id
  INTO v_status_id
  FROM attendance_status_types
  WHERE code = p_status_code;

  IF v_status_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'invalid_status_code',
      'error', 'Attendance status code is invalid.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id, full_name
  INTO v_student_id, v_student_name
  FROM profiles
  WHERE tenant_id = v_tenant_id
    AND qr_hash = p_qr_hash
    AND role = 'student'
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_student_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_found',
      'error', 'No student matches this QR code.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM class_students
    WHERE tenant_id = v_tenant_id
      AND class_id = p_class_id
      AND student_profile_id = v_student_id
  ) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_enrolled',
      'error', 'This student is not enrolled in the selected class.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id, status
  INTO v_session_id, v_session_status
  FROM attendance_sessions
  WHERE tenant_id = v_tenant_id
    AND class_id = p_class_id
    AND session_date = p_session_date
    AND session_type = p_session_type
  FOR UPDATE;

  IF v_session_id IS NULL THEN
    INSERT INTO attendance_sessions (
      tenant_id,
      class_id,
      session_date,
      session_type,
      marked_by,
      marked_at,
      status
    ) VALUES (
      v_tenant_id,
      p_class_id,
      p_session_date,
      p_session_type,
      v_actor_profile_id,
      COALESCE(p_recorded_at, now()),
      'open'
    )
    RETURNING id INTO v_session_id;
  ELSIF v_session_status = 'finalized' THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'session_finalized',
      'error', 'This attendance session has already been finalized.'
    );
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  SELECT id, status_id
  INTO v_existing_record_id, v_existing_status_id
  FROM attendance_records
  WHERE tenant_id = v_tenant_id
    AND session_id = v_session_id
    AND student_id = v_student_id
  FOR UPDATE;

  IF v_existing_record_id IS NOT NULL THEN
    IF v_existing_status_id = v_status_id THEN
      v_result := jsonb_build_object(
        'success', true,
        'session_id', v_session_id,
        'record_id', v_existing_record_id,
        'student_id', v_student_id,
        'student_name', v_student_name,
        'already_marked', true
      );
    ELSE
      v_result := jsonb_build_object(
        'success', false,
        'code', 'attendance_already_recorded_with_different_status',
        'error', 'Attendance already exists for this student with a different status.',
        'session_id', v_session_id,
        'record_id', v_existing_record_id,
        'student_id', v_student_id,
        'student_name', v_student_name,
        'already_marked', true
      );
    END IF;

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = p_idempotency_key;
    RETURN v_result;
  END IF;

  INSERT INTO attendance_records (
    tenant_id,
    session_id,
    student_id,
    status_id,
    marked_by,
    marked_at
  ) VALUES (
    v_tenant_id,
    v_session_id,
    v_student_id,
    v_status_id,
    v_actor_profile_id,
    COALESCE(p_recorded_at, now())
  )
  RETURNING id INTO v_existing_record_id;

  v_result := jsonb_build_object(
    'success', true,
    'session_id', v_session_id,
    'record_id', v_existing_record_id,
    'student_id', v_student_id,
    'student_name', v_student_name,
    'already_marked', false
  );

  UPDATE idempotency_keys
  SET result = v_result
  WHERE tenant_id = v_tenant_id
    AND key = p_idempotency_key;

  RETURN v_result;
EXCEPTION
  WHEN OTHERS THEN
    IF v_reserved THEN
      DELETE FROM idempotency_keys
      WHERE tenant_id = v_tenant_id
        AND key = p_idempotency_key
        AND result IS NULL;
    END IF;
    RETURN jsonb_build_object(
      'success', false,
      'code', 'server_error',
      'error', 'Attendance request failed unexpectedly. Please retry.'
    );
END;
$$;


--
-- Name: FUNCTION mark_mobile_attendance_by_qr(p_class_id uuid, p_session_date date, p_session_type text, p_qr_hash text, p_status_code text, p_recorded_at timestamp with time zone, p_idempotency_key text, p_payload_hash text); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.mark_mobile_attendance_by_qr(p_class_id uuid, p_session_date date, p_session_type text, p_qr_hash text, p_status_code text, p_recorded_at timestamp with time zone, p_idempotency_key text, p_payload_hash text) IS 'Mobile-safe attendance write path with tenant/role enforcement and idempotency key protection.';


--
-- Name: move_student_atomic(uuid, text, uuid, text, date, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.move_student_atomic(p_student_id uuid, p_type text, p_target_class_id uuid, p_reason text, p_effective_date date, p_to_academic_year text DEFAULT NULL::text, p_idempotency_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_tenant_id UUID := requesting_tenant_id();
  v_role TEXT := requesting_user_role();
  v_actor_profile_id UUID;
  v_current_assignment_id UUID;
  v_current_class_id UUID;
  v_current_class_name TEXT;
  v_current_class_section TEXT;
  v_current_academic_year TEXT;
  v_target_class_name TEXT;
  v_target_class_section TEXT;
  v_target_academic_year TEXT;
  v_to_year TEXT;
  v_movement_id UUID;
  v_duplicate_movement_id UUID;
  v_effective_date DATE := COALESCE(p_effective_date, CURRENT_DATE);
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_cached_result JSONB;
  v_result JSONB;
BEGIN
  IF v_tenant_id IS NULL OR v_role IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'auth_required',
      'error', 'Authentication required.'
    );
  END IF;

  IF v_role <> ALL (ARRAY['school_admin'::text, 'platform_admin'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'You do not have permission to move students.'
    );
  END IF;

  IF p_type <> ALL (ARRAY['SECTION_CHANGE'::text, 'CLASS_CHANGE'::text, 'ACADEMIC_PROMOTION'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_type',
      'error', 'Invalid movement type.'
    );
  END IF;

  IF NULLIF(trim(COALESCE(p_reason, '')), '') IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'reason_required',
      'error', 'Reason is required.'
    );
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT result
    INTO v_cached_result
    FROM idempotency_keys
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      IF v_cached_result IS NOT NULL THEN
        RETURN v_cached_result || jsonb_build_object('duplicate', true);
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'code', 'request_in_progress',
        'error', 'This request is already being processed.'
      );
    END IF;

    BEGIN
      INSERT INTO idempotency_keys (tenant_id, key, action)
      VALUES (v_tenant_id, v_idempotency_key, 'moveStudent');
    EXCEPTION
      WHEN unique_violation THEN
        SELECT result
        INTO v_cached_result
        FROM idempotency_keys
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key
        LIMIT 1;

        IF v_cached_result IS NOT NULL THEN
          RETURN v_cached_result || jsonb_build_object('duplicate', true);
        END IF;

        RETURN jsonb_build_object(
          'success', false,
          'code', 'request_in_progress',
          'error', 'This request is already being processed.'
        );
    END;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM profiles
    WHERE id = p_student_id
      AND tenant_id = v_tenant_id
      AND role = 'student'
      AND deleted_at IS NULL
  ) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_not_found',
      'error', 'Student not found.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  SELECT id
  INTO v_actor_profile_id
  FROM profiles
  WHERE tenant_id = v_tenant_id
    AND user_id = auth.uid()
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_actor_profile_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'actor_profile_not_found',
      'error', 'Your profile could not be resolved.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  -- KEY FIX: derive v_current_academic_year from classes (c.academic_year),
  -- never from class_students (cs.academic_year) which can drift.
  SELECT
    cs.id,
    cs.class_id,
    c.name,
    c.section,
    c.academic_year          -- was: cs.academic_year
  INTO
    v_current_assignment_id,
    v_current_class_id,
    v_current_class_name,
    v_current_class_section,
    v_current_academic_year
  FROM class_students cs
  JOIN classes c
    ON c.id = cs.class_id
   AND c.tenant_id = cs.tenant_id
   AND c.deleted_at IS NULL
  WHERE cs.tenant_id = v_tenant_id
    AND cs.student_profile_id = p_student_id
    AND cs.deleted_at IS NULL
  LIMIT 1
  FOR UPDATE;

  IF v_current_assignment_id IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'missing_assignment',
      'error', 'Student has no active class assignment.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  SELECT name, section, academic_year
  INTO v_target_class_name, v_target_class_section, v_target_academic_year
  FROM classes
  WHERE id = p_target_class_id
    AND tenant_id = v_tenant_id
    AND deleted_at IS NULL
  LIMIT 1;

  IF v_target_class_name IS NULL THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'invalid_class',
      'error', 'Selected class is invalid.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF v_current_class_id = p_target_class_id THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'same_class',
      'error', 'Cannot move to the same class.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  IF p_type = 'SECTION_CHANGE' THEN
    IF v_current_class_name IS DISTINCT FROM v_target_class_name
       OR v_current_class_section = v_target_class_section THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_section_change',
        'error', 'Section change requires same class level and different section.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;

    IF v_current_academic_year <> v_target_academic_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_section_year',
        'error', 'Section change must stay in the same academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;
  ELSIF p_type = 'CLASS_CHANGE' THEN
    IF v_current_academic_year <> v_target_academic_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_class_change_year',
        'error', 'Class change must stay in the same academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;
  ELSIF p_type = 'ACADEMIC_PROMOTION' THEN
    v_to_year := COALESCE(NULLIF(trim(COALESCE(p_to_academic_year, '')), ''), v_target_academic_year);

    IF v_to_year = v_current_academic_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'invalid_promotion_year',
        'error', 'Promotion must move to a different academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;

    IF v_target_academic_year <> v_to_year THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'promotion_year_mismatch',
        'error', 'Target class does not match the selected promotion year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;

    IF EXISTS (
      SELECT 1
      FROM student_class_movements
      WHERE tenant_id = v_tenant_id
        AND student_id = p_student_id
        AND movement_type = 'ACADEMIC_PROMOTION'
        AND to_academic_year = v_to_year
      LIMIT 1
    ) THEN
      v_result := jsonb_build_object(
        'success', false,
        'code', 'promotion_exists',
        'error', 'Student is already promoted for this academic year.'
      );

      IF v_idempotency_key IS NOT NULL THEN
        UPDATE idempotency_keys
        SET result = v_result
        WHERE tenant_id = v_tenant_id
          AND key = v_idempotency_key;
      END IF;

      RETURN v_result;
    END IF;
  END IF;

  SELECT id
  INTO v_duplicate_movement_id
  FROM student_class_movements
  WHERE tenant_id = v_tenant_id
    AND student_id = p_student_id
    AND movement_type = p_type
    AND from_class_id = v_current_class_id
    AND to_class_id = p_target_class_id
    AND effective_date = v_effective_date
    AND lower(reason) = lower(trim(p_reason))
  ORDER BY created_at DESC
  LIMIT 1;

  IF v_duplicate_movement_id IS NOT NULL THEN
    v_result := jsonb_build_object(
      'success', true,
      'duplicate', true,
      'movement_id', v_duplicate_movement_id,
      'previous_class', jsonb_build_object(
        'id', v_current_class_id,
        'name', v_current_class_name,
        'section', v_current_class_section,
        'academicYear', v_current_academic_year
      ),
      'current_class', jsonb_build_object(
        'id', p_target_class_id,
        'name', v_target_class_name,
        'section', v_target_class_section,
        'academicYear', v_target_academic_year
      )
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
  END IF;

  INSERT INTO student_class_movements (
    tenant_id,
    student_id,
    from_class_id,
    to_class_id,
    movement_type,
    from_academic_year,
    to_academic_year,
    reason,
    moved_by,
    effective_date
  ) VALUES (
    v_tenant_id,
    p_student_id,
    v_current_class_id,
    p_target_class_id,
    p_type,
    v_current_academic_year,
    v_target_academic_year,
    trim(p_reason),
    v_actor_profile_id,
    v_effective_date
  )
  RETURNING id INTO v_movement_id;

  UPDATE class_students
  SET deleted_at = now()
  WHERE id = v_current_assignment_id;

  -- KEY FIX: academic_year derived from v_target_academic_year (from classes table)
  INSERT INTO class_students (
    tenant_id,
    class_id,
    student_profile_id,
    academic_year
  ) VALUES (
    v_tenant_id,
    p_target_class_id,
    p_student_id,
    v_target_academic_year   -- always from classes.academic_year
  );

  v_result := jsonb_build_object(
    'success', true,
    'movement_id', v_movement_id,
    'previous_class', jsonb_build_object(
      'id', v_current_class_id,
      'name', v_current_class_name,
      'section', v_current_class_section,
      'academicYear', v_current_academic_year
    ),
    'current_class', jsonb_build_object(
      'id', p_target_class_id,
      'name', v_target_class_name,
      'section', v_target_class_section,
      'academicYear', v_target_academic_year
    )
  );

  IF v_idempotency_key IS NOT NULL THEN
    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = v_tenant_id
      AND key = v_idempotency_key;
  END IF;

  RETURN v_result;
EXCEPTION
  WHEN unique_violation THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'promotion_exists',
      'error', 'Student is already promoted for this academic year.'
    );

    IF v_idempotency_key IS NOT NULL THEN
      UPDATE idempotency_keys
      SET result = v_result
      WHERE tenant_id = v_tenant_id
        AND key = v_idempotency_key;
    END IF;

    RETURN v_result;
END;
$$;


--
-- Name: prevent_student_class_movements_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_student_class_movements_mutation() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  RAISE EXCEPTION 'student_class_movements is immutable';
END;
$$;


--
-- Name: process_subscription_expiry(date); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_subscription_expiry(p_as_of_date date DEFAULT CURRENT_DATE) RETURNS TABLE(expired_count integer)
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION process_subscription_expiry(p_as_of_date date); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.process_subscription_expiry(p_as_of_date date) IS 'Automates active->expired transition based on renewal_date';


--
-- Name: provision_default_classes_for_school(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provision_default_classes_for_school() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  target_academic_year TEXT;
BEGIN
  target_academic_year := CASE
    WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 4 THEN
      format(
        '%s-%s',
        EXTRACT(YEAR FROM CURRENT_DATE)::INT,
        lpad(((EXTRACT(YEAR FROM CURRENT_DATE)::INT + 1) % 100)::TEXT, 2, '0')
      )
    ELSE
      format(
        '%s-%s',
        EXTRACT(YEAR FROM CURRENT_DATE)::INT - 1,
        lpad((EXTRACT(YEAR FROM CURRENT_DATE)::INT % 100)::TEXT, 2, '0')
      )
  END;

  INSERT INTO classes (tenant_id, name, section, academic_year)
  SELECT NEW.id, template.name, template.section, target_academic_year
  FROM (VALUES
    ('Nursery', 'A'),
    ('Nursery', 'B'),
    ('LKG', 'A'),
    ('LKG', 'B'),
    ('UKG', 'A'),
    ('UKG', 'B'),
    ('Class 1', 'A'),
    ('Class 1', 'B'),
    ('Class 2', 'A'),
    ('Class 2', 'B'),
    ('Class 3', 'A'),
    ('Class 3', 'B'),
    ('Class 4', 'A'),
    ('Class 4', 'B'),
    ('Class 5', 'A'),
    ('Class 5', 'B'),
    ('Class 6', 'A'),
    ('Class 6', 'B'),
    ('Class 7', 'A'),
    ('Class 7', 'B'),
    ('Class 8', 'A'),
    ('Class 8', 'B'),
    ('Class 9', 'A'),
    ('Class 9', 'B'),
    ('Class 10', 'A'),
    ('Class 10', 'B'),
    ('Class 11', 'A'),
    ('Class 11', 'B'),
    ('Class 12', 'A'),
    ('Class 12', 'B')
  ) AS template(name, section)
  ON CONFLICT (tenant_id, name, section, academic_year) DO NOTHING;

  RETURN NEW;
END;
$$;


--
-- Name: record_fee_payment(uuid, uuid, numeric, text, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_fee_payment(p_tenant_id uuid, p_ledger_id uuid, p_amount numeric, p_payment_method text, p_transaction_ref text, p_received_by uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_ledger RECORD;
  v_total_paid NUMERIC;
  v_total_refunded NUMERIC;
  v_net_paid NUMERIC;
  v_remaining_due NUMERIC;
  v_status TEXT;
  v_receipt TEXT;
  v_txn_id UUID;
BEGIN
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object('error', 'Payment amount must be positive');
  END IF;

  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_paid
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id
    AND tenant_id = p_tenant_id
    AND COALESCE(transaction_type, 'payment') = 'payment';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_refunded
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id
    AND tenant_id = p_tenant_id
    AND COALESCE(transaction_type, 'payment') = 'refund';

  v_net_paid := v_total_paid - v_total_refunded;
  v_remaining_due := v_ledger.amount - v_net_paid;

  IF v_remaining_due <= 0 THEN
    RETURN jsonb_build_object('error', 'This fee has already been fully paid');
  END IF;

  IF p_amount > v_remaining_due THEN
    RETURN jsonb_build_object('error', 'Payment exceeds balance due');
  END IF;

  v_receipt := 'RCP-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  INSERT INTO fee_transactions (
    tenant_id,
    ledger_id,
    amount,
    payment_method,
    transaction_ref,
    received_by,
    received_at,
    receipt_number,
    transaction_type
  ) VALUES (
    p_tenant_id,
    p_ledger_id,
    p_amount,
    p_payment_method,
    NULLIF(p_transaction_ref, ''),
    p_received_by,
    now(),
    v_receipt,
    'payment'
  )
  RETURNING id INTO v_txn_id;

  v_net_paid := v_net_paid + p_amount;

  v_status := CASE
    WHEN v_net_paid >= v_ledger.amount THEN 'paid'
    WHEN v_net_paid > 0 THEN 'partial'
    ELSE 'pending'
  END;

  UPDATE fee_ledgers
  SET status = v_status,
      paid_amount = GREATEST(v_net_paid, 0)
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'total_paid', v_net_paid
  );
END;
$$;


--
-- Name: record_fee_payment(uuid, uuid, numeric, text, text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_fee_payment(p_tenant_id uuid, p_ledger_id uuid, p_amount numeric, p_payment_method text, p_transaction_ref text, p_received_by uuid, p_idempotency_key text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_ledger RECORD;
  v_total_paid NUMERIC;
  v_total_refunded NUMERIC;
  v_net_paid NUMERIC;
  v_remaining_due NUMERIC;
  v_status TEXT;
  v_receipt TEXT;
  v_txn_id UUID;
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
  v_cached_action TEXT;
  v_cached_result JSONB;
  v_result JSONB;
  v_guard RECORD;
BEGIN
  IF v_idempotency_key IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'idempotency_key_required',
      'error', 'Idempotency key is required for fee payments.'
    );
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'invalid_amount',
      'error', 'Payment amount must be positive'
    );
  END IF;

  SELECT action, result
  INTO v_cached_action, v_cached_result
  FROM idempotency_keys
  WHERE tenant_id = p_tenant_id
    AND key = v_idempotency_key
  LIMIT 1;

  IF FOUND THEN
    IF v_cached_action IS DISTINCT FROM 'recordFeePayment' THEN
      RETURN jsonb_build_object(
        'success', false,
        'code', 'idempotency_conflict',
        'error', 'This idempotency key is already used for a different action.'
      );
    END IF;

    IF v_cached_result IS NOT NULL THEN
      RETURN v_cached_result || jsonb_build_object('duplicate', true);
    END IF;

    RETURN jsonb_build_object(
      'success', false,
      'code', 'request_in_progress',
      'error', 'This payment request is already being processed.'
    );
  END IF;

  BEGIN
    INSERT INTO idempotency_keys (tenant_id, key, action)
    VALUES (p_tenant_id, v_idempotency_key, 'recordFeePayment');
  EXCEPTION
    WHEN unique_violation THEN
      SELECT action, result
      INTO v_cached_action, v_cached_result
      FROM idempotency_keys
      WHERE tenant_id = p_tenant_id
        AND key = v_idempotency_key
      LIMIT 1;

      IF v_cached_action IS DISTINCT FROM 'recordFeePayment' THEN
        RETURN jsonb_build_object(
          'success', false,
          'code', 'idempotency_conflict',
          'error', 'This idempotency key is already used for a different action.'
        );
      END IF;

      IF v_cached_result IS NOT NULL THEN
        RETURN v_cached_result || jsonb_build_object('duplicate', true);
      END IF;

      RETURN jsonb_build_object(
        'success', false,
        'code', 'request_in_progress',
        'error', 'This payment request is already being processed.'
      );
  END;

  SELECT id, student_id, amount, status
  INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id
    AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'fee_not_found',
      'error', 'Fee ledger not found'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  SELECT *
  INTO v_guard
  FROM evaluate_student_finance_guard(p_tenant_id, v_ledger.student_id, 'payment');

  IF NOT COALESCE(v_guard.allowed, false) THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'student_lifecycle_blocked',
      'error', format('Cannot record payment for student in %s status.', COALESCE(v_guard.enrollment_status, 'UNKNOWN')),
      'enrollment_status', v_guard.enrollment_status
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  IF v_guard.enrollment_status = 'SUSPENDED' THEN
    PERFORM log_finance_lifecycle_decision(
      p_tenant_id,
      v_ledger.student_id,
      'finance.payment.suspended_allowed',
      v_guard.enrollment_status,
      v_guard.policy_reason
    );
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_paid
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id
    AND tenant_id = p_tenant_id
    AND COALESCE(transaction_type, 'payment') = 'payment';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_refunded
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id
    AND tenant_id = p_tenant_id
    AND COALESCE(transaction_type, 'payment') = 'refund';

  v_net_paid := v_total_paid - v_total_refunded;
  v_remaining_due := v_ledger.amount - v_net_paid;

  IF v_remaining_due <= 0 THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'already_paid',
      'error', 'This fee has already been fully paid'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  IF p_amount > v_remaining_due THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'amount_exceeds_balance',
      'error', 'Payment exceeds balance due'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
  END IF;

  v_receipt := 'RCP-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  PERFORM set_config('app.finance_payment_mutation', 'on', true);

  INSERT INTO fee_transactions (
    tenant_id,
    ledger_id,
    amount,
    payment_method,
    transaction_ref,
    received_by,
    received_at,
    receipt_number,
    transaction_type
  ) VALUES (
    p_tenant_id,
    p_ledger_id,
    p_amount,
    p_payment_method,
    NULLIF(p_transaction_ref, ''),
    p_received_by,
    now(),
    v_receipt,
    'payment'
  )
  RETURNING id INTO v_txn_id;

  v_net_paid := v_net_paid + p_amount;

  v_status := CASE
    WHEN v_net_paid >= v_ledger.amount THEN 'paid'
    WHEN v_net_paid > 0 THEN 'partial'
    ELSE 'pending'
  END;

  UPDATE fee_ledgers
  SET status = v_status,
      paid_amount = GREATEST(v_net_paid, 0)
  WHERE id = p_ledger_id
    AND tenant_id = p_tenant_id;

  v_result := jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'total_paid', v_net_paid
  );

  UPDATE idempotency_keys
  SET result = v_result
  WHERE tenant_id = p_tenant_id
    AND key = v_idempotency_key;

  RETURN v_result;
EXCEPTION
  WHEN OTHERS THEN
    v_result := jsonb_build_object(
      'success', false,
      'code', 'server_error',
      'error', 'Failed to record payment.'
    );

    UPDATE idempotency_keys
    SET result = v_result
    WHERE tenant_id = p_tenant_id
      AND key = v_idempotency_key;

    RETURN v_result;
END;
$$;


--
-- Name: record_fee_refund(uuid, uuid, numeric, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_fee_refund(p_tenant_id uuid, p_ledger_id uuid, p_amount numeric, p_reason text, p_refunded_by uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
  v_ledger RECORD;
  v_total_paid NUMERIC;
  v_total_refunded NUMERIC;
  v_net NUMERIC;
  v_status TEXT;
  v_receipt TEXT;
  v_txn_id UUID;
BEGIN
  SELECT id, amount, status INTO v_ledger
  FROM fee_ledgers
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Fee ledger not found');
  END IF;

  SELECT COALESCE(SUM(amount), 0) INTO v_total_paid
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id AND tenant_id = p_tenant_id AND transaction_type = 'payment';

  SELECT COALESCE(SUM(amount), 0) INTO v_total_refunded
  FROM fee_transactions
  WHERE ledger_id = p_ledger_id AND tenant_id = p_tenant_id AND transaction_type = 'refund';

  v_net := v_total_paid - v_total_refunded;

  IF p_amount > v_net THEN
    RETURN jsonb_build_object('error', 'Refund amount exceeds net paid amount');
  END IF;

  v_receipt := 'RFD-' || EXTRACT(YEAR FROM now())::TEXT || '-' ||
               LPAD(nextval('fee_receipt_seq')::TEXT, 6, '0');

  PERFORM set_config('app.finance_payment_mutation', 'on', true);

  INSERT INTO fee_transactions (
    tenant_id, ledger_id, amount, payment_method,
    transaction_ref, received_by, received_at, receipt_number, transaction_type
  ) VALUES (
    p_tenant_id, p_ledger_id, p_amount, 'refund',
    COALESCE(p_reason, 'Staff correction'), p_refunded_by, now(), v_receipt, 'refund'
  ) RETURNING id INTO v_txn_id;

  v_net := v_net - p_amount;

  v_status := CASE
    WHEN v_net <= 0 THEN 'pending'
    WHEN v_net >= v_ledger.amount THEN 'paid'
    ELSE 'partial'
  END;

  UPDATE fee_ledgers
  SET status = v_status,
      paid_amount = GREATEST(v_net, 0)
  WHERE id = p_ledger_id AND tenant_id = p_tenant_id;

  RETURN jsonb_build_object(
    'success', true,
    'transaction_id', v_txn_id,
    'receipt_number', v_receipt,
    'new_status', v_status,
    'net_paid', v_net
  );
END;
$$;


--
-- Name: register_staff_atomic(uuid, text, text, text, text, text, text, text, date, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_staff_atomic(p_tenant_id uuid, p_first_name text, p_last_name text, p_profile_role text, p_contact_phone text, p_contact_email text, p_designation text, p_department text, p_joined_date date, p_staff_role text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_profile_id UUID;
BEGIN
  IF p_profile_role NOT IN ('teacher', 'school_admin', 'staff') THEN
    RETURN jsonb_build_object('error', 'Invalid profile role');
  END IF;

  IF p_staff_role NOT IN ('TEACHER', 'SCHOOL_ADMIN', 'STAFF_OPERATOR') THEN
    RETURN jsonb_build_object('error', 'Invalid staff role');
  END IF;

  INSERT INTO profiles (
    tenant_id,
    full_name,
    first_name,
    last_name,
    role,
    qr_hash,
    status,
    contact_phone,
    contact_email
  ) VALUES (
    p_tenant_id,
    concat_ws(' ', p_first_name, p_last_name),
    p_first_name,
    p_last_name,
    p_profile_role,
    '',
    'ACTIVE',
    NULLIF(p_contact_phone, ''),
    NULLIF(p_contact_email, '')
  )
  RETURNING id INTO v_profile_id;

  INSERT INTO staff_extensions (
    profile_id,
    tenant_id,
    designation,
    department,
    joined_date,
    staff_role
  ) VALUES (
    v_profile_id,
    p_tenant_id,
    NULLIF(p_designation, ''),
    NULLIF(p_department, ''),
    p_joined_date,
    p_staff_role
  );

  RETURN jsonb_build_object('success', true, 'profile_id', v_profile_id);
END;
$$;


--
-- Name: register_student_atomic(uuid, text, text, text, text, text, date, text, text, text, text, text, text, text, uuid, text, text[], text, boolean, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.register_student_atomic(p_tenant_id uuid, p_first_name text, p_last_name text, p_admission_number text, p_roll_number text, p_gender text, p_dob date, p_academic_year text, p_contact_phone text, p_contact_email text, p_aadhaar_number text, p_religion text, p_social_category text, p_emergency_contact text, p_class_id uuid, p_blood_group text, p_allergies text[], p_special_instructions text, p_alert_flag boolean, p_parents jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_student_id UUID;
  v_parent JSONB;
  v_parent_id UUID;
BEGIN
  IF jsonb_typeof(p_parents) <> 'array' OR jsonb_array_length(p_parents) = 0 THEN
    RETURN jsonb_build_object('error', 'At least one guardian is required');
  END IF;

  INSERT INTO profiles (
    tenant_id,
    full_name,
    first_name,
    last_name,
    role,
    qr_hash,
    status,
    contact_phone,
    contact_email
  ) VALUES (
    p_tenant_id,
    concat_ws(' ', p_first_name, p_last_name),
    p_first_name,
    p_last_name,
    'student',
    '',
    'ACTIVE',
    NULLIF(p_contact_phone, ''),
    NULLIF(p_contact_email, '')
  )
  RETURNING id INTO v_student_id;

  INSERT INTO student_extensions (
    profile_id,
    tenant_id,
    admission_number,
    roll_number,
    gender,
    aadhaar_number,
    religion,
    social_category,
    emergency_contact,
    dob,
    enrollment_date,
    academic_year
  ) VALUES (
    v_student_id,
    p_tenant_id,
    p_admission_number,
    NULLIF(p_roll_number, ''),
    p_gender,
    NULLIF(p_aadhaar_number, ''),
    NULLIF(p_religion, ''),
    NULLIF(UPPER(p_social_category), ''),
    NULLIF(p_emergency_contact, ''),
    p_dob,
    CURRENT_DATE,
    p_academic_year
  );

  INSERT INTO student_health_records (
    student_profile_id,
    tenant_id,
    blood_group,
    allergies,
    special_instructions,
    alert_flag
  ) VALUES (
    v_student_id,
    p_tenant_id,
    NULLIF(p_blood_group, ''),
    COALESCE(p_allergies, ARRAY[]::TEXT[]),
    NULLIF(p_special_instructions, ''),
    COALESCE(p_alert_flag, false)
  );

  FOR v_parent IN SELECT value FROM jsonb_array_elements(p_parents)
  LOOP
    INSERT INTO profiles (
      tenant_id,
      full_name,
      first_name,
      last_name,
      role,
      qr_hash,
      status,
      contact_phone,
      contact_email
    ) VALUES (
      p_tenant_id,
      concat_ws(' ', v_parent->>'firstName', v_parent->>'lastName'),
      v_parent->>'firstName',
      v_parent->>'lastName',
      'parent',
      '',
      'ACTIVE',
      NULLIF(v_parent->>'phone', ''),
      NULLIF(v_parent->>'email', '')
    )
    RETURNING id INTO v_parent_id;

    INSERT INTO parent_student_links (
      tenant_id,
      parent_profile_id,
      student_profile_id,
      relation,
      is_emergency_contact
    ) VALUES (
      p_tenant_id,
      v_parent_id,
      v_student_id,
      (v_parent->>'relation')::TEXT,
      true
    );
  END LOOP;

  IF p_class_id IS NOT NULL THEN
    INSERT INTO class_students (
      tenant_id,
      class_id,
      student_profile_id,
      academic_year
    ) VALUES (
      p_tenant_id,
      p_class_id,
      v_student_id,
      p_academic_year
    );
  END IF;

  RETURN jsonb_build_object('success', true, 'student_id', v_student_id);
END;
$$;


--
-- Name: requesting_tenant_id(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.requesting_tenant_id() RETURNS uuid
    LANGUAGE sql STABLE
    AS $$
  SELECT COALESCE(
    (auth.jwt() -> 'app_metadata' ->> 'tenant_id')::uuid,
    (auth.jwt() ->> 'tenant_id')::uuid
  );
$$;


--
-- Name: requesting_user_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.requesting_user_role() RETURNS text
    LANGUAGE sql STABLE
    AS $$
  SELECT COALESCE(
    auth.jwt() -> 'app_metadata' ->> 'role',
    auth.jwt() ->> 'role'
  );
$$;


--
-- Name: retry_payment_captured_event(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.retry_payment_captured_event(p_billing_event_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_event               billing_events%ROWTYPE;
  v_razorpay_order_id   TEXT;
  v_razorpay_payment_id TEXT;
  v_razorpay_method     TEXT;
  v_payment             RECORD;
  v_today               DATE;
  v_renewal             DATE;
  v_invoice_result      JSONB;
BEGIN
  SELECT * INTO v_event
  FROM billing_events
  WHERE id = p_billing_event_id
  FOR UPDATE NOWAIT;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Event not found');
  END IF;

  -- Mark retrying before doing any work.
  UPDATE billing_events
  SET
    processing_status = 'retrying',
    retry_count       = retry_count + 1
  WHERE id = p_billing_event_id;

  -- Extract identifiers from original webhook payload.
  v_razorpay_order_id   := v_event.payload -> 'payload' -> 'payment' -> 'entity' ->> 'order_id';
  v_razorpay_payment_id := v_event.payload -> 'payload' -> 'payment' -> 'entity' ->> 'id';
  v_razorpay_method     := v_event.payload -> 'payload' -> 'payment' -> 'entity' ->> 'method';

  IF v_razorpay_order_id IS NULL THEN
    UPDATE billing_events
    SET
      processing_status = 'failed',
      error_message     = 'Retry: cannot extract order_id from payload'
    WHERE id = p_billing_event_id;
    RETURN jsonb_build_object('error', 'Cannot extract order_id from payload');
  END IF;

  SELECT id, subscription_id, school_id, status, amount
  INTO v_payment
  FROM payments
  WHERE razorpay_order_id = v_razorpay_order_id;

  IF NOT FOUND THEN
    UPDATE billing_events
    SET
      processing_status = 'failed',
      error_message     = 'Retry: no payment record found for order'
    WHERE id = p_billing_event_id;
    RETURN jsonb_build_object('error', 'Payment record not found');
  END IF;

  -- Idempotent path: already activated.
  IF v_payment.status = 'success' THEN
    v_invoice_result := generate_invoice_for_payment(v_payment.id, p_billing_event_id);

    IF v_invoice_result ? 'error' THEN
      UPDATE billing_events
      SET
        processing_status = 'failed',
        error_message     = COALESCE(v_invoice_result->>'error', 'Retry: invoice generation failed')
      WHERE id = p_billing_event_id;

      RETURN jsonb_build_object(
        'error', COALESCE(v_invoice_result->>'error', 'Invoice generation failed on already_activated path')
      );
    END IF;

    UPDATE billing_events
    SET
      processing_status = 'processed',
      processed_at      = now(),
      school_id         = v_payment.school_id,
      error_message     = NULL,
      next_retry_at     = NULL
    WHERE id = p_billing_event_id;

    RETURN jsonb_build_object('status', 'already_activated', 'invoice', v_invoice_result);
  END IF;

  v_today   := CURRENT_DATE;
  v_renewal := v_today + INTERVAL '1 year';

  UPDATE payments
  SET
    razorpay_payment_id = v_razorpay_payment_id,
    status              = 'success',
    payment_method      = v_razorpay_method
  WHERE id = v_payment.id;

  UPDATE subscriptions
  SET
    status       = 'active',
    start_date   = v_today,
    renewal_date = v_renewal,
    updated_at   = now()
  WHERE id = v_payment.subscription_id;

  UPDATE schools
  SET
    subscription_status = 'active',
    updated_at          = now()
  WHERE id = v_payment.school_id;

  v_invoice_result := generate_invoice_for_payment(v_payment.id, p_billing_event_id);

  IF v_invoice_result ? 'error' THEN
    UPDATE billing_events
    SET
      processing_status = 'failed',
      error_message     = COALESCE(v_invoice_result->>'error', 'Retry: invoice generation failed')
    WHERE id = p_billing_event_id;

    RETURN jsonb_build_object(
      'error', COALESCE(v_invoice_result->>'error', 'Invoice generation failed on activation path')
    );
  END IF;

  UPDATE billing_events
  SET
    processing_status = 'processed',
    processed_at      = now(),
    school_id         = v_payment.school_id,
    error_message     = NULL,
    next_retry_at     = NULL
  WHERE id = p_billing_event_id;

  RETURN jsonb_build_object(
    'status',          'activated',
    'payment_id',      v_payment.id,
    'subscription_id', v_payment.subscription_id,
    'invoice',         v_invoice_result
  );

EXCEPTION WHEN OTHERS THEN
  UPDATE billing_events
  SET
    processing_status = 'failed',
    error_message     = SQLERRM
  WHERE id = p_billing_event_id;

  RETURN jsonb_build_object('error', SQLERRM);
END;
$$;


--
-- Name: revalidate_reconciliation_alerts(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revalidate_reconciliation_alerts(p_run_id uuid) RETURNS TABLE(still_unresolved integer, production_only integer, test_only integer, auto_resolved integer, severity_map jsonb)
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION revalidate_reconciliation_alerts(p_run_id uuid); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.revalidate_reconciliation_alerts(p_run_id uuid) IS 'Re-checks reconciliation issues against current state before dispatch. Auto-resolves healed alerts. Returns severity map for dispatch decision.';


--
-- Name: run_billing_reconciliation(interval); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.run_billing_reconciliation(p_pending_stale_after interval DEFAULT '2 days'::interval) RETURNS TABLE(run_id uuid, issue_count integer)
    LANGUAGE plpgsql SECURITY DEFINER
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


--
-- Name: FUNCTION run_billing_reconciliation(p_pending_stale_after interval); Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON FUNCTION public.run_billing_reconciliation(p_pending_stale_after interval) IS 'Checks billing invariants and records issues in billing_reconciliation_issues';


--
-- Name: save_attendance_session_marks(uuid, uuid, date, text, uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.save_attendance_session_marks(p_tenant_id uuid, p_class_id uuid, p_session_date date, p_session_type text, p_marked_by uuid, p_marks jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_session_id UUID;
  v_existing_status TEXT;
  v_roster_count INTEGER;
  v_mark_count INTEGER;
  v_missing_count INTEGER;
  v_invalid_count INTEGER;
BEGIN
  IF jsonb_typeof(p_marks) <> 'array' OR jsonb_array_length(p_marks) = 0 THEN
    RETURN jsonb_build_object('error', 'At least one student mark is required');
  END IF;

  SELECT COUNT(*)
  INTO v_roster_count
  FROM class_students
  WHERE tenant_id = p_tenant_id
    AND class_id = p_class_id;

  IF v_roster_count = 0 THEN
    RETURN jsonb_build_object('error', 'Attendance cannot be marked because this class has no enrolled students');
  END IF;

  WITH submitted AS (
    SELECT DISTINCT (value->>'studentId')::UUID AS student_id
    FROM jsonb_array_elements(p_marks)
  )
  SELECT COUNT(*) INTO v_mark_count FROM submitted;

  IF v_mark_count <> jsonb_array_length(p_marks) THEN
    RETURN jsonb_build_object('error', 'Attendance contains duplicate student entries');
  END IF;

  WITH submitted AS (
    SELECT DISTINCT (value->>'studentId')::UUID AS student_id
    FROM jsonb_array_elements(p_marks)
  )
  SELECT COUNT(*)
  INTO v_invalid_count
  FROM (
    SELECT student_id FROM submitted
    EXCEPT
    SELECT student_profile_id FROM class_students WHERE tenant_id = p_tenant_id AND class_id = p_class_id
  ) invalid_students;

  IF v_invalid_count > 0 THEN
    RETURN jsonb_build_object('error', 'Attendance contains students who are not enrolled in the selected class');
  END IF;

  WITH submitted AS (
    SELECT DISTINCT (value->>'studentId')::UUID AS student_id
    FROM jsonb_array_elements(p_marks)
  )
  SELECT COUNT(*)
  INTO v_missing_count
  FROM (
    SELECT student_profile_id FROM class_students WHERE tenant_id = p_tenant_id AND class_id = p_class_id
    EXCEPT
    SELECT student_id FROM submitted
  ) missing_students;

  IF v_missing_count > 0 THEN
    RETURN jsonb_build_object('error', 'Attendance must include every enrolled student in the selected class');
  END IF;

  SELECT id, status
  INTO v_session_id, v_existing_status
  FROM attendance_sessions
  WHERE tenant_id = p_tenant_id
    AND class_id = p_class_id
    AND session_date = p_session_date
    AND session_type = p_session_type
  FOR UPDATE;

  IF v_session_id IS NULL THEN
    INSERT INTO attendance_sessions (
      tenant_id,
      class_id,
      session_date,
      session_type,
      marked_by,
      marked_at,
      status
    ) VALUES (
      p_tenant_id,
      p_class_id,
      p_session_date,
      p_session_type,
      p_marked_by,
      now(),
      'open'
    )
    RETURNING id INTO v_session_id;
  ELSIF v_existing_status = 'finalized' THEN
    RETURN jsonb_build_object('error', 'This session has been finalized and cannot be edited');
  END IF;

  WITH submitted AS (
    SELECT
      (value->>'studentId')::UUID AS student_id,
      (value->>'statusId')::INTEGER AS status_id,
      NULLIF(value->>'remarks', '') AS remarks
    FROM jsonb_array_elements(p_marks)
  ),
  changed AS (
    SELECT
      ar.id AS record_id,
      ar.status_id AS previous_status,
      s.status_id AS new_status,
      s.remarks
    FROM attendance_records ar
    JOIN submitted s ON s.student_id = ar.student_id
    WHERE ar.tenant_id = p_tenant_id
      AND ar.session_id = v_session_id
      AND ar.status_id <> s.status_id
  )
  INSERT INTO attendance_logs (
    tenant_id,
    record_id,
    previous_status,
    new_status,
    changed_by,
    changed_at,
    reason
  )
  SELECT
    p_tenant_id,
    record_id,
    previous_status,
    new_status,
    p_marked_by,
    now(),
    COALESCE(remarks, 'Status updated during marking')
  FROM changed;

  INSERT INTO attendance_records (
    tenant_id,
    session_id,
    student_id,
    status_id,
    remarks,
    marked_by,
    marked_at
  )
  SELECT
    p_tenant_id,
    v_session_id,
    (value->>'studentId')::UUID,
    (value->>'statusId')::INTEGER,
    NULLIF(value->>'remarks', ''),
    p_marked_by,
    now()
  FROM jsonb_array_elements(p_marks)
  ON CONFLICT (tenant_id, session_id, student_id)
  DO UPDATE SET
    status_id = EXCLUDED.status_id,
    remarks = EXCLUDED.remarks,
    marked_by = EXCLUDED.marked_by,
    marked_at = EXCLUDED.marked_at;

  RETURN jsonb_build_object(
    'success', true,
    'session_id', v_session_id,
    'mark_count', jsonb_array_length(p_marks)
  );
END;
$$;


--
-- Name: send_communication_atomic(uuid, text, text, uuid, text, text, text, uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_communication_atomic(p_tenant_id uuid, p_title text, p_body text, p_sent_by uuid, p_target_type text, p_target_value text, p_channel text, p_recipient_ids uuid[]) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
  v_communication_id UUID;
BEGIN
  INSERT INTO communications (
    tenant_id,
    title,
    body,
    sent_by,
    target_type,
    target_value,
    channel,
    status,
    sent_at
  ) VALUES (
    p_tenant_id,
    p_title,
    p_body,
    p_sent_by,
    p_target_type,
    NULLIF(p_target_value, ''),
    p_channel,
    'sent',
    now()
  )
  RETURNING id INTO v_communication_id;

  IF COALESCE(array_length(p_recipient_ids, 1), 0) > 0 THEN
    INSERT INTO communication_recipients (
      tenant_id,
      communication_id,
      recipient_id,
      delivered
    )
    SELECT
      p_tenant_id,
      v_communication_id,
      recipient_id,
      p_channel = 'in_app'
    FROM unnest(p_recipient_ids) AS recipient_id;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'communication_id', v_communication_id
  );
END;
$$;


--
-- Name: set_profile_qr_hash(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_profile_qr_hash() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  prefix TEXT;
  attempts INT := 0;
  new_hash TEXT;
BEGIN
  IF NEW.qr_hash IS NOT NULL AND NEW.qr_hash != '' THEN
    RETURN NEW;
  END IF;

  prefix := CASE NEW.role
    WHEN 'student' THEN 'STD'
    WHEN 'teacher' THEN 'TCH'
    WHEN 'school_admin' THEN 'ADM'
    WHEN 'staff' THEN 'OPR'
    WHEN 'parent' THEN 'PAR'
    ELSE 'UNK'
  END;

  LOOP
    new_hash := generate_qr_hash(prefix);
    -- Check uniqueness within tenant
    IF NOT EXISTS (
      SELECT 1 FROM profiles WHERE tenant_id = NEW.tenant_id AND qr_hash = new_hash
    ) THEN
      NEW.qr_hash := new_hash;
      RETURN NEW;
    END IF;
    attempts := attempts + 1;
    IF attempts > 100 THEN
      RAISE EXCEPTION 'Could not generate unique qr_hash after 100 attempts';
    END IF;
  END LOOP;
END;
$$;


--
-- Name: update_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: alert_delivery_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.alert_delivery_state (
    alert_type text NOT NULL,
    last_priority text NOT NULL,
    last_sent_at timestamp with time zone NOT NULL,
    delivery_count integer DEFAULT 1 NOT NULL,
    last_payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT alert_delivery_state_last_priority_check CHECK ((last_priority = ANY (ARRAY['P1'::text, 'P2'::text, 'P3'::text])))
);


--
-- Name: TABLE alert_delivery_state; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.alert_delivery_state IS 'Tracks last delivery timestamp per alert type for dedupe, cooldown, and escalation pacing';


--
-- Name: attendance_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    record_id uuid NOT NULL,
    previous_status integer NOT NULL,
    new_status integer NOT NULL,
    changed_by uuid NOT NULL,
    changed_at timestamp with time zone DEFAULT now() NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: attendance_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_records (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    session_id uuid NOT NULL,
    student_id uuid NOT NULL,
    status_id integer NOT NULL,
    marked_by uuid NOT NULL,
    marked_at timestamp with time zone DEFAULT now() NOT NULL,
    remarks text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: attendance_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    class_id uuid NOT NULL,
    session_date date NOT NULL,
    session_type text DEFAULT 'regular'::text NOT NULL,
    marked_by uuid,
    marked_at timestamp with time zone,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT attendance_sessions_session_type_check CHECK ((session_type = ANY (ARRAY['regular'::text, 'exam'::text, 'event'::text]))),
    CONSTRAINT attendance_sessions_status_check CHECK ((status = ANY (ARRAY['open'::text, 'finalized'::text])))
);


--
-- Name: attendance_status_types; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.attendance_status_types (
    id integer NOT NULL,
    code text NOT NULL,
    label text NOT NULL,
    category text NOT NULL,
    CONSTRAINT attendance_status_types_category_check CHECK ((category = ANY (ARRAY['presence'::text, 'absence'::text, 'partial'::text])))
);


--
-- Name: attendance_status_types_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.attendance_status_types_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: attendance_status_types_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.attendance_status_types_id_seq OWNED BY public.attendance_status_types.id;


--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid NOT NULL,
    profile_id uuid,
    action text NOT NULL,
    entity_type text,
    entity_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb,
    ip_address inet,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE audit_log; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.audit_log IS 'Append-only audit trail. No updated_at by design; rows are immutable after insert. Update and delete policies explicitly blocked.';


--
-- Name: billing_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    school_id uuid,
    event_source text NOT NULL,
    event_type text NOT NULL,
    razorpay_event_id text,
    razorpay_payment_id text,
    razorpay_order_id text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    processing_status text DEFAULT 'received'::text NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    processed_at timestamp with time zone,
    retry_count integer DEFAULT 0 NOT NULL,
    max_retries integer DEFAULT 3 NOT NULL,
    next_retry_at timestamp with time zone,
    CONSTRAINT billing_events_event_source_check CHECK ((event_source = ANY (ARRAY['razorpay_webhook'::text, 'manual'::text, 'system_cron'::text, 'api'::text]))),
    CONSTRAINT billing_events_processing_status_check CHECK ((processing_status = ANY (ARRAY['received'::text, 'processed'::text, 'failed'::text, 'skipped'::text, 'retrying'::text, 'dead_letter'::text])))
);


--
-- Name: TABLE billing_events; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.billing_events IS 'Append-only billing event log. No updated_at by design; rows are immutable after insert. Update and delete policies explicitly blocked.';


--
-- Name: COLUMN billing_events.school_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.billing_events.school_id IS 'Billing-domain tenant reference. Functionally equivalent to tenant_id in school-domain tables. References schools.id.';


--
-- Name: billing_governance_run_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_governance_run_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_timestamp timestamp with time zone DEFAULT now() NOT NULL,
    mode text NOT NULL,
    ok boolean NOT NULL,
    errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    step_states_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE billing_governance_run_logs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.billing_governance_run_logs IS 'Observability log for billing-governance scheduler runs, including run status, errors, and step-state summaries';


--
-- Name: COLUMN billing_governance_run_logs.step_states_summary; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.billing_governance_run_logs.step_states_summary IS 'JSON summary of per-step statuses, counts, and non-ok steps for a scheduler run';


--
-- Name: billing_invoice_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.billing_invoice_seq
    START WITH 1001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: billing_reconciliation_issues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_reconciliation_issues (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    run_id uuid NOT NULL,
    school_id uuid,
    payment_id uuid,
    subscription_id uuid,
    issue_code text NOT NULL,
    severity text DEFAULT 'warning'::text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    resolved boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_reconciliation_issues_severity_check CHECK ((severity = ANY (ARRAY['warning'::text, 'high'::text, 'critical'::text])))
);


--
-- Name: TABLE billing_reconciliation_issues; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.billing_reconciliation_issues IS 'Append-only reconciliation issue log. Managed exclusively by run_billing_reconciliation() via service-role bypass. No updated_at by design; rows are immutable after insert.';


--
-- Name: COLUMN billing_reconciliation_issues.school_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.billing_reconciliation_issues.school_id IS 'Billing-domain tenant reference. Functionally equivalent to tenant_id in school-domain tables. References schools.id.';


--
-- Name: billing_reconciliation_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.billing_reconciliation_runs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    status text DEFAULT 'running'::text NOT NULL,
    summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT billing_reconciliation_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'completed'::text, 'failed'::text])))
);


--
-- Name: TABLE billing_reconciliation_runs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.billing_reconciliation_runs IS 'Operator-scoped reconciliation run registry. No INSERT policy intentional: all writes are via run_billing_reconciliation() SECURITY DEFINER function which bypasses RLS. Direct insertion by authenticated users is blocked.';


--
-- Name: class_students; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_students (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    class_id uuid NOT NULL,
    student_profile_id uuid NOT NULL,
    academic_year text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


--
-- Name: COLUMN class_students.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.class_students.created_at IS 'Timestamp of class enrollment.';


--
-- Name: COLUMN class_students.deleted_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.class_students.deleted_at IS 'Soft-delete timestamp for class assignment rows. Null means currently active assignment.';


--
-- Name: class_teachers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.class_teachers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    class_id uuid NOT NULL,
    teacher_profile_id uuid NOT NULL,
    is_class_teacher boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: COLUMN class_teachers.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.class_teachers.created_at IS 'Timestamp of class teaching assignment.';


--
-- Name: classes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.classes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    name text NOT NULL,
    section text NOT NULL,
    academic_year text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


--
-- Name: communication_recipients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.communication_recipients (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    communication_id uuid NOT NULL,
    recipient_id uuid NOT NULL,
    delivered boolean DEFAULT false NOT NULL,
    read_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: COLUMN communication_recipients.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.communication_recipients.created_at IS 'Timestamp of recipient assignment to communication.';


--
-- Name: communications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.communications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    title text NOT NULL,
    body text NOT NULL,
    sent_by uuid NOT NULL,
    target_type text NOT NULL,
    target_value text,
    channel text DEFAULT 'in_app'::text NOT NULL,
    status text DEFAULT 'draft'::text NOT NULL,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT communications_channel_check CHECK ((channel = ANY (ARRAY['in_app'::text, 'sms'::text, 'email'::text]))),
    CONSTRAINT communications_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'sent'::text, 'failed'::text]))),
    CONSTRAINT communications_target_type_check CHECK ((target_type = ANY (ARRAY['all'::text, 'class'::text, 'role'::text, 'individual'::text])))
);


--
-- Name: error_monitoring_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.error_monitoring_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    error_timestamp timestamp with time zone DEFAULT now() NOT NULL,
    source_platform text NOT NULL,
    category text NOT NULL,
    source_service text NOT NULL,
    fingerprint text NOT NULL,
    message text NOT NULL,
    status_code integer,
    tenant_id uuid,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT error_monitoring_logs_category_check CHECK ((category = ANY (ARRAY['api_500'::text, 'edge_function_failure'::text, 'auth_failure'::text, 'payment_error'::text, 'rate_limit'::text]))),
    CONSTRAINT error_monitoring_logs_source_platform_check CHECK ((source_platform = ANY (ARRAY['vercel'::text, 'supabase'::text])))
);


--
-- Name: TABLE error_monitoring_logs; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.error_monitoring_logs IS 'Platform error log. No INSERT policy intentional: all writes originate from server-side instrumentation using the service role (RLS bypass). Read access is scoped to platform_admin and the logged tenant.';


--
-- Name: COLUMN error_monitoring_logs.tenant_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.error_monitoring_logs.tenant_id IS 'Nullable by design: system-level errors (e.g., infrastructure faults) may have no tenant context. Always populate when a tenant ID is available in the calling context. Must not be treated as globally unique tenant scope.';


--
-- Name: feature_flags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.feature_flags (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    flag_key text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: TABLE feature_flags; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.feature_flags IS 'Per-tenant feature flags for gradual rollout';


--
-- Name: fee_ledgers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fee_ledgers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    student_id uuid NOT NULL,
    fee_type text NOT NULL,
    amount numeric(12,2) NOT NULL,
    due_date date NOT NULL,
    academic_year text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_amount numeric(12,2) DEFAULT 0 NOT NULL,
    CONSTRAINT fee_ledgers_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'partial'::text, 'paid'::text, 'overdue'::text])))
);


--
-- Name: fee_receipt_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.fee_receipt_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: fee_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fee_transactions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    ledger_id uuid NOT NULL,
    amount numeric(12,2) NOT NULL,
    payment_method text NOT NULL,
    transaction_ref text,
    received_by uuid NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    receipt_number text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    transaction_type text DEFAULT 'payment'::text NOT NULL,
    CONSTRAINT fee_transactions_payment_method_check CHECK ((payment_method = ANY (ARRAY['cash'::text, 'upi'::text, 'bank_transfer'::text, 'card'::text, 'cheque'::text]))),
    CONSTRAINT fee_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['payment'::text, 'refund'::text])))
);


--
-- Name: TABLE fee_transactions; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.fee_transactions IS 'Append-only fee transaction ledger. No updated_at by design; rows are immutable after insert. Update and delete policies explicitly blocked.';


--
-- Name: COLUMN fee_transactions.transaction_type; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.fee_transactions.transaction_type IS 'payment or refund — never delete transactions';


--
-- Name: idempotency_keys; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.idempotency_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    key text NOT NULL,
    action text NOT NULL,
    result jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    payload_hash text
);


--
-- Name: invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invoices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    invoice_number text NOT NULL,
    school_id uuid NOT NULL,
    subscription_id uuid NOT NULL,
    payment_id uuid NOT NULL,
    billing_event_id uuid,
    invoice_date date DEFAULT CURRENT_DATE NOT NULL,
    taxable_amount numeric(12,2) NOT NULL,
    gst_rate numeric(5,2) DEFAULT 18.00 NOT NULL,
    gst_amount numeric(12,2) NOT NULL,
    total_amount numeric(12,2) NOT NULL,
    status text DEFAULT 'issued'::text NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT invoices_status_check CHECK ((status = ANY (ARRAY['issued'::text, 'void'::text])))
);


--
-- Name: TABLE invoices; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.invoices IS 'Append-only billing invoices. No updated_at by design; rows are immutable after server-side insert. Update and delete policies explicitly blocked.';


--
-- Name: COLUMN invoices.school_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invoices.school_id IS 'Billing-domain tenant reference. Functionally equivalent to tenant_id in school-domain tables. References schools.id.';


--
-- Name: COLUMN invoices.taxable_amount; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invoices.taxable_amount IS 'Pre-GST amount (the subscription base price charged)';


--
-- Name: COLUMN invoices.gst_rate; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invoices.gst_rate IS 'Applicable GST rate percentage (18% for SaaS in India)';


--
-- Name: COLUMN invoices.gst_amount; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invoices.gst_amount IS 'GST amount at applicable rate on the taxable_amount';


--
-- Name: COLUMN invoices.total_amount; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.invoices.total_amount IS 'Total amount inclusive of GST';


--
-- Name: parent_student_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.parent_student_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    parent_profile_id uuid NOT NULL,
    student_profile_id uuid NOT NULL,
    relation text NOT NULL,
    is_emergency_contact boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT parent_student_links_relation_check CHECK ((relation = ANY (ARRAY['FATHER'::text, 'MOTHER'::text, 'GUARDIAN'::text])))
);


--
-- Name: COLUMN parent_student_links.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.parent_student_links.created_at IS 'Timestamp of parent–student relationship establishment.';


--
-- Name: COLUMN parent_student_links.deleted_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.parent_student_links.deleted_at IS 'Soft-delete timestamp for parent-student relation rows. Null means currently active relation.';


--
-- Name: payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    subscription_id uuid NOT NULL,
    school_id uuid NOT NULL,
    razorpay_payment_id text,
    razorpay_order_id text,
    amount numeric(12,2) NOT NULL,
    currency text DEFAULT 'INR'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    payment_method text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT payments_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'success'::text, 'failed'::text, 'refunded'::text])))
);


--
-- Name: COLUMN payments.school_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.payments.school_id IS 'Billing-domain tenant reference. Functionally equivalent to tenant_id in school-domain tables. References schools.id.';


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    user_id uuid,
    full_name text NOT NULL,
    first_name text NOT NULL,
    last_name text NOT NULL,
    role text NOT NULL,
    qr_hash text NOT NULL,
    status text DEFAULT 'ACTIVE'::text NOT NULL,
    contact_phone text,
    contact_email text,
    photo_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['school_admin'::text, 'teacher'::text, 'staff'::text, 'parent'::text, 'student'::text, 'platform_admin'::text, 'internal_operator'::text]))),
    CONSTRAINT profiles_status_check CHECK ((status = ANY (ARRAY['ACTIVE'::text, 'INACTIVE'::text])))
);


--
-- Name: request_rate_limits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_rate_limits (
    rate_limit_key text NOT NULL,
    scope text NOT NULL,
    identifier text NOT NULL,
    window_started_at timestamp with time zone DEFAULT now() NOT NULL,
    request_count integer DEFAULT 0 NOT NULL,
    last_request_at timestamp with time zone DEFAULT now() NOT NULL,
    last_metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT request_rate_limits_request_count_check CHECK ((request_count >= 0))
);


--
-- Name: TABLE request_rate_limits; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.request_rate_limits IS 'Rate-limit counter registry. No INSERT/UPDATE policy intentional: all writes are via check_rate_limit() SECURITY DEFINER function (service-role bypass). No tenant_id as limits are scope-key based (cross-tenant global).';


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    version character varying(14) NOT NULL
);


--
-- Name: schools; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schools (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    address text,
    contact_email text,
    contact_phone text,
    logo_path text,
    subscription_status text DEFAULT 'trial'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone,
    student_count integer,
    current_plan text DEFAULT 'starter'::text,
    school_type text,
    board_affiliation text,
    is_test boolean DEFAULT false NOT NULL,
    CONSTRAINT schools_current_plan_check CHECK ((current_plan = ANY (ARRAY['starter'::text, 'professional'::text, 'enterprise'::text]))),
    CONSTRAINT schools_subscription_status_check CHECK ((subscription_status = ANY (ARRAY['trial'::text, 'active'::text, 'suspended'::text, 'cancelled'::text])))
);


--
-- Name: COLUMN schools.is_test; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.schools.is_test IS 'When true the school is a test/sandbox tenant. Alerts from test tenants are suppressed.';


--
-- Name: sibling_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sibling_links (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    student_a uuid NOT NULL,
    student_b uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT sibling_links_no_self CHECK ((student_a <> student_b)),
    CONSTRAINT sibling_links_ordered CHECK ((student_a < student_b))
);


--
-- Name: staff_extensions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.staff_extensions (
    profile_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    designation text,
    department text,
    joined_date date,
    staff_role text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT staff_extensions_staff_role_check CHECK ((staff_role = ANY (ARRAY['TEACHER'::text, 'SCHOOL_ADMIN'::text, 'STAFF_OPERATOR'::text])))
);


--
-- Name: COLUMN staff_extensions.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.staff_extensions.created_at IS 'Timestamp of extension record creation.';


--
-- Name: COLUMN staff_extensions.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.staff_extensions.updated_at IS 'Auto-updated by trg_staff_extensions_updated_at on any row change.';


--
-- Name: student_class_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.student_class_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    student_id uuid NOT NULL,
    from_class_id uuid NOT NULL,
    to_class_id uuid NOT NULL,
    movement_type text NOT NULL,
    from_academic_year text NOT NULL,
    to_academic_year text NOT NULL,
    reason text NOT NULL,
    moved_by uuid NOT NULL,
    effective_date date NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT student_class_movements_from_to_diff CHECK ((from_class_id <> to_class_id)),
    CONSTRAINT student_class_movements_movement_type_check CHECK ((movement_type = ANY (ARRAY['SECTION_CHANGE'::text, 'CLASS_CHANGE'::text, 'ACADEMIC_PROMOTION'::text]))),
    CONSTRAINT student_class_movements_reason_check CHECK ((length(btrim(reason)) > 0))
);


--
-- Name: student_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.student_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    tenant_id uuid NOT NULL,
    student_id uuid NOT NULL,
    document_type text NOT NULL,
    file_url text NOT NULL,
    file_name text NOT NULL,
    file_size integer,
    uploaded_by uuid NOT NULL,
    uploaded_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT student_documents_type_check CHECK ((document_type = ANY (ARRAY['marksheet'::text, 'transfer_certificate'::text, 'birth_certificate'::text, 'id_proof'::text, 'medical_certificate'::text, 'other'::text])))
);


--
-- Name: student_extensions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.student_extensions (
    profile_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    admission_number text NOT NULL,
    roll_number text,
    gender text NOT NULL,
    dob date,
    enrollment_date date,
    academic_year text NOT NULL,
    previous_school text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    aadhaar_number text,
    religion text,
    social_category text,
    emergency_contact text,
    transport_mode text,
    transport_route text,
    transport_pickup_point text,
    enrollment_status text DEFAULT 'ACTIVE'::text NOT NULL,
    enrollment_status_reason text,
    enrollment_status_date date,
    CONSTRAINT chk_enrollment_status CHECK ((enrollment_status = ANY (ARRAY['ACTIVE'::text, 'LEFT'::text, 'SUSPENDED'::text]))),
    CONSTRAINT student_extensions_aadhaar_number_check CHECK (((aadhaar_number IS NULL) OR (aadhaar_number ~ '^[0-9]{12}$'::text))),
    CONSTRAINT student_extensions_gender_check CHECK ((gender = ANY (ARRAY['MALE'::text, 'FEMALE'::text, 'OTHER'::text]))),
    CONSTRAINT student_extensions_social_category_check CHECK (((social_category IS NULL) OR (social_category = ANY (ARRAY['SC'::text, 'ST'::text, 'OBC'::text])))),
    CONSTRAINT student_extensions_transport_mode_check CHECK (((transport_mode IS NULL) OR (transport_mode = ANY (ARRAY['SCHOOL_BUS'::text, 'PRIVATE'::text, 'WALK'::text, 'AUTO'::text, 'OTHER'::text]))))
);


--
-- Name: COLUMN student_extensions.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.student_extensions.created_at IS 'Timestamp of extension record creation.';


--
-- Name: COLUMN student_extensions.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.student_extensions.updated_at IS 'Auto-updated by trg_student_extensions_updated_at on any row change.';


--
-- Name: student_health_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.student_health_records (
    student_profile_id uuid NOT NULL,
    tenant_id uuid NOT NULL,
    blood_group text,
    allergies text[] DEFAULT '{}'::text[],
    chronic_conditions text,
    medications text,
    special_instructions text,
    alert_flag boolean DEFAULT false NOT NULL,
    support_requirements text,
    learning_accommodations text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: COLUMN student_health_records.created_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.student_health_records.created_at IS 'Timestamp of health record creation.';


--
-- Name: COLUMN student_health_records.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.student_health_records.updated_at IS 'Auto-updated by trg_student_health_records_updated_at on any row change.';


--
-- Name: subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    school_id uuid NOT NULL,
    plan text NOT NULL,
    student_count integer NOT NULL,
    price_per_student numeric(10,2) DEFAULT 180.00 NOT NULL,
    annual_amount numeric(12,2) NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    start_date date,
    renewal_date date,
    razorpay_subscription_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT subscriptions_plan_check CHECK ((plan = ANY (ARRAY['starter'::text, 'professional'::text, 'enterprise'::text]))),
    CONSTRAINT subscriptions_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'expired'::text, 'cancelled'::text, 'failed'::text])))
);


--
-- Name: COLUMN subscriptions.school_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.subscriptions.school_id IS 'Billing-domain tenant reference. Functionally equivalent to tenant_id in school-domain tables. References schools.id. Uses school_id by convention to maintain billing-domain isolation.';


--
-- Name: COLUMN subscriptions.updated_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.subscriptions.updated_at IS 'Auto-updated by trg_subscriptions_updated_at. App code must NOT manually set this field.';


--
-- Name: system_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_alerts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    school_id uuid,
    alert_type text NOT NULL,
    severity text NOT NULL,
    source text NOT NULL,
    entity_type text NOT NULL,
    entity_id text,
    message text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    acknowledged_at timestamp with time zone,
    resolved_at timestamp with time zone,
    last_notified_at timestamp with time zone,
    notification_count integer DEFAULT 0 NOT NULL,
    alert_lifecycle text DEFAULT 'pending_validation'::text NOT NULL,
    CONSTRAINT system_alerts_alert_lifecycle_check CHECK ((alert_lifecycle = ANY (ARRAY['pending_validation'::text, 'validated'::text, 'suppressed'::text, 'dispatched'::text, 'auto_resolved'::text]))),
    CONSTRAINT system_alerts_severity_check CHECK ((severity = ANY (ARRAY['critical'::text, 'high'::text, 'medium'::text, 'low'::text]))),
    CONSTRAINT system_alerts_source_check CHECK ((source = ANY (ARRAY['reconciliation'::text, 'webhook'::text, 'governance'::text, 'integrity'::text]))),
    CONSTRAINT system_alerts_status_check CHECK ((status = ANY (ARRAY['open'::text, 'acknowledged'::text, 'resolved'::text])))
);


--
-- Name: TABLE system_alerts; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON TABLE public.system_alerts IS 'Institutional alerting layer for actionable system integrity failures. Does not use a generic updated_at column; status transitions are tracked via acknowledged_at and resolved_at lifecycle columns instead. Writes are exclusively via SECURITY DEFINER functions (service-role bypass).';


--
-- Name: COLUMN system_alerts.school_id; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.system_alerts.school_id IS 'Nullable: system-level alerts (e.g., platform-wide failures) may have no school context. Billing-domain tenant reference when populated. Uses school_id by convention consistent with billing-domain tables.';


--
-- Name: COLUMN system_alerts.last_notified_at; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.system_alerts.last_notified_at IS 'Last successful notification dispatch timestamp';


--
-- Name: COLUMN system_alerts.notification_count; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.system_alerts.notification_count IS 'Number of successful notifications sent for this alert';


--
-- Name: COLUMN system_alerts.alert_lifecycle; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.system_alerts.alert_lifecycle IS 'Tracks dispatch pipeline state: pending_validation → validated → dispatched | suppressed | auto_resolved';


--
-- Name: attendance_status_types id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_status_types ALTER COLUMN id SET DEFAULT nextval('public.attendance_status_types_id_seq'::regclass);


--
-- Name: alert_delivery_state alert_delivery_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.alert_delivery_state
    ADD CONSTRAINT alert_delivery_state_pkey PRIMARY KEY (alert_type);


--
-- Name: attendance_sessions att_sessions_tenant_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_sessions
    ADD CONSTRAINT att_sessions_tenant_id_unique UNIQUE (tenant_id, id);


--
-- Name: attendance_logs attendance_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_logs
    ADD CONSTRAINT attendance_logs_pkey PRIMARY KEY (id);


--
-- Name: attendance_records attendance_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_pkey PRIMARY KEY (id);


--
-- Name: attendance_records attendance_records_tenant_id_session_id_student_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_tenant_id_session_id_student_id_key UNIQUE (tenant_id, session_id, student_id);


--
-- Name: attendance_sessions attendance_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_sessions
    ADD CONSTRAINT attendance_sessions_pkey PRIMARY KEY (id);


--
-- Name: attendance_sessions attendance_sessions_tenant_id_class_id_session_date_session_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_sessions
    ADD CONSTRAINT attendance_sessions_tenant_id_class_id_session_date_session_key UNIQUE (tenant_id, class_id, session_date, session_type);


--
-- Name: attendance_status_types attendance_status_types_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_status_types
    ADD CONSTRAINT attendance_status_types_code_key UNIQUE (code);


--
-- Name: attendance_status_types attendance_status_types_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_status_types
    ADD CONSTRAINT attendance_status_types_pkey PRIMARY KEY (id);


--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);


--
-- Name: billing_events billing_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_events
    ADD CONSTRAINT billing_events_pkey PRIMARY KEY (id);


--
-- Name: billing_governance_run_logs billing_governance_run_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_governance_run_logs
    ADD CONSTRAINT billing_governance_run_logs_pkey PRIMARY KEY (id);


--
-- Name: billing_reconciliation_issues billing_reconciliation_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_reconciliation_issues
    ADD CONSTRAINT billing_reconciliation_issues_pkey PRIMARY KEY (id);


--
-- Name: billing_reconciliation_runs billing_reconciliation_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_reconciliation_runs
    ADD CONSTRAINT billing_reconciliation_runs_pkey PRIMARY KEY (id);


--
-- Name: class_students class_students_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_students
    ADD CONSTRAINT class_students_pkey PRIMARY KEY (id);


--
-- Name: class_students class_students_tenant_id_class_id_student_profile_id_academ_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_students
    ADD CONSTRAINT class_students_tenant_id_class_id_student_profile_id_academ_key UNIQUE (tenant_id, class_id, student_profile_id, academic_year);


--
-- Name: class_teachers class_teachers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_teachers
    ADD CONSTRAINT class_teachers_pkey PRIMARY KEY (id);


--
-- Name: class_teachers class_teachers_tenant_id_class_id_teacher_profile_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_teachers
    ADD CONSTRAINT class_teachers_tenant_id_class_id_teacher_profile_id_key UNIQUE (tenant_id, class_id, teacher_profile_id);


--
-- Name: classes classes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.classes
    ADD CONSTRAINT classes_pkey PRIMARY KEY (id);


--
-- Name: classes classes_tenant_id_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.classes
    ADD CONSTRAINT classes_tenant_id_id_unique UNIQUE (tenant_id, id);


--
-- Name: classes classes_tenant_id_name_section_academic_year_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.classes
    ADD CONSTRAINT classes_tenant_id_name_section_academic_year_key UNIQUE (tenant_id, name, section, academic_year);


--
-- Name: communication_recipients communication_recipients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communication_recipients
    ADD CONSTRAINT communication_recipients_pkey PRIMARY KEY (id);


--
-- Name: communications communications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communications
    ADD CONSTRAINT communications_pkey PRIMARY KEY (id);


--
-- Name: error_monitoring_logs error_monitoring_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.error_monitoring_logs
    ADD CONSTRAINT error_monitoring_logs_pkey PRIMARY KEY (id);


--
-- Name: feature_flags feature_flags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_pkey PRIMARY KEY (id);


--
-- Name: feature_flags feature_flags_tenant_id_flag_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_tenant_id_flag_key_key UNIQUE (tenant_id, flag_key);


--
-- Name: fee_ledgers fee_ledgers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_ledgers
    ADD CONSTRAINT fee_ledgers_pkey PRIMARY KEY (id);


--
-- Name: fee_ledgers fee_ledgers_tenant_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_ledgers
    ADD CONSTRAINT fee_ledgers_tenant_id_unique UNIQUE (tenant_id, id);


--
-- Name: fee_transactions fee_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_transactions
    ADD CONSTRAINT fee_transactions_pkey PRIMARY KEY (id);


--
-- Name: fee_transactions fee_transactions_tenant_id_receipt_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_transactions
    ADD CONSTRAINT fee_transactions_tenant_id_receipt_number_key UNIQUE (tenant_id, receipt_number);


--
-- Name: idempotency_keys idempotency_keys_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_pkey PRIMARY KEY (id);


--
-- Name: idempotency_keys idempotency_keys_tenant_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_tenant_id_key_key UNIQUE (tenant_id, key);


--
-- Name: invoices invoices_invoice_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_invoice_number_key UNIQUE (invoice_number);


--
-- Name: invoices invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_pkey PRIMARY KEY (id);


--
-- Name: parent_student_links parent_student_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parent_student_links
    ADD CONSTRAINT parent_student_links_pkey PRIMARY KEY (id);


--
-- Name: payments payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_tenant_id_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_tenant_id_id_unique UNIQUE (tenant_id, id);


--
-- Name: profiles profiles_tenant_id_qr_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_tenant_id_qr_hash_key UNIQUE (tenant_id, qr_hash);


--
-- Name: profiles profiles_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_user_id_key UNIQUE (user_id);


--
-- Name: request_rate_limits request_rate_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_rate_limits
    ADD CONSTRAINT request_rate_limits_pkey PRIMARY KEY (rate_limit_key);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (version);


--
-- Name: schools schools_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schools
    ADD CONSTRAINT schools_pkey PRIMARY KEY (id);


--
-- Name: schools schools_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schools
    ADD CONSTRAINT schools_slug_key UNIQUE (slug);


--
-- Name: sibling_links sibling_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sibling_links
    ADD CONSTRAINT sibling_links_pkey PRIMARY KEY (id);


--
-- Name: sibling_links sibling_links_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sibling_links
    ADD CONSTRAINT sibling_links_unique UNIQUE (tenant_id, student_a, student_b);


--
-- Name: staff_extensions staff_extensions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_extensions
    ADD CONSTRAINT staff_extensions_pkey PRIMARY KEY (profile_id);


--
-- Name: student_class_movements student_class_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_class_movements
    ADD CONSTRAINT student_class_movements_pkey PRIMARY KEY (id);


--
-- Name: student_documents student_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_documents
    ADD CONSTRAINT student_documents_pkey PRIMARY KEY (id);


--
-- Name: student_extensions student_extensions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_extensions
    ADD CONSTRAINT student_extensions_pkey PRIMARY KEY (profile_id);


--
-- Name: student_extensions student_extensions_tenant_id_admission_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_extensions
    ADD CONSTRAINT student_extensions_tenant_id_admission_number_key UNIQUE (tenant_id, admission_number);


--
-- Name: student_health_records student_health_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_health_records
    ADD CONSTRAINT student_health_records_pkey PRIMARY KEY (student_profile_id);


--
-- Name: subscriptions subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_pkey PRIMARY KEY (id);


--
-- Name: system_alerts system_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_alerts
    ADD CONSTRAINT system_alerts_pkey PRIMARY KEY (id);


--
-- Name: idx_alert_delivery_state_last_sent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_alert_delivery_state_last_sent ON public.alert_delivery_state USING btree (last_sent_at DESC);


--
-- Name: idx_att_logs_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_logs_record ON public.attendance_logs USING btree (record_id);


--
-- Name: idx_att_logs_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_logs_tenant ON public.attendance_logs USING btree (tenant_id);


--
-- Name: idx_att_records_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_records_date ON public.attendance_records USING btree (tenant_id, created_at);


--
-- Name: idx_att_records_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_records_session ON public.attendance_records USING btree (tenant_id, session_id);


--
-- Name: idx_att_records_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_records_student ON public.attendance_records USING btree (tenant_id, student_id);


--
-- Name: idx_att_records_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_records_tenant ON public.attendance_records USING btree (tenant_id);


--
-- Name: idx_att_sessions_class_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_sessions_class_date ON public.attendance_sessions USING btree (tenant_id, class_id, session_date);


--
-- Name: idx_att_sessions_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_sessions_tenant ON public.attendance_sessions USING btree (tenant_id);


--
-- Name: idx_att_sessions_tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_att_sessions_tenant_created ON public.attendance_sessions USING btree (tenant_id, created_at DESC);


--
-- Name: idx_audit_log_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log_action ON public.audit_log USING btree (tenant_id, action);


--
-- Name: idx_audit_log_tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log_tenant_created ON public.audit_log USING btree (tenant_id, created_at DESC);


--
-- Name: idx_billing_events_razorpay_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_billing_events_razorpay_dedup ON public.billing_events USING btree (razorpay_event_id) WHERE (razorpay_event_id IS NOT NULL);


--
-- Name: idx_billing_events_retry_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_events_retry_queue ON public.billing_events USING btree (processing_status, retry_count, next_retry_at) WHERE (processing_status = ANY (ARRAY['failed'::text, 'retrying'::text]));


--
-- Name: idx_billing_events_school; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_events_school ON public.billing_events USING btree (school_id);


--
-- Name: idx_billing_events_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_events_status ON public.billing_events USING btree (processing_status);


--
-- Name: idx_billing_events_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_events_type ON public.billing_events USING btree (event_type);


--
-- Name: idx_billing_governance_run_logs_ok_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_governance_run_logs_ok_timestamp ON public.billing_governance_run_logs USING btree (ok, run_timestamp DESC);


--
-- Name: idx_billing_governance_run_logs_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_governance_run_logs_timestamp ON public.billing_governance_run_logs USING btree (run_timestamp DESC);


--
-- Name: idx_billing_recon_issues_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_recon_issues_run ON public.billing_reconciliation_issues USING btree (run_id);


--
-- Name: idx_billing_recon_issues_school; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_recon_issues_school ON public.billing_reconciliation_issues USING btree (school_id, created_at DESC);


--
-- Name: idx_billing_recon_issues_unresolved; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_recon_issues_unresolved ON public.billing_reconciliation_issues USING btree (resolved, created_at DESC);


--
-- Name: idx_billing_recon_runs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_billing_recon_runs_status ON public.billing_reconciliation_runs USING btree (status, started_at DESC);


--
-- Name: idx_class_students_active_class; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_students_active_class ON public.class_students USING btree (tenant_id, class_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_class_students_class; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_students_class ON public.class_students USING btree (tenant_id, class_id);


--
-- Name: idx_class_students_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_students_student ON public.class_students USING btree (tenant_id, student_profile_id);


--
-- Name: idx_class_students_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_students_tenant ON public.class_students USING btree (tenant_id);


--
-- Name: idx_class_teachers_class; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_teachers_class ON public.class_teachers USING btree (tenant_id, class_id);


--
-- Name: idx_class_teachers_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_class_teachers_tenant ON public.class_teachers USING btree (tenant_id);


--
-- Name: idx_classes_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_classes_tenant ON public.classes USING btree (tenant_id);


--
-- Name: idx_classes_tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_classes_tenant_created ON public.classes USING btree (tenant_id, created_at DESC);


--
-- Name: idx_classes_tenant_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_classes_tenant_year ON public.classes USING btree (tenant_id, academic_year);


--
-- Name: idx_comm_recip_comm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comm_recip_comm ON public.communication_recipients USING btree (communication_id);


--
-- Name: idx_comm_recip_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comm_recip_tenant ON public.communication_recipients USING btree (tenant_id);


--
-- Name: idx_comms_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comms_dedup ON public.communications USING btree (tenant_id, sent_by, target_type, target_value, sent_at DESC) WHERE (status = 'sent'::text);


--
-- Name: idx_comms_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comms_tenant ON public.communications USING btree (tenant_id);


--
-- Name: idx_comms_tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_comms_tenant_created ON public.communications USING btree (tenant_id, created_at DESC);


--
-- Name: idx_error_monitoring_logs_category_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_error_monitoring_logs_category_timestamp ON public.error_monitoring_logs USING btree (category, error_timestamp DESC);


--
-- Name: idx_error_monitoring_logs_fingerprint_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_error_monitoring_logs_fingerprint_timestamp ON public.error_monitoring_logs USING btree (fingerprint, error_timestamp DESC);


--
-- Name: idx_error_monitoring_logs_timestamp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_error_monitoring_logs_timestamp ON public.error_monitoring_logs USING btree (error_timestamp DESC);


--
-- Name: idx_fee_ledgers_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_ledgers_student ON public.fee_ledgers USING btree (tenant_id, student_id);


--
-- Name: idx_fee_ledgers_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_ledgers_tenant ON public.fee_ledgers USING btree (tenant_id);


--
-- Name: idx_fee_ledgers_tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_ledgers_tenant_created ON public.fee_ledgers USING btree (tenant_id, created_at DESC);


--
-- Name: idx_fee_txns_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_txns_date ON public.fee_transactions USING btree (tenant_id, received_at);


--
-- Name: idx_fee_txns_ledger; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_txns_ledger ON public.fee_transactions USING btree (tenant_id, ledger_id);


--
-- Name: idx_fee_txns_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_txns_tenant ON public.fee_transactions USING btree (tenant_id);


--
-- Name: idx_fee_txns_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fee_txns_type ON public.fee_transactions USING btree (tenant_id, ledger_id, transaction_type);


--
-- Name: idx_health_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_health_tenant ON public.student_health_records USING btree (tenant_id);


--
-- Name: idx_idempotency_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_idempotency_created ON public.idempotency_keys USING btree (created_at);


--
-- Name: idx_invoices_payment_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_invoices_payment_unique ON public.invoices USING btree (payment_id);


--
-- Name: idx_invoices_school; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_school ON public.invoices USING btree (school_id, invoice_date DESC);


--
-- Name: idx_invoices_subscription; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invoices_subscription ON public.invoices USING btree (subscription_id);


--
-- Name: idx_parent_links_active_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parent_links_active_student ON public.parent_student_links USING btree (tenant_id, student_profile_id) WHERE (deleted_at IS NULL);


--
-- Name: idx_parent_links_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parent_links_parent ON public.parent_student_links USING btree (tenant_id, parent_profile_id);


--
-- Name: idx_parent_links_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parent_links_student ON public.parent_student_links USING btree (tenant_id, student_profile_id);


--
-- Name: idx_parent_links_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_parent_links_tenant ON public.parent_student_links USING btree (tenant_id);


--
-- Name: idx_payments_order_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_payments_order_unique ON public.payments USING btree (razorpay_order_id) WHERE (razorpay_order_id IS NOT NULL);


--
-- Name: idx_payments_razorpay; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments_razorpay ON public.payments USING btree (razorpay_payment_id);


--
-- Name: idx_payments_school; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments_school ON public.payments USING btree (school_id);


--
-- Name: idx_payments_subscription; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payments_subscription ON public.payments USING btree (subscription_id);


--
-- Name: idx_profiles_active_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_active_role ON public.profiles USING btree (tenant_id, role, status) WHERE (deleted_at IS NULL);


--
-- Name: idx_profiles_qr_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_qr_hash ON public.profiles USING btree (tenant_id, qr_hash);


--
-- Name: idx_profiles_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_tenant ON public.profiles USING btree (tenant_id);


--
-- Name: idx_profiles_tenant_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_tenant_created ON public.profiles USING btree (tenant_id, created_at DESC);


--
-- Name: idx_profiles_tenant_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_tenant_role ON public.profiles USING btree (tenant_id, role);


--
-- Name: idx_profiles_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_user_id ON public.profiles USING btree (user_id);


--
-- Name: idx_request_rate_limits_scope_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_rate_limits_scope_updated ON public.request_rate_limits USING btree (scope, updated_at DESC);


--
-- Name: idx_schools_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_schools_slug ON public.schools USING btree (slug);


--
-- Name: idx_sibling_links_a; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sibling_links_a ON public.sibling_links USING btree (student_a);


--
-- Name: idx_sibling_links_b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sibling_links_b ON public.sibling_links USING btree (student_b);


--
-- Name: idx_sibling_links_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_sibling_links_tenant ON public.sibling_links USING btree (tenant_id);


--
-- Name: idx_staff_ext_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staff_ext_tenant ON public.staff_extensions USING btree (tenant_id);


--
-- Name: idx_student_class_movements_history; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_class_movements_history ON public.student_class_movements USING btree (tenant_id, student_id, created_at DESC);


--
-- Name: idx_student_class_movements_reporting; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_class_movements_reporting ON public.student_class_movements USING btree (tenant_id, movement_type, to_academic_year, created_at DESC);


--
-- Name: idx_student_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_dedup ON public.profiles USING btree (tenant_id, lower(full_name), contact_phone) WHERE ((role = 'student'::text) AND (deleted_at IS NULL));


--
-- Name: idx_student_documents_student; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_documents_student ON public.student_documents USING btree (tenant_id, student_id);


--
-- Name: idx_student_ext_admission; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_ext_admission ON public.student_extensions USING btree (tenant_id, admission_number);


--
-- Name: idx_student_ext_tenant; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_ext_tenant ON public.student_extensions USING btree (tenant_id);


--
-- Name: idx_student_extensions_enrollment_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_student_extensions_enrollment_status ON public.student_extensions USING btree (tenant_id, enrollment_status);


--
-- Name: idx_subscriptions_renewal; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subscriptions_renewal ON public.subscriptions USING btree (renewal_date);


--
-- Name: idx_subscriptions_school; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subscriptions_school ON public.subscriptions USING btree (school_id);


--
-- Name: idx_subscriptions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subscriptions_status ON public.subscriptions USING btree (status);


--
-- Name: idx_system_alerts_dispatch_high; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_alerts_dispatch_high ON public.system_alerts USING btree (severity, status, created_at, last_notified_at) WHERE ((severity = 'high'::text) AND (status = 'open'::text));


--
-- Name: idx_system_alerts_lifecycle; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_alerts_lifecycle ON public.system_alerts USING btree (alert_lifecycle, created_at DESC) WHERE (alert_lifecycle = ANY (ARRAY['pending_validation'::text, 'validated'::text]));


--
-- Name: idx_system_alerts_open_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_system_alerts_open_dedup ON public.system_alerts USING btree (source, alert_type, entity_type, COALESCE(entity_id, '__none__'::text)) WHERE (status = ANY (ARRAY['open'::text, 'acknowledged'::text]));


--
-- Name: idx_system_alerts_reconciliation_run_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_system_alerts_reconciliation_run_dedup ON public.system_alerts USING btree (((metadata ->> 'run_id'::text)), ((metadata ->> 'issue_id'::text))) WHERE ((source = 'reconciliation'::text) AND (alert_type = 'reconciliation_issue'::text) AND (status = ANY (ARRAY['open'::text, 'acknowledged'::text])));


--
-- Name: INDEX idx_system_alerts_reconciliation_run_dedup; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON INDEX public.idx_system_alerts_reconciliation_run_dedup IS 'Prevents duplicate open/ack reconciliation alerts for the same issue within a run';


--
-- Name: idx_system_alerts_school; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_alerts_school ON public.system_alerts USING btree (school_id, created_at DESC);


--
-- Name: idx_system_alerts_severity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_alerts_severity ON public.system_alerts USING btree (severity, created_at DESC);


--
-- Name: idx_system_alerts_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_alerts_source ON public.system_alerts USING btree (source, created_at DESC);


--
-- Name: idx_system_alerts_status_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_alerts_status_created ON public.system_alerts USING btree (status, created_at DESC);


--
-- Name: schema_migrations_version_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX schema_migrations_version_idx ON public.schema_migrations USING btree (version);


--
-- Name: uq_bri_unresolved_payment_issue; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_bri_unresolved_payment_issue ON public.billing_reconciliation_issues USING btree (issue_code, payment_id) WHERE ((resolved = false) AND (payment_id IS NOT NULL));


--
-- Name: uq_bri_unresolved_subscription_issue; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_bri_unresolved_subscription_issue ON public.billing_reconciliation_issues USING btree (issue_code, subscription_id) WHERE ((resolved = false) AND (payment_id IS NULL) AND (subscription_id IS NOT NULL));


--
-- Name: uq_class_students_active_student; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_class_students_active_student ON public.class_students USING btree (tenant_id, student_profile_id) WHERE (deleted_at IS NULL);


--
-- Name: uq_parent_student_links_active_pair; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_parent_student_links_active_pair ON public.parent_student_links USING btree (tenant_id, parent_profile_id, student_profile_id) WHERE (deleted_at IS NULL);


--
-- Name: uq_student_class_movements_promotion_year; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_student_class_movements_promotion_year ON public.student_class_movements USING btree (tenant_id, student_id, to_academic_year) WHERE (movement_type = 'ACADEMIC_PROMOTION'::text);


--
-- Name: attendance_sessions trg_att_sessions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_att_sessions_updated_at BEFORE UPDATE ON public.attendance_sessions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: classes trg_classes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_classes_updated_at BEFORE UPDATE ON public.classes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: communications trg_comms_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_comms_updated_at BEFORE UPDATE ON public.communications FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: class_students trg_enforce_class_students_academic_year; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_enforce_class_students_academic_year BEFORE INSERT OR UPDATE OF academic_year, class_id ON public.class_students FOR EACH ROW EXECUTE FUNCTION public.enforce_class_students_academic_year();


--
-- Name: fee_ledgers trg_fee_ledger_lifecycle_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_fee_ledger_lifecycle_guard BEFORE INSERT OR UPDATE OF student_id ON public.fee_ledgers FOR EACH ROW EXECUTE FUNCTION public.guard_fee_ledger_lifecycle();


--
-- Name: fee_ledgers trg_fee_ledger_payment_mutations; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_fee_ledger_payment_mutations BEFORE INSERT OR UPDATE ON public.fee_ledgers FOR EACH ROW EXECUTE FUNCTION public.guard_fee_ledger_payment_mutations();


--
-- Name: fee_ledgers trg_fee_ledgers_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_fee_ledgers_updated_at BEFORE UPDATE ON public.fee_ledgers FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: fee_transactions trg_fee_transaction_insert_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_fee_transaction_insert_guard BEFORE INSERT ON public.fee_transactions FOR EACH ROW EXECUTE FUNCTION public.guard_fee_transaction_insert();


--
-- Name: profiles trg_profile_qr_hash; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_profile_qr_hash BEFORE INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.set_profile_qr_hash();


--
-- Name: profiles trg_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: schools trg_provision_default_classes_for_school; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_provision_default_classes_for_school AFTER INSERT ON public.schools FOR EACH ROW EXECUTE FUNCTION public.provision_default_classes_for_school();


--
-- Name: staff_extensions trg_staff_extensions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_staff_extensions_updated_at BEFORE UPDATE ON public.staff_extensions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: student_class_movements trg_student_class_movements_no_delete; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_student_class_movements_no_delete BEFORE DELETE ON public.student_class_movements FOR EACH ROW EXECUTE FUNCTION public.prevent_student_class_movements_mutation();


--
-- Name: student_class_movements trg_student_class_movements_no_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_student_class_movements_no_update BEFORE UPDATE ON public.student_class_movements FOR EACH ROW EXECUTE FUNCTION public.prevent_student_class_movements_mutation();


--
-- Name: student_extensions trg_student_extensions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_student_extensions_updated_at BEFORE UPDATE ON public.student_extensions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: student_health_records trg_student_health_records_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_student_health_records_updated_at BEFORE UPDATE ON public.student_health_records FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: subscriptions trg_subscriptions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_subscriptions_updated_at BEFORE UPDATE ON public.subscriptions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: attendance_logs attendance_logs_changed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_logs
    ADD CONSTRAINT attendance_logs_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES public.profiles(id);


--
-- Name: attendance_logs attendance_logs_new_status_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_logs
    ADD CONSTRAINT attendance_logs_new_status_fkey FOREIGN KEY (new_status) REFERENCES public.attendance_status_types(id);


--
-- Name: attendance_logs attendance_logs_previous_status_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_logs
    ADD CONSTRAINT attendance_logs_previous_status_fkey FOREIGN KEY (previous_status) REFERENCES public.attendance_status_types(id);


--
-- Name: attendance_logs attendance_logs_record_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_logs
    ADD CONSTRAINT attendance_logs_record_id_fkey FOREIGN KEY (record_id) REFERENCES public.attendance_records(id);


--
-- Name: attendance_logs attendance_logs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_logs
    ADD CONSTRAINT attendance_logs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: attendance_records attendance_records_marked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_marked_by_fkey FOREIGN KEY (marked_by) REFERENCES public.profiles(id);


--
-- Name: attendance_records attendance_records_status_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_status_id_fkey FOREIGN KEY (status_id) REFERENCES public.attendance_status_types(id);


--
-- Name: attendance_records attendance_records_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: attendance_records attendance_records_tenant_id_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_tenant_id_session_id_fkey FOREIGN KEY (tenant_id, session_id) REFERENCES public.attendance_sessions(tenant_id, id);


--
-- Name: attendance_records attendance_records_tenant_id_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_records
    ADD CONSTRAINT attendance_records_tenant_id_student_id_fkey FOREIGN KEY (tenant_id, student_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: attendance_sessions attendance_sessions_marked_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_sessions
    ADD CONSTRAINT attendance_sessions_marked_by_fkey FOREIGN KEY (marked_by) REFERENCES public.profiles(id);


--
-- Name: attendance_sessions attendance_sessions_tenant_id_class_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_sessions
    ADD CONSTRAINT attendance_sessions_tenant_id_class_id_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES public.classes(tenant_id, id);


--
-- Name: attendance_sessions attendance_sessions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.attendance_sessions
    ADD CONSTRAINT attendance_sessions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: audit_log audit_log_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id);


--
-- Name: audit_log audit_log_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: billing_events billing_events_school_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_events
    ADD CONSTRAINT billing_events_school_id_fkey FOREIGN KEY (school_id) REFERENCES public.schools(id);


--
-- Name: billing_reconciliation_issues billing_reconciliation_issues_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_reconciliation_issues
    ADD CONSTRAINT billing_reconciliation_issues_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE SET NULL;


--
-- Name: billing_reconciliation_issues billing_reconciliation_issues_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_reconciliation_issues
    ADD CONSTRAINT billing_reconciliation_issues_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.billing_reconciliation_runs(id) ON DELETE CASCADE;


--
-- Name: billing_reconciliation_issues billing_reconciliation_issues_school_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_reconciliation_issues
    ADD CONSTRAINT billing_reconciliation_issues_school_id_fkey FOREIGN KEY (school_id) REFERENCES public.schools(id) ON DELETE SET NULL;


--
-- Name: billing_reconciliation_issues billing_reconciliation_issues_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.billing_reconciliation_issues
    ADD CONSTRAINT billing_reconciliation_issues_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON DELETE SET NULL;


--
-- Name: class_students class_students_tenant_id_class_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_students
    ADD CONSTRAINT class_students_tenant_id_class_id_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES public.classes(tenant_id, id);


--
-- Name: class_students class_students_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_students
    ADD CONSTRAINT class_students_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: class_students class_students_tenant_id_student_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_students
    ADD CONSTRAINT class_students_tenant_id_student_profile_id_fkey FOREIGN KEY (tenant_id, student_profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: class_teachers class_teachers_tenant_id_class_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_teachers
    ADD CONSTRAINT class_teachers_tenant_id_class_id_fkey FOREIGN KEY (tenant_id, class_id) REFERENCES public.classes(tenant_id, id);


--
-- Name: class_teachers class_teachers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_teachers
    ADD CONSTRAINT class_teachers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: class_teachers class_teachers_tenant_id_teacher_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.class_teachers
    ADD CONSTRAINT class_teachers_tenant_id_teacher_profile_id_fkey FOREIGN KEY (tenant_id, teacher_profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: classes classes_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.classes
    ADD CONSTRAINT classes_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: communication_recipients communication_recipients_communication_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communication_recipients
    ADD CONSTRAINT communication_recipients_communication_id_fkey FOREIGN KEY (communication_id) REFERENCES public.communications(id);


--
-- Name: communication_recipients communication_recipients_recipient_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communication_recipients
    ADD CONSTRAINT communication_recipients_recipient_id_fkey FOREIGN KEY (recipient_id) REFERENCES public.profiles(id);


--
-- Name: communication_recipients communication_recipients_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communication_recipients
    ADD CONSTRAINT communication_recipients_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: communications communications_sent_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communications
    ADD CONSTRAINT communications_sent_by_fkey FOREIGN KEY (sent_by) REFERENCES public.profiles(id);


--
-- Name: communications communications_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.communications
    ADD CONSTRAINT communications_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: error_monitoring_logs error_monitoring_logs_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.error_monitoring_logs
    ADD CONSTRAINT error_monitoring_logs_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id) ON DELETE SET NULL;


--
-- Name: feature_flags feature_flags_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.feature_flags
    ADD CONSTRAINT feature_flags_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: fee_ledgers fee_ledgers_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_ledgers
    ADD CONSTRAINT fee_ledgers_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: fee_ledgers fee_ledgers_tenant_id_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_ledgers
    ADD CONSTRAINT fee_ledgers_tenant_id_student_id_fkey FOREIGN KEY (tenant_id, student_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: fee_transactions fee_transactions_received_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_transactions
    ADD CONSTRAINT fee_transactions_received_by_fkey FOREIGN KEY (received_by) REFERENCES public.profiles(id);


--
-- Name: fee_transactions fee_transactions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_transactions
    ADD CONSTRAINT fee_transactions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: fee_transactions fee_transactions_tenant_id_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fee_transactions
    ADD CONSTRAINT fee_transactions_tenant_id_ledger_id_fkey FOREIGN KEY (tenant_id, ledger_id) REFERENCES public.fee_ledgers(tenant_id, id);


--
-- Name: idempotency_keys idempotency_keys_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.idempotency_keys
    ADD CONSTRAINT idempotency_keys_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: invoices invoices_billing_event_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_billing_event_id_fkey FOREIGN KEY (billing_event_id) REFERENCES public.billing_events(id);


--
-- Name: invoices invoices_payment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES public.payments(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_school_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_school_id_fkey FOREIGN KEY (school_id) REFERENCES public.schools(id) ON DELETE CASCADE;


--
-- Name: invoices invoices_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invoices
    ADD CONSTRAINT invoices_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON DELETE CASCADE;


--
-- Name: parent_student_links parent_student_links_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parent_student_links
    ADD CONSTRAINT parent_student_links_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: parent_student_links parent_student_links_tenant_id_parent_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parent_student_links
    ADD CONSTRAINT parent_student_links_tenant_id_parent_profile_id_fkey FOREIGN KEY (tenant_id, parent_profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: parent_student_links parent_student_links_tenant_id_student_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.parent_student_links
    ADD CONSTRAINT parent_student_links_tenant_id_student_profile_id_fkey FOREIGN KEY (tenant_id, student_profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: payments payments_school_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_school_id_fkey FOREIGN KEY (school_id) REFERENCES public.schools(id) ON DELETE CASCADE;


--
-- Name: payments payments_subscription_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payments
    ADD CONSTRAINT payments_subscription_id_fkey FOREIGN KEY (subscription_id) REFERENCES public.subscriptions(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: profiles profiles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id);


--
-- Name: sibling_links sibling_links_student_a_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sibling_links
    ADD CONSTRAINT sibling_links_student_a_fkey FOREIGN KEY (student_a) REFERENCES public.profiles(id);


--
-- Name: sibling_links sibling_links_student_b_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sibling_links
    ADD CONSTRAINT sibling_links_student_b_fkey FOREIGN KEY (student_b) REFERENCES public.profiles(id);


--
-- Name: sibling_links sibling_links_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sibling_links
    ADD CONSTRAINT sibling_links_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: staff_extensions staff_extensions_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_extensions
    ADD CONSTRAINT staff_extensions_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id);


--
-- Name: staff_extensions staff_extensions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_extensions
    ADD CONSTRAINT staff_extensions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: staff_extensions staff_extensions_tenant_id_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.staff_extensions
    ADD CONSTRAINT staff_extensions_tenant_id_profile_id_fkey FOREIGN KEY (tenant_id, profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: student_class_movements student_class_movements_from_class_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_class_movements
    ADD CONSTRAINT student_class_movements_from_class_id_fkey FOREIGN KEY (from_class_id) REFERENCES public.classes(id);


--
-- Name: student_class_movements student_class_movements_moved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_class_movements
    ADD CONSTRAINT student_class_movements_moved_by_fkey FOREIGN KEY (moved_by) REFERENCES public.profiles(id);


--
-- Name: student_class_movements student_class_movements_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_class_movements
    ADD CONSTRAINT student_class_movements_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.profiles(id);


--
-- Name: student_class_movements student_class_movements_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_class_movements
    ADD CONSTRAINT student_class_movements_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: student_class_movements student_class_movements_to_class_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_class_movements
    ADD CONSTRAINT student_class_movements_to_class_id_fkey FOREIGN KEY (to_class_id) REFERENCES public.classes(id);


--
-- Name: student_documents student_documents_student_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_documents
    ADD CONSTRAINT student_documents_student_id_fkey FOREIGN KEY (student_id) REFERENCES public.profiles(id);


--
-- Name: student_documents student_documents_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_documents
    ADD CONSTRAINT student_documents_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: student_documents student_documents_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_documents
    ADD CONSTRAINT student_documents_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.profiles(id);


--
-- Name: student_extensions student_extensions_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_extensions
    ADD CONSTRAINT student_extensions_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id);


--
-- Name: student_extensions student_extensions_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_extensions
    ADD CONSTRAINT student_extensions_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: student_extensions student_extensions_tenant_id_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_extensions
    ADD CONSTRAINT student_extensions_tenant_id_profile_id_fkey FOREIGN KEY (tenant_id, profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: student_health_records student_health_records_student_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_health_records
    ADD CONSTRAINT student_health_records_student_profile_id_fkey FOREIGN KEY (student_profile_id) REFERENCES public.profiles(id);


--
-- Name: student_health_records student_health_records_tenant_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_health_records
    ADD CONSTRAINT student_health_records_tenant_id_fkey FOREIGN KEY (tenant_id) REFERENCES public.schools(id);


--
-- Name: student_health_records student_health_records_tenant_id_student_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.student_health_records
    ADD CONSTRAINT student_health_records_tenant_id_student_profile_id_fkey FOREIGN KEY (tenant_id, student_profile_id) REFERENCES public.profiles(tenant_id, id);


--
-- Name: subscriptions subscriptions_school_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subscriptions
    ADD CONSTRAINT subscriptions_school_id_fkey FOREIGN KEY (school_id) REFERENCES public.schools(id) ON DELETE CASCADE;


--
-- Name: system_alerts system_alerts_school_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_alerts
    ADD CONSTRAINT system_alerts_school_id_fkey FOREIGN KEY (school_id) REFERENCES public.schools(id) ON DELETE SET NULL;


--
-- Name: alert_delivery_state; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.alert_delivery_state ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_records ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.attendance_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_governance_run_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_governance_run_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_reconciliation_issues; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_reconciliation_issues ENABLE ROW LEVEL SECURITY;

--
-- Name: billing_reconciliation_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.billing_reconciliation_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: class_students; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.class_students ENABLE ROW LEVEL SECURITY;

--
-- Name: class_teachers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.class_teachers ENABLE ROW LEVEL SECURITY;

--
-- Name: classes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.classes ENABLE ROW LEVEL SECURITY;

--
-- Name: communication_recipients; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.communication_recipients ENABLE ROW LEVEL SECURITY;

--
-- Name: communications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.communications ENABLE ROW LEVEL SECURITY;

--
-- Name: error_monitoring_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.error_monitoring_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: feature_flags; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.feature_flags ENABLE ROW LEVEL SECURITY;

--
-- Name: fee_ledgers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fee_ledgers ENABLE ROW LEVEL SECURITY;

--
-- Name: fee_transactions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.fee_transactions ENABLE ROW LEVEL SECURITY;

--
-- Name: idempotency_keys; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.idempotency_keys ENABLE ROW LEVEL SECURITY;

--
-- Name: invoices; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_logs no_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete ON public.attendance_logs FOR DELETE USING (false);


--
-- Name: audit_log no_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete ON public.audit_log FOR DELETE USING (false);


--
-- Name: billing_events no_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete ON public.billing_events FOR DELETE USING (false);


--
-- Name: fee_transactions no_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete ON public.fee_transactions FOR DELETE USING (false);


--
-- Name: system_alerts no_delete_alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete_alerts ON public.system_alerts FOR DELETE USING (false);


--
-- Name: invoices no_delete_invoices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete_invoices ON public.invoices FOR DELETE USING (false);


--
-- Name: billing_reconciliation_issues no_delete_issues; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete_issues ON public.billing_reconciliation_issues FOR DELETE USING (false);


--
-- Name: request_rate_limits no_delete_request_rate_limits; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete_request_rate_limits ON public.request_rate_limits FOR DELETE USING (false);


--
-- Name: billing_reconciliation_runs no_delete_runs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_delete_runs ON public.billing_reconciliation_runs FOR DELETE USING (false);


--
-- Name: attendance_logs no_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update ON public.attendance_logs FOR UPDATE USING (false);


--
-- Name: audit_log no_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update ON public.audit_log FOR UPDATE USING (false);


--
-- Name: billing_events no_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update ON public.billing_events FOR UPDATE USING (false);


--
-- Name: fee_transactions no_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update ON public.fee_transactions FOR UPDATE USING (false);


--
-- Name: invoices no_update_invoices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update_invoices ON public.invoices FOR UPDATE USING (false);


--
-- Name: billing_reconciliation_issues no_update_issues; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update_issues ON public.billing_reconciliation_issues FOR UPDATE USING (false);


--
-- Name: request_rate_limits no_update_request_rate_limits; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update_request_rate_limits ON public.request_rate_limits FOR UPDATE USING (false);


--
-- Name: billing_reconciliation_runs no_update_runs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY no_update_runs ON public.billing_reconciliation_runs FOR UPDATE USING (false);


--
-- Name: parent_student_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.parent_student_links ENABLE ROW LEVEL SECURITY;

--
-- Name: payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;

--
-- Name: attendance_logs platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.attendance_logs USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: attendance_records platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.attendance_records USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: attendance_sessions platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.attendance_sessions USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: audit_log platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.audit_log USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: class_students platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.class_students USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: class_teachers platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.class_teachers USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: classes platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.classes USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: communication_recipients platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.communication_recipients USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: communications platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.communications USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: feature_flags platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.feature_flags USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: fee_ledgers platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.fee_ledgers USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: fee_transactions platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.fee_transactions USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: idempotency_keys platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.idempotency_keys USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: parent_student_links platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.parent_student_links USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: profiles platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.profiles USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: schools platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.schools USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: staff_extensions platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.staff_extensions USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: student_class_movements platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.student_class_movements USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: student_documents platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.student_documents USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: student_extensions platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.student_extensions USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: student_health_records platform_admin_all; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all ON public.student_health_records USING ((public.requesting_user_role() = 'platform_admin'::text));


--
-- Name: invoices platform_admin_all_invoices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all_invoices ON public.invoices USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: payments platform_admin_all_payments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all_payments ON public.payments USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: subscriptions platform_admin_all_subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_all_subscriptions ON public.subscriptions USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: billing_events platform_admin_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read ON public.billing_events FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: alert_delivery_state platform_admin_read_alert_delivery_state; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_alert_delivery_state ON public.alert_delivery_state FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: system_alerts platform_admin_read_all_alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_all_alerts ON public.system_alerts FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: error_monitoring_logs platform_admin_read_error_monitoring_logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_error_monitoring_logs ON public.error_monitoring_logs FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: billing_governance_run_logs platform_admin_read_governance_run_logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_governance_run_logs ON public.billing_governance_run_logs FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: billing_reconciliation_issues platform_admin_read_issues; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_issues ON public.billing_reconciliation_issues FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: request_rate_limits platform_admin_read_request_rate_limits; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_request_rate_limits ON public.request_rate_limits FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: billing_reconciliation_runs platform_admin_read_runs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_read_runs ON public.billing_reconciliation_runs FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: system_alerts platform_admin_update_alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_admin_update_alerts ON public.system_alerts FOR UPDATE USING (((auth.jwt() ->> 'role'::text) = 'platform_admin'::text));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: request_rate_limits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_rate_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: error_monitoring_logs school_admin_read_error_monitoring_logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY school_admin_read_error_monitoring_logs ON public.error_monitoring_logs FOR SELECT USING (((auth.jwt() ->> 'role'::text) = 'school_admin'::text));


--
-- Name: schools; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.schools ENABLE ROW LEVEL SECURITY;

--
-- Name: sibling_links; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sibling_links ENABLE ROW LEVEL SECURITY;

--
-- Name: staff_extensions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.staff_extensions ENABLE ROW LEVEL SECURITY;

--
-- Name: student_class_movements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.student_class_movements ENABLE ROW LEVEL SECURITY;

--
-- Name: student_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.student_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: student_extensions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.student_extensions ENABLE ROW LEVEL SECURITY;

--
-- Name: student_health_records; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.student_health_records ENABLE ROW LEVEL SECURITY;

--
-- Name: subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: system_alerts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_alerts ENABLE ROW LEVEL SECURITY;

--
-- Name: sibling_links tenant_admin_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_delete ON public.sibling_links FOR DELETE TO authenticated USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: class_students tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.class_students FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: class_teachers tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.class_teachers FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: classes tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.classes FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: communication_recipients tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.communication_recipients FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: communications tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.communications FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: fee_ledgers tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.fee_ledgers FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: fee_transactions tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.fee_transactions FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: parent_student_links tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.parent_student_links FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: profiles tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.profiles FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: sibling_links tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.sibling_links FOR INSERT TO authenticated WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: staff_extensions tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.staff_extensions FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: student_extensions tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.student_extensions FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: student_health_records tenant_admin_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_insert ON public.student_health_records FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: feature_flags tenant_admin_manage; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_manage ON public.feature_flags USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: attendance_logs tenant_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_select ON public.attendance_logs FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));


--
-- Name: audit_log tenant_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_select ON public.audit_log FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = 'school_admin'::text)));


--
-- Name: class_students tenant_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_select ON public.class_students FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: fee_transactions tenant_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_select ON public.fee_transactions FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));


--
-- Name: parent_student_links tenant_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_select ON public.parent_student_links FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: student_health_records tenant_admin_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_select ON public.student_health_records FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));


--
-- Name: class_students tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.class_students FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])))) WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: classes tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.classes FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: fee_ledgers tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.fee_ledgers FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: parent_student_links tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.parent_student_links FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])))) WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: profiles tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.profiles FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: schools tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.schools FOR UPDATE TO authenticated USING (((id = public.requesting_tenant_id()) AND (public.requesting_user_role() = 'school_admin'::text))) WITH CHECK (((id = public.requesting_tenant_id()) AND (public.requesting_user_role() = 'school_admin'::text)));


--
-- Name: staff_extensions tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.staff_extensions FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: student_extensions tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.student_extensions FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: student_health_records tenant_admin_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update ON public.student_health_records FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: system_alerts tenant_admin_update_own_alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_admin_update_own_alerts ON public.system_alerts FOR UPDATE USING (((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid) AND ((auth.jwt() ->> 'role'::text) = 'school_admin'::text)));


--
-- Name: student_documents tenant_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_delete_own ON public.student_documents FOR DELETE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = 'school_admin'::text)));


--
-- Name: audit_log tenant_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_insert ON public.audit_log FOR INSERT WITH CHECK ((tenant_id = public.requesting_tenant_id()));


--
-- Name: idempotency_keys tenant_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_insert ON public.idempotency_keys FOR INSERT WITH CHECK ((tenant_id = public.requesting_tenant_id()));


--
-- Name: student_class_movements tenant_insert_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_insert_admin ON public.student_class_movements FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text]))));


--
-- Name: student_documents tenant_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_insert_own ON public.student_documents FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));


--
-- Name: payments tenant_insert_own_payments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_insert_own_payments ON public.payments FOR INSERT WITH CHECK ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: subscriptions tenant_insert_own_subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_insert_own_subscriptions ON public.subscriptions FOR INSERT WITH CHECK ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: attendance_records tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.attendance_records FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: attendance_sessions tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.attendance_sessions FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: class_students tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.class_students FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (deleted_at IS NULL)));


--
-- Name: class_teachers tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.class_teachers FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: classes tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.classes FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (deleted_at IS NULL)));


--
-- Name: communication_recipients tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.communication_recipients FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: communications tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.communications FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: feature_flags tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.feature_flags FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: fee_ledgers tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.fee_ledgers FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: parent_student_links tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.parent_student_links FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (deleted_at IS NULL)));


--
-- Name: profiles tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.profiles FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (deleted_at IS NULL)));


--
-- Name: sibling_links tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.sibling_links FOR SELECT TO authenticated USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: staff_extensions tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.staff_extensions FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: student_extensions tenant_isolation_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_isolation_select ON public.student_extensions FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: billing_events tenant_read_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own ON public.billing_events FOR SELECT USING ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: schools tenant_read_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own ON public.schools FOR SELECT USING ((id = public.requesting_tenant_id()));


--
-- Name: student_documents tenant_read_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own ON public.student_documents FOR SELECT USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['school_admin'::text, 'teacher'::text]))));


--
-- Name: system_alerts tenant_read_own_alerts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own_alerts ON public.system_alerts FOR SELECT USING ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: invoices tenant_read_own_invoices; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own_invoices ON public.invoices FOR SELECT USING ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: billing_reconciliation_issues tenant_read_own_issues; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own_issues ON public.billing_reconciliation_issues FOR SELECT USING ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: payments tenant_read_own_payments; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own_payments ON public.payments FOR SELECT USING ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: subscriptions tenant_read_own_subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_read_own_subscriptions ON public.subscriptions FOR SELECT USING ((school_id = (((auth.jwt() -> 'app_metadata'::text) ->> 'tenant_id'::text))::uuid));


--
-- Name: idempotency_keys tenant_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_select ON public.idempotency_keys FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: student_class_movements tenant_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_select ON public.student_class_movements FOR SELECT USING ((tenant_id = public.requesting_tenant_id()));


--
-- Name: attendance_logs tenant_teacher_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_teacher_insert ON public.attendance_logs FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));


--
-- Name: attendance_records tenant_teacher_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_teacher_insert ON public.attendance_records FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));


--
-- Name: attendance_sessions tenant_teacher_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_teacher_insert ON public.attendance_sessions FOR INSERT WITH CHECK (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));


--
-- Name: attendance_records tenant_teacher_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_teacher_update ON public.attendance_records FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));


--
-- Name: attendance_sessions tenant_teacher_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY tenant_teacher_update ON public.attendance_sessions FOR UPDATE USING (((tenant_id = public.requesting_tenant_id()) AND (public.requesting_user_role() = ANY (ARRAY['teacher'::text, 'school_admin'::text, 'platform_admin'::text]))));


--
-- PostgreSQL database dump complete
--

