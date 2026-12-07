-- Migration: Backfill missing invoices for successful payments
-- Date: 2026-03-26
-- Scope: billing-only remediation for v1.1 validation findings
-- Safety: idempotent (inserts only when payment has no invoice)

INSERT INTO invoices (
  invoice_number,
  school_id,
  subscription_id,
  payment_id,
  billing_event_id,
  taxable_amount,
  gst_rate,
  gst_amount,
  total_amount,
  status
)
SELECT
  generate_invoice_number(),
  p.school_id,
  p.subscription_id,
  p.id,
  (
    SELECT be.id
    FROM billing_events be
    WHERE be.razorpay_order_id = p.razorpay_order_id
      AND be.event_type = 'payment.captured'
    ORDER BY be.created_at DESC
    LIMIT 1
  ) AS billing_event_id,
  p.amount AS taxable_amount,
  18.00 AS gst_rate,
  ROUND(p.amount * 18.00 / 100.0, 2) AS gst_amount,
  p.amount + ROUND(p.amount * 18.00 / 100.0, 2) AS total_amount,
  'issued' AS status
FROM payments p
LEFT JOIN invoices i ON i.payment_id = p.id
WHERE p.status = 'success'
  AND i.id IS NULL;
