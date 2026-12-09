-- Add paid_amount column to fee_ledgers for tracking partial payments
-- This column was expected by the app code but missing from the original schema.
ALTER TABLE fee_ledgers
  ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(12,2) NOT NULL DEFAULT 0;
