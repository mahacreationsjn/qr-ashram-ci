-- Migration: Add SaaS billing layer (subscriptions + payments)
-- Date: 2026-03-16
-- Author: QR-Ashram v1.1 SaaS Architecture
-- Reversible: yes
-- Authority: VS Code Replay — SaaS Architecture Decision Document

-- ═══ 1. Extend schools table with billing fields ═══

ALTER TABLE schools
  ADD COLUMN IF NOT EXISTS student_count INTEGER,
  ADD COLUMN IF NOT EXISTS current_plan TEXT DEFAULT 'starter'
    CHECK (current_plan IN ('starter', 'professional', 'enterprise'));

-- ═══ 2. Subscriptions table ═══

CREATE TABLE subscriptions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id         UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  plan              TEXT NOT NULL CHECK (plan IN ('starter', 'professional', 'enterprise')),
  student_count     INTEGER NOT NULL,
  price_per_student DECIMAL(10,2) NOT NULL DEFAULT 180.00,
  annual_amount     DECIMAL(12,2) NOT NULL,
  status            TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'active', 'expired', 'cancelled')),
  start_date        DATE,
  renewal_date      DATE,
  razorpay_subscription_id TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_subscriptions_school ON subscriptions(school_id);
CREATE INDEX idx_subscriptions_status ON subscriptions(status);
CREATE INDEX idx_subscriptions_renewal ON subscriptions(renewal_date);

ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all_subscriptions" ON subscriptions
  FOR ALL USING (
    (auth.jwt() ->> 'role') = 'platform_admin'
  );

CREATE POLICY "tenant_read_own_subscriptions" ON subscriptions
  FOR SELECT USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

CREATE POLICY "tenant_insert_own_subscriptions" ON subscriptions
  FOR INSERT WITH CHECK (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

-- ═══ 3. Payments table ═══

CREATE TABLE payments (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id     UUID NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  school_id           UUID NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
  razorpay_payment_id TEXT,
  razorpay_order_id   TEXT,
  amount              DECIMAL(12,2) NOT NULL,
  currency            TEXT NOT NULL DEFAULT 'INR',
  status              TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'success', 'failed', 'refunded')),
  payment_method      TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_payments_subscription ON payments(subscription_id);
CREATE INDEX idx_payments_school ON payments(school_id);
CREATE INDEX idx_payments_razorpay ON payments(razorpay_payment_id);

ALTER TABLE payments ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all_payments" ON payments
  FOR ALL USING (
    (auth.jwt() ->> 'role') = 'platform_admin'
  );

CREATE POLICY "tenant_read_own_payments" ON payments
  FOR SELECT USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );
