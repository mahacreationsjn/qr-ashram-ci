-- Migration: M1-1c billing reads for school admins only (owner decision 2026-11-25, PR #23)
-- Date: 2026-11-25
-- Before: every user of a school (a parent, a student too) could read the school's
-- subscription, payments, invoices and billing events (policies keyed on the token's
-- tenant only).
-- Now: a row is readable only by an ACTIVE school admin of that school. The role and
-- the active status come from the database (current_profile_role(), as in
-- record_payment_order() and S1/S2), not from the token alone.
-- Unchanged: the billing_events / invoices no_update and no_delete policies; no write
-- access is added. The service key, the RPCs and the webhook bypass row-level
-- security and keep working as before.
-- Reversible: yes — see the DOWN notes at the bottom.
BEGIN;

DROP POLICY IF EXISTS tenant_read_own_subscriptions ON public.subscriptions;
DROP POLICY IF EXISTS tenant_read_own_payments ON public.payments;
DROP POLICY IF EXISTS tenant_read_own_invoices ON public.invoices;
DROP POLICY IF EXISTS tenant_read_own ON public.billing_events;

CREATE POLICY subscriptions_school_admin_select ON public.subscriptions FOR SELECT TO authenticated
  USING (school_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) = 'school_admin');

CREATE POLICY payments_school_admin_select ON public.payments FOR SELECT TO authenticated
  USING (school_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) = 'school_admin');

CREATE POLICY invoices_school_admin_select ON public.invoices FOR SELECT TO authenticated
  USING (school_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) = 'school_admin');

CREATE POLICY billing_events_school_admin_select ON public.billing_events FOR SELECT TO authenticated
  USING (school_id = (SELECT public.requesting_tenant_id())
         AND (SELECT public.current_profile_role()) = 'school_admin');

COMMIT;

-- ─── DOWN (manual; run as the table owner, in one transaction) ───
-- DROP POLICY subscriptions_school_admin_select ON subscriptions;
-- DROP POLICY payments_school_admin_select ON payments;
-- DROP POLICY invoices_school_admin_select ON invoices;
-- DROP POLICY billing_events_school_admin_select ON billing_events;
-- Re-create from 20260415000000_baseline.sql: tenant_read_own_subscriptions,
--   tenant_read_own_payments, tenant_read_own_invoices, tenant_read_own (billing_events).
