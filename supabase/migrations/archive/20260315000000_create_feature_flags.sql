-- Feature Flags table
-- Simple per-tenant config table for gradual feature rollout.
-- Avoids external dependencies (no Unleash needed for now).

CREATE TABLE IF NOT EXISTS feature_flags (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES schools(id),
  flag_key      text NOT NULL,
  enabled       boolean NOT NULL DEFAULT false,
  description   text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE(tenant_id, flag_key)
);

-- RLS: tenants can only see their own flags
ALTER TABLE feature_flags ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON feature_flags
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON feature_flags
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_manage" ON feature_flags
  FOR ALL USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- Seed default flags for all existing tenants
INSERT INTO feature_flags (tenant_id, flag_key, enabled, description)
SELECT s.id, f.key, f.enabled, f.description
FROM schools s
CROSS JOIN (VALUES
  ('attendance_edit_after_lock', false, 'Allow editing attendance after session is finalized'),
  ('bulk_student_import',       false, 'Enable CSV bulk student import'),
  ('advanced_reports',          false, 'Enable advanced analytics reports'),
  ('fee_partial_refunds',       false, 'Allow partial fee refunds'),
  ('audit_dashboard',           true,  'Show audit log dashboard')
) AS f(key, enabled, description)
ON CONFLICT (tenant_id, flag_key) DO NOTHING;

COMMENT ON TABLE feature_flags IS 'Per-tenant feature flags for gradual rollout';
