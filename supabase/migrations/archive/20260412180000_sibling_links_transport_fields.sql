-- Migration: sibling_links table + transport columns on student_extensions
-- Date: 2026-04-12
-- Scope: sibling linking, transport (basic), previous_school already exists

BEGIN;

-- ─── 1. Transport columns on student_extensions ───

ALTER TABLE student_extensions
  ADD COLUMN IF NOT EXISTS transport_mode TEXT
    CHECK (transport_mode IS NULL OR transport_mode IN ('SCHOOL_BUS', 'PRIVATE', 'WALK', 'AUTO', 'OTHER')),
  ADD COLUMN IF NOT EXISTS transport_route TEXT,
  ADD COLUMN IF NOT EXISTS transport_pickup_point TEXT;

-- ─── 2. Sibling Links (symmetric, de-duplicated) ───

CREATE TABLE IF NOT EXISTS sibling_links (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES schools(id),
  student_a   UUID NOT NULL REFERENCES profiles(id),
  student_b   UUID NOT NULL REFERENCES profiles(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT sibling_links_no_self CHECK (student_a <> student_b),
  CONSTRAINT sibling_links_ordered CHECK (student_a < student_b),
  CONSTRAINT sibling_links_unique UNIQUE (tenant_id, student_a, student_b)
);

CREATE INDEX IF NOT EXISTS idx_sibling_links_tenant ON sibling_links(tenant_id);
CREATE INDEX IF NOT EXISTS idx_sibling_links_a ON sibling_links(student_a);
CREATE INDEX IF NOT EXISTS idx_sibling_links_b ON sibling_links(student_b);

-- ─── 3. RLS for sibling_links ───

ALTER TABLE sibling_links ENABLE ROW LEVEL SECURITY;

-- Grant table access to authenticated role
GRANT SELECT, INSERT, DELETE ON sibling_links TO authenticated;

-- Tenant isolation: users can only see siblings within their tenant
CREATE POLICY tenant_isolation_select ON sibling_links
  FOR SELECT TO authenticated
  USING (tenant_id = requesting_tenant_id());

-- Admin can insert sibling links
CREATE POLICY tenant_admin_insert ON sibling_links
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = requesting_tenant_id()
    AND requesting_user_role() IN ('school_admin', 'platform_admin')
  );

-- Admin can delete sibling links
CREATE POLICY tenant_admin_delete ON sibling_links
  FOR DELETE TO authenticated
  USING (
    tenant_id = requesting_tenant_id()
    AND requesting_user_role() IN ('school_admin', 'platform_admin')
  );

COMMIT;
