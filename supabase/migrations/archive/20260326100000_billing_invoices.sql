-- Migration: GST-ready billing invoices
-- Date: 2026-03-26
-- Authority: v1.1 Execution Brief — approved 2026-03-26 (invoice generation capability)
-- Schema boundary: confined to invoices, payments, subscriptions, billing_events per execution brief

-- ═══════════════════════════════════════════════════════════════════════════
-- 1. Invoice number sequence
--    Format: INV-{YEAR}-{6-digit seq}, e.g. INV-2026-001001
-- ═══════════════════════════════════════════════════════════════════════════

CREATE SEQUENCE IF NOT EXISTS billing_invoice_seq START 1001;

CREATE OR REPLACE FUNCTION generate_invoice_number()
RETURNS TEXT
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

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. Invoices table
--    Immutable after issuance — append-only via service role.
--    GST-ready: taxable_amount + gst_amount + total_amount.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE invoices (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_number   TEXT        UNIQUE NOT NULL,
  school_id        UUID        NOT NULL REFERENCES schools(id)        ON DELETE CASCADE,
  subscription_id  UUID        NOT NULL REFERENCES subscriptions(id)  ON DELETE CASCADE,
  payment_id       UUID        NOT NULL REFERENCES payments(id)       ON DELETE CASCADE,
  billing_event_id UUID        REFERENCES billing_events(id),
  invoice_date     DATE        NOT NULL DEFAULT CURRENT_DATE,
  -- GST breakdown (exclusive model: taxable + gst = total)
  taxable_amount   DECIMAL(12,2) NOT NULL,
  gst_rate         DECIMAL(5,2)  NOT NULL DEFAULT 18.00,
  gst_amount       DECIMAL(12,2) NOT NULL,
  total_amount     DECIMAL(12,2) NOT NULL,
  status           TEXT        NOT NULL DEFAULT 'issued'
    CHECK (status IN ('issued', 'void')),
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE invoices IS 'Immutable GST-ready invoices generated on payment capture. Append-only.';
COMMENT ON COLUMN invoices.taxable_amount IS 'Pre-GST amount (the subscription base price charged)';
COMMENT ON COLUMN invoices.gst_rate       IS 'Applicable GST rate percentage (18% for SaaS in India)';
COMMENT ON COLUMN invoices.gst_amount     IS 'GST amount at applicable rate on the taxable_amount';
COMMENT ON COLUMN invoices.total_amount   IS 'Total amount inclusive of GST';

-- One invoice per payment (unique index is the idempotency guard)
CREATE UNIQUE INDEX idx_invoices_payment_unique ON invoices(payment_id);
CREATE INDEX idx_invoices_school             ON invoices(school_id, invoice_date DESC);
CREATE INDEX idx_invoices_subscription       ON invoices(subscription_id);

ALTER TABLE invoices ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all_invoices"  ON invoices
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_read_own_invoices"     ON invoices
  FOR SELECT USING (
    school_id = ((auth.jwt() -> 'app_metadata' ->> 'tenant_id'))::uuid
  );

-- Invoices are immutable once issued; no application-layer update or delete
CREATE POLICY "no_update_invoices"           ON invoices FOR UPDATE USING (false);
CREATE POLICY "no_delete_invoices"           ON invoices FOR DELETE USING (false);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. Invoice generation function (idempotent — safe to replay)
--    Called by webhook after payment.captured; also callable by retry handler.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION generate_invoice_for_payment(
  p_payment_id       UUID,
  p_billing_event_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_payment        RECORD;
  v_invoice_number TEXT;
  v_invoice_id     UUID;
  v_existing_id    UUID;
  v_taxable        DECIMAL(12,2);
  v_gst_amount     DECIMAL(12,2);
  v_gst_rate       CONSTANT DECIMAL(5,2) := 18.00;
BEGIN
  -- Idempotency guard: return existing invoice for this payment without re-inserting
  SELECT id INTO v_existing_id FROM invoices WHERE payment_id = p_payment_id;
  IF v_existing_id IS NOT NULL THEN
    RETURN jsonb_build_object('success', true, 'invoice_id', v_existing_id, 'reused', true);
  END IF;

  -- Fetch the confirmed payment — only issue invoices for captured payments
  SELECT id, school_id, subscription_id, amount
  INTO v_payment
  FROM payments
  WHERE id = p_payment_id AND status = 'success';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'Payment not found or not in success status');
  END IF;

  -- GST calculation (exclusive model):
  --   taxable_amount = the base price that was charged
  --   gst_amount     = taxable_amount * gst_rate / 100
  --   total_amount   = taxable_amount + gst_amount
  v_taxable    := v_payment.amount;
  v_gst_amount := ROUND(v_payment.amount * v_gst_rate / 100.0, 2);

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
    v_taxable + v_gst_amount
  )
  RETURNING id INTO v_invoice_id;

  RETURN jsonb_build_object(
    'success',        true,
    'invoice_id',     v_invoice_id,
    'invoice_number', v_invoice_number,
    'reused',         false
  );
END;
$$;

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. Helper: get school admin email for billing notifications
--    Minimal read-only cross-reference allowed by execution brief.
--    Queries auth.users + profiles for the primary school_admin; service-definer.
-- ═══════════════════════════════════════════════════════════════════════════

CREATE OR REPLACE FUNCTION get_school_admin_email(p_school_id UUID)
RETURNS TEXT
LANGUAGE sql
SECURITY DEFINER
STABLE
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
