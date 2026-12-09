-- Migration: M1-1c payments row-level security (owner decision 2026-11-25, PR #23)
-- Date: 2026-11-25
-- Gap: the baseline policy tenant_insert_own_payments let any school user (a parent
-- too) insert a payments row for their school, including status 'success'.
-- Fix: no direct writes to payments by school users. The checkout route records the
-- new order through record_payment_order(), which checks the caller in the database
-- and takes the amount from the subscription. Status changes (success, failed,
-- refunded) stay with the Razorpay webhook (service key) and the billing RPCs.
-- Reversible: yes — see the DOWN notes at the bottom.
BEGIN;

-- ─── Direct writes closed ───
DROP POLICY IF EXISTS tenant_insert_own_payments ON public.payments;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.payments FROM anon, authenticated;
REVOKE ALL ON public.payments FROM anon;

-- Dead policy: it compared the top-level 'role' claim (always 'authenticated') with
-- 'platform_admin', so it never granted anything. Dropped; no replacement.
DROP POLICY IF EXISTS platform_admin_all_payments ON public.payments;

-- ─── record_payment_order(): the only school-user path to a new payments row ───
-- Caller: an ACTIVE school admin of the subscription's school (S1/S2 re-check from
--         the database: a stale role or a deactivated user is refused).
-- Status: always 'pending' (the table's "order created, not paid" state).
-- Amount: from the subscription (annual_amount) plus the one-time setup fee
--         (Rs 2,999, the same value the checkout has always charged); never from
--         the request. M7 moves prices to configuration.
CREATE OR REPLACE FUNCTION public.record_payment_order(p_subscription_id uuid, p_razorpay_order_id text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_setup_fee CONSTANT numeric(12,2) := 2999.00;
  v_sub record;
  v_amount numeric(12,2);
  v_payment_id uuid;
BEGIN
  SELECT id, school_id, annual_amount, status INTO v_sub
    FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;

  -- Unknown row: still authorize against the caller's own school (deny by default).
  PERFORM public.authorize_tenant_action(COALESCE(v_sub.school_id, public.requesting_tenant_id()), ARRAY['school_admin']);

  IF v_sub.id IS NULL THEN
    RETURN jsonb_build_object('error', 'Subscription not found');
  END IF;
  IF v_sub.status <> 'pending' THEN
    RETURN jsonb_build_object('error', 'Subscription is not awaiting payment');
  END IF;
  IF p_razorpay_order_id IS NULL OR p_razorpay_order_id !~ '^order_[A-Za-z0-9]{1,40}$' THEN
    RETURN jsonb_build_object('error', 'Invalid payment order');
  END IF;

  v_amount := round(v_sub.annual_amount, 2) + c_setup_fee;

  INSERT INTO public.payments (subscription_id, school_id, razorpay_order_id, amount, currency, status)
  VALUES (v_sub.id, v_sub.school_id, p_razorpay_order_id, v_amount, 'INR', 'pending')
  RETURNING id INTO v_payment_id;

  RETURN jsonb_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'amount', v_amount,
    'amount_paise', (v_amount * 100)::bigint
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment_order(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payment_order(uuid, text) TO authenticated, service_role;

COMMIT;

-- ─── DOWN (manual; run as the table owner, in one transaction) ───
-- DROP FUNCTION public.record_payment_order(uuid, text);
-- GRANT ALL ON payments TO anon; GRANT INSERT, UPDATE, DELETE, TRUNCATE ON payments TO authenticated;
-- Re-create from 20260415000000_baseline.sql: tenant_insert_own_payments, platform_admin_all_payments.
-- (The checkout route must then go back to the direct insert.)
