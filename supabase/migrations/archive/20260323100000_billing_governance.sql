-- Migration: Billing governance — event log, webhook idempotency, missing RLS
-- Date: 2026-03-23
-- Author: QR-Ashram Forensic Audit remediation
-- Reversible: yes
-- Authority: Deep Forensic Audit §6 (billing resilience), §7 (security gaps)

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. BILLING EVENTS TABLE — persist every webhook / billing state change
--    before acting on it.  Immutable append-only log separate from audit_log
--    so billing reconciliation can run independently of application audit.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE billing_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id       UUID REFERENCES schools(id),
  event_source    TEXT NOT NULL
    CHECK (event_source IN ('razorpay_webhook', 'manual', 'system_cron', 'api')),
  event_type      TEXT NOT NULL,            -- e.g. 'payment.captured', 'subscription.expired'
  razorpay_event_id TEXT,                   -- Razorpay webhook event id for dedup
  razorpay_payment_id TEXT,
  razorpay_order_id TEXT,
  payload         JSONB NOT NULL DEFAULT '{}',
  processing_status TEXT NOT NULL DEFAULT 'received'
    CHECK (processing_status IN ('received', 'processed', 'failed', 'skipped')),
  error_message   TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  processed_at    TIMESTAMPTZ
);

CREATE INDEX idx_billing_events_school ON billing_events(school_id);
CREATE INDEX idx_billing_events_type ON billing_events(event_type);
CREATE INDEX idx_billing_events_status ON billing_events(processing_status);
CREATE UNIQUE INDEX idx_billing_events_razorpay_dedup
  ON billing_events(razorpay_event_id) WHERE razorpay_event_id IS NOT NULL;

ALTER TABLE billing_events ENABLE ROW LEVEL SECURITY;

-- Platform admins can read all; service-role writes (webhook handler).
CREATE POLICY "platform_admin_read" ON billing_events
  FOR SELECT USING ((auth.jwt() ->> 'role') = 'platform_admin');

-- Tenant admins can read their own school's billing events
CREATE POLICY "tenant_read_own" ON billing_events
  FOR SELECT USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

-- Immutable: no update/delete by application users
CREATE POLICY "no_update" ON billing_events FOR UPDATE USING (false);
CREATE POLICY "no_delete" ON billing_events FOR DELETE USING (false);

COMMENT ON TABLE billing_events IS 'Immutable billing event log — persisted before processing for reconciliation and failure recovery';

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. MISSING RLS — payments table needs tenant INSERT policy
--    Without this, create-order route fails silently when inserting pending
--    payment records via the user's session (anon key).
-- ═══════════════════════════════════════════════════════════════════════════

CREATE POLICY "tenant_insert_own_payments" ON payments
  FOR INSERT WITH CHECK (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. UNIQUE INDEX on payments.razorpay_order_id
--    Prevents duplicate payment records for the same Razorpay order.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_order_unique
  ON payments(razorpay_order_id) WHERE razorpay_order_id IS NOT NULL;
