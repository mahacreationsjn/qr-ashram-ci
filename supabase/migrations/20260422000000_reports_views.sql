-- Migration: Reports System Views (Read-Model Only)
-- Date: 2026-04-22
-- Purpose: Create SQL views for CCS-aligned reporting
-- Design: READ-ONLY derived from persisted data ONLY (no computation in API)

BEGIN;

-- ============================================================================
-- 1. FINANCIAL SUMMARY VIEW
-- ============================================================================
-- Aggregated financial data per tenant
-- Principles:
--   - SUM of final_amount (base amount after discounts applied)
--   - SUM of collected_amount (actual payments received)
--   - Outstanding = final_amount - collected_amount
--   - Derived entirely from fee_ledgers and fee_discounts (persisted data only)

CREATE OR REPLACE VIEW public.financial_summary_view AS
-- Discount aggregates are pre-summed per ledger to avoid row-multiplication
-- when a ledger has multiple fee_discounts rows.
SELECT
  fl.tenant_id,
  COUNT(fl.id) AS total_fees,
  COALESCE(SUM(fl.amount), 0::numeric) AS total_base_amount,
  COALESCE(SUM(fl.paid_amount), 0::numeric) AS total_collected,
  COALESCE(SUM(fl.amount) - SUM(fl.paid_amount), 0::numeric) AS total_outstanding,
  COALESCE(SUM(fd_agg.fixed_discounts), 0::numeric) AS total_fixed_discounts,
  COALESCE(SUM(fd_agg.pct_discounts), 0::numeric) AS total_percentage_discounts
FROM public.fee_ledgers fl
LEFT JOIN LATERAL (
  SELECT
    COALESCE(SUM(CASE WHEN fd.discount_type = 'fixed' THEN fd.discount_value ELSE 0 END), 0::numeric) AS fixed_discounts,
    COALESCE(SUM(CASE WHEN fd.discount_type = 'percentage' THEN (fl.amount * fd.discount_value / 100::numeric) ELSE 0 END), 0::numeric) AS pct_discounts
  FROM public.fee_discounts fd
  WHERE fd.ledger_id = fl.id
) fd_agg ON true
GROUP BY fl.tenant_id;

COMMENT ON VIEW public.financial_summary_view IS
'Read-model aggregating financial data per tenant. Derived entirely from persisted fee_ledgers and fee_discounts. No computation in API layer. Used by GET /reports/summary.';

-- ============================================================================
-- 2. INSTALLMENT STATUS VIEW
-- ============================================================================
-- Per-installment status with parent fee context
-- Principles:
--   - Status derives from fee_installments table
--   - Includes ledger/student context for filtering
--   - Sorted by due_date for reporting

CREATE OR REPLACE VIEW public.installment_status_view AS
SELECT
  fi.id AS installment_id,
  fi.ledger_id,
  fl.tenant_id,
  fl.student_id,
  fi.sequence,
  fi.due_date,
  fi.amount,
  fi.paid_amount,
  fi.status,
  (fi.amount - fi.paid_amount) AS outstanding_amount,
  fi.created_at,
  CASE
    WHEN fi.status = 'paid' THEN 'paid'
    WHEN fi.status = 'partial' THEN 'partial'
    WHEN fi.due_date::date < now()::date AND fi.status IN ('pending', 'partial') THEN 'overdue'
    WHEN fi.status = 'pending' THEN 'due'
    ELSE fi.status
  END AS computed_status
FROM public.fee_installments fi
JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
ORDER BY fi.due_date ASC;

COMMENT ON VIEW public.installment_status_view IS
'Read-model tracking installment status per ledger. Includes computed status for due/overdue distinction. No computation in API layer. Used by GET /reports/installments.';

-- ============================================================================
-- 3. STUDENT LEDGER VIEW
-- ============================================================================
-- Per-student financial rollup with all fee/installment/payment context
-- Principles:
--   - Single row per student per tenant
--   - Aggregates fees, installments, transactions, and allocations
--   - Serves as audit backbone for student financial state
--   - All computations in SQL (not API)

