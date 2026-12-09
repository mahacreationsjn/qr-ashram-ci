-- Migration: M1-1c billing row-level security (laptop review of PR #22; pre-existing gaps)
-- Date: 2026-11-25
-- Items: 1. subscriptions could be written by any school user (a parent too), e.g. an
--           'active' 'enterprise' row for their own school.
--        1b. the platform-admin policies on subscriptions and billing_events read the
--           top-level 'role' claim, which is always 'authenticated', so they never matched.
-- Every database function that writes these tables is SECURITY DEFINER
-- (create_pending_subscription_atomic, process_subscription_expiry,
-- run_billing_reconciliation, retry_payment_captured_event,
-- mark_billing_event_dead_letter) and is called with the service key, so it is not
-- affected by the grants below.
-- Reversible: yes — see the DOWN notes at the bottom.
BEGIN;

-- ─── 1: subscriptions change only through the RPCs or the service key ───
DROP POLICY IF EXISTS tenant_insert_own_subscriptions ON public.subscriptions;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.subscriptions FROM anon, authenticated;

-- billing_events is an append-only log written by the service key and the RPCs;
-- no school user insert policy ever existed. Remove the unused write grants too.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.billing_events FROM anon, authenticated;

-- ─── 1b: dead platform-admin policies ───
-- They compared auth.jwt() ->> 'role' (always 'authenticated') with 'platform_admin',
-- so they never granted anything. The platform console (/internal) reads billing with
-- the service key, so they are dropped, not replaced: no access is widened.
DROP POLICY IF EXISTS platform_admin_all_subscriptions ON public.subscriptions;
DROP POLICY IF EXISTS platform_admin_read ON public.billing_events;

-- ─── No privileges at all for anon (row-level security already returned no rows) ───
REVOKE ALL ON public.subscriptions, public.billing_events FROM anon;

COMMIT;

-- ─── DOWN (manual; run as the table owner, in one transaction) ───
-- GRANT ALL ON subscriptions, billing_events TO anon;
-- GRANT INSERT, UPDATE, DELETE, TRUNCATE ON subscriptions, billing_events TO authenticated;
-- Re-create from 20260415000000_baseline.sql: tenant_insert_own_subscriptions,
--   platform_admin_all_subscriptions (subscriptions) and platform_admin_read (billing_events).
