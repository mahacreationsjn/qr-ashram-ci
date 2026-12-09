-- Migration: Create schools (tenants) table
-- Date: 2026-03-14
-- Author: QR-Ashram Phase 2
-- Reversible: yes
-- Authority: v1.0-capability-dossier.md §2.1

-- ═══ Enable required extensions ═══
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ═══ Schools (Tenant boundary) ═══
CREATE TABLE schools (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name          TEXT NOT NULL,
  slug          TEXT NOT NULL UNIQUE,
  address       TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  logo_path     TEXT,
  subscription_status TEXT NOT NULL DEFAULT 'trial'
    CHECK (subscription_status IN ('trial', 'active', 'suspended', 'cancelled')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ
);

-- Indexes
CREATE INDEX idx_schools_slug ON schools(slug);

-- RLS
ALTER TABLE schools ENABLE ROW LEVEL SECURITY;

-- Platform admin can see all schools
CREATE POLICY "platform_admin_all" ON schools
  FOR ALL USING (
    (auth.jwt() ->> 'role') = 'platform_admin'
  );

-- Authenticated users can see their own school
CREATE POLICY "tenant_read_own" ON schools
  FOR SELECT USING (
    id = (auth.jwt() ->> 'tenant_id')::uuid
  );