-- Each dimension is aggregated independently to avoid join-multiplication
-- when a ledger has multiple installments, transactions, and/or allocations.
CREATE OR REPLACE VIEW public.student_ledger_view AS
WITH fee_agg AS (
  SELECT
    fl.student_id,
    fl.tenant_id,
    COUNT(*) AS fee_count,
    COALESCE(SUM(fl.amount), 0::numeric) AS total_fee_amount,
    COALESCE(SUM(fl.paid_amount), 0::numeric) AS total_paid_amount,
    COALESCE(SUM(fl.amount - fl.paid_amount), 0::numeric) AS total_outstanding,
    MAX(fl.updated_at) AS last_fee_update
  FROM public.fee_ledgers fl
  GROUP BY fl.student_id, fl.tenant_id
),
installment_agg AS (
  SELECT
    fl.student_id,
    fl.tenant_id,
    COUNT(*) AS installment_count,
    COALESCE(SUM(CASE WHEN fi.status = 'paid' THEN fi.amount ELSE 0 END), 0::numeric) AS paid_installments_amount,
    COALESCE(SUM(CASE WHEN fi.status IN ('pending', 'partial', 'overdue') THEN fi.amount - fi.paid_amount ELSE 0 END), 0::numeric) AS outstanding_installments_amount
  FROM public.fee_installments fi
  JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
  GROUP BY fl.student_id, fl.tenant_id
),
transaction_agg AS (
  SELECT
    fl.student_id,
    fl.tenant_id,
    COALESCE(SUM(ft.amount) FILTER (WHERE ft.transaction_type = 'payment'), 0::numeric) AS total_payments,
    COALESCE(SUM(ft.amount) FILTER (WHERE ft.transaction_type = 'refund'), 0::numeric) AS total_refunds,
    COUNT(*) AS transaction_count,
    MAX(ft.created_at) AS last_transaction_date
  FROM public.fee_transactions ft
  JOIN public.fee_ledgers fl ON fl.id = ft.ledger_id
  GROUP BY fl.student_id, fl.tenant_id
),
allocation_agg AS (
  SELECT
    fl.student_id,
    fl.tenant_id,
    COUNT(*) AS allocation_count
  FROM public.fee_installment_allocations fia
  JOIN public.fee_transactions ft ON ft.id = fia.transaction_id
  JOIN public.fee_ledgers fl ON fl.id = ft.ledger_id
  GROUP BY fl.student_id, fl.tenant_id
)
SELECT
  p.id AS student_id,
  p.tenant_id,
  p.full_name,
  p.first_name,
  p.last_name,
  COALESCE(fa.fee_count, 0) AS fee_count,
  COALESCE(fa.total_fee_amount, 0::numeric) AS total_fee_amount,
  COALESCE(fa.total_paid_amount, 0::numeric) AS total_paid_amount,
  COALESCE(fa.total_outstanding, 0::numeric) AS total_outstanding,
  COALESCE(ia.installment_count, 0) AS installment_count,
  COALESCE(ia.paid_installments_amount, 0::numeric) AS paid_installments_amount,
  COALESCE(ia.outstanding_installments_amount, 0::numeric) AS outstanding_installments_amount,
  COALESCE(ta.total_payments, 0::numeric) AS total_payments,
  COALESCE(ta.total_refunds, 0::numeric) AS total_refunds,
  COALESCE(ta.transaction_count, 0) AS transaction_count,
  COALESCE(aa.allocation_count, 0) AS allocation_count,
  fa.last_fee_update,
  ta.last_transaction_date
FROM public.profiles p
LEFT JOIN fee_agg fa ON fa.student_id = p.id AND fa.tenant_id = p.tenant_id
LEFT JOIN installment_agg ia ON ia.student_id = p.id AND ia.tenant_id = p.tenant_id
LEFT JOIN transaction_agg ta ON ta.student_id = p.id AND ta.tenant_id = p.tenant_id
LEFT JOIN allocation_agg aa ON aa.student_id = p.id AND aa.tenant_id = p.tenant_id
WHERE p.role = 'student';

COMMENT ON VIEW public.student_ledger_view IS
'Read-model providing comprehensive student financial state. Single row per student with aggregates across all layers: fees, installments, allocations, and transactions. Serves as audit backbone for student financial history and balance. No computation in API layer. Used by GET /reports/student-ledger?studentId=.';

-- ============================================================================
-- 4. DAILY COLLECTION VIEW
-- ============================================================================
-- Per-day transaction aggregates
-- Principles:
--   - Grouped by calendar date (DATE part of created_at)
--   - Sums total amount and counts transactions
--   - Breakdown by payment method for future extensibility
--   - Derived entirely from fee_transactions (persisted append-only ledger)

CREATE OR REPLACE VIEW public.daily_collection_view AS
SELECT
  DATE(ft.created_at) AS collection_date,
  ft.tenant_id,
  ft.payment_method,
  COUNT(*) AS transaction_count,
  COALESCE(SUM(ft.amount) FILTER (WHERE ft.transaction_type = 'payment'), 0::numeric) AS total_collected,
  COALESCE(SUM(ft.amount) FILTER (WHERE ft.transaction_type = 'refund'), 0::numeric) AS total_refunded,
  COALESCE(SUM(ft.amount) FILTER (WHERE ft.transaction_type = 'payment') - SUM(ft.amount) FILTER (WHERE ft.transaction_type = 'refund'), 0::numeric) AS net_collected
FROM public.fee_transactions ft
GROUP BY DATE(ft.created_at), ft.tenant_id, ft.payment_method
ORDER BY collection_date DESC, ft.tenant_id, ft.payment_method;

COMMENT ON VIEW public.daily_collection_view IS
'Read-model tracking daily collection aggregates by payment method. Derived entirely from persisted fee_transactions. No computation in API layer. Used by GET /reports/daily-collection.';

-- Note: PostgreSQL RLS cannot be applied to standard VIEWs.
-- Tenant isolation for these views is enforced at three layers:
--   1. RBAC check in the API handler (checkAccessFromRequest) rejects unauthenticated/unauthorized requests.
--   2. Every query filters by tenant_id derived from the authenticated session context.
--   3. Underlying tables (fee_ledgers, profiles, etc.) carry their own RLS policies.

COMMIT;
