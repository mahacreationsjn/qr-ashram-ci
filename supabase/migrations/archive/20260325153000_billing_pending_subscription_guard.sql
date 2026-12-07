-- Migration: atomic pending subscription guard
-- Date: 2026-03-25
-- Purpose: prevent duplicate pending subscription rows for the same school during repeated subscribe attempts

CREATE OR REPLACE FUNCTION create_pending_subscription_atomic(
  p_school_id UUID,
  p_plan TEXT,
  p_student_count INTEGER,
  p_price_per_student NUMERIC DEFAULT 180.00
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_existing_active UUID;
  v_existing_pending UUID;
  v_subscription_id UUID;
  v_annual_amount NUMERIC;
BEGIN
  PERFORM 1
  FROM schools
  WHERE id = p_school_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'School not found');
  END IF;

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
    RETURN jsonb_build_object(
      'success', true,
      'subscription_id', v_existing_pending,
      'reused', true
    );
  END IF;

  v_annual_amount := GREATEST(COALESCE(p_student_count, 0), 0) * p_price_per_student;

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
    GREATEST(COALESCE(p_student_count, 0), 0),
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
