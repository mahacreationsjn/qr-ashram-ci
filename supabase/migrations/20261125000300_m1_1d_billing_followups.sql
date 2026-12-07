-- Migration: M1-1d billing follow-ups (laptop review of PR #23)
-- Date: 2026-11-25
-- 1. invoices (pre-existing): drop the dead role-claim policy; no anon privileges;
--    no writes by school users. The school-admin read from M1-1c stays.
-- 2. One pending payment per subscription. A school admin could call
--    record_payment_order() directly with a made-up order id and add a second
--    pending row, which the checkout then reused.
-- 3. Amount check before the row is written. The 2-argument function wrote the row
--    and the checkout compared the amount afterwards, so a mismatch left a row
--    behind that the next checkout reused without a check.
-- The earlier M1-1c migrations are unchanged.
-- Reversible: yes — see the DOWN notes at the bottom.
BEGIN;

-- ─── 1: invoices ───
-- It compared the top-level 'role' claim (always 'authenticated') with
-- 'platform_admin', so it never granted anything. Dropped; no replacement.
DROP POLICY IF EXISTS platform_admin_all_invoices ON public.invoices;
REVOKE ALL ON public.invoices FROM anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.invoices FROM authenticated;
-- Invoices are written only by generate_invoice_for_payment() (SECURITY DEFINER)
-- and the service key (webhook, billing governance).

-- ─── 2: one pending payment per subscription ───
-- Existing duplicates are not resolved silently (which order is real is a billing
-- decision): the migration stops and names the subscriptions. Check before deploy:
--   SELECT subscription_id, count(*) FROM payments WHERE status = 'pending'
--   GROUP BY subscription_id HAVING count(*) > 1;
DO $$
DECLARE v_dupes text;
BEGIN
  SELECT string_agg(subscription_id::text || ' (' || n || ')', ', ')
    INTO v_dupes
    FROM (SELECT subscription_id, count(*) AS n FROM public.payments
           WHERE status = 'pending' GROUP BY subscription_id HAVING count(*) > 1) d;
  IF v_dupes IS NOT NULL THEN
    RAISE EXCEPTION 'M1-1d: subscriptions with more than one pending payment: %. Resolve them (service key) before this migration.', v_dupes;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS payments_one_pending_per_subscription
  ON public.payments (subscription_id) WHERE status = 'pending';

-- ─── 2 + 3: record_payment_order() with the amount check and the pending check ───
-- The 2-argument version is removed so that nothing can record an order without
-- the amount check.
DROP FUNCTION IF EXISTS public.record_payment_order(uuid, text);

-- Caller: an ACTIVE school admin of the subscription's school (S1/S2 re-check from
--         the database; unchanged from M1-1c).
-- Amount: computed here from the subscription (annual_amount + Rs 2,999 setup fee).
--         p_expected_amount_paise is the amount of the gateway order the caller
--         created; the row is written only when the two match. It is a guard, never
--         the stored amount.
-- Pending: at most one pending payment per subscription. A second one is refused
--          (the checkout reuses the existing one instead).
-- Status: always 'pending'.
CREATE FUNCTION public.record_payment_order(p_subscription_id uuid, p_razorpay_order_id text, p_expected_amount_paise bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c_setup_fee CONSTANT numeric(12,2) := 2999.00;
  v_sub record;
  v_amount numeric(12,2);
  v_amount_paise bigint;
  v_payment_id uuid;
BEGIN
  -- The row lock also serialises concurrent calls for the same subscription.
  SELECT id, school_id, annual_amount, status INTO v_sub
    FROM public.subscriptions WHERE id = p_subscription_id FOR UPDATE;

  -- Unknown row: still authorize against the caller's own school (deny by default).
  PERFORM public.authorize_tenant_action(COALESCE(v_sub.school_id, public.requesting_tenant_id()), ARRAY['school_admin']);

  IF v_sub.id IS NULL THEN
    RETURN jsonb_build_object('error', 'Subscription not found', 'code', 'not_found');
  END IF;
  IF v_sub.status <> 'pending' THEN
    RETURN jsonb_build_object('error', 'Subscription is not awaiting payment', 'code', 'not_pending');
  END IF;
  IF p_razorpay_order_id IS NULL OR p_razorpay_order_id !~ '^order_[A-Za-z0-9]{1,40}$' THEN
    RETURN jsonb_build_object('error', 'Invalid payment order', 'code', 'invalid_order');
  END IF;

  v_amount := round(v_sub.annual_amount, 2) + c_setup_fee;
  v_amount_paise := (v_amount * 100)::bigint;

  IF p_expected_amount_paise IS DISTINCT FROM v_amount_paise THEN
    RETURN jsonb_build_object('error', 'The payment amount changed', 'code', 'amount_mismatch', 'amount_paise', v_amount_paise);
  END IF;

  IF EXISTS (SELECT 1 FROM public.payments WHERE subscription_id = v_sub.id AND status = 'pending') THEN
    RETURN jsonb_build_object('error', 'A payment order is already pending for this subscription', 'code', 'pending_exists');
  END IF;

  INSERT INTO public.payments (subscription_id, school_id, razorpay_order_id, amount, currency, status)
  VALUES (v_sub.id, v_sub.school_id, p_razorpay_order_id, v_amount, 'INR', 'pending')
  RETURNING id INTO v_payment_id;

  RETURN jsonb_build_object(
    'success', true,
    'payment_id', v_payment_id,
    'amount', v_amount,
    'amount_paise', v_amount_paise
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment_order(uuid, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_payment_order(uuid, text, bigint) TO authenticated, service_role;

COMMIT;

-- ─── DOWN (manual; run as the table owner, in one transaction) ───
-- 2/3: DROP FUNCTION record_payment_order(uuid, text, bigint);
--      re-create record_payment_order(uuid, text) from 20261125000100_m1_1c_payments_rls.sql
--      (the checkout route must then go back to the 2-argument call);
--      DROP INDEX payments_one_pending_per_subscription;
-- 1:   GRANT ALL ON invoices TO anon; GRANT INSERT, UPDATE, DELETE, TRUNCATE ON invoices TO authenticated;
--      re-create platform_admin_all_invoices from 20260415000000_baseline.sql.
