-- Migration: enrollment status columns on student_extensions
-- Date: 2026-04-12
-- Scope: enrollment_status, enrollment_status_reason, enrollment_status_date

BEGIN;

ALTER TABLE student_extensions
  ADD COLUMN IF NOT EXISTS enrollment_status TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (enrollment_status IN ('ACTIVE', 'LEFT', 'SUSPENDED')),
  ADD COLUMN IF NOT EXISTS enrollment_status_reason TEXT,
  ADD COLUMN IF NOT EXISTS enrollment_status_date DATE;

COMMIT;
