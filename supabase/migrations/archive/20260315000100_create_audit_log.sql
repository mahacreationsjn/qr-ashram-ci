-- Audit Log table
-- Records who did what, when, on which entity.
-- Populated by server actions via Pino or direct insert.

CREATE TABLE IF NOT EXISTS audit_log (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES schools(id),
  user_id       uuid NOT NULL,
  profile_id    uuid REFERENCES profiles(id),
  action        text NOT NULL,          -- e.g. 'registerStudent', 'recordPayment'
  entity_type   text,                   -- e.g. 'student', 'fee_ledger', 'attendance'
  entity_id     uuid,                   -- ID of the affected record
  metadata      jsonb DEFAULT '{}',     -- extra context (amount, old/new values, etc.)
  ip_address    inet,
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Index for dashboard queries
CREATE INDEX idx_audit_log_tenant_created
  ON audit_log (tenant_id, created_at DESC);

CREATE INDEX idx_audit_log_action
  ON audit_log (tenant_id, action);

-- RLS: tenants see only their own logs
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON audit_log
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_admin_select" ON audit_log
  FOR SELECT USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin')
  );

-- INSERT only — append-only audit trail
CREATE POLICY "tenant_insert" ON audit_log
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
  );

-- Block UPDATE and DELETE — immutable
CREATE POLICY "no_update" ON audit_log FOR UPDATE USING (false);
CREATE POLICY "no_delete" ON audit_log FOR DELETE USING (false);

COMMENT ON TABLE audit_log IS 'System-wide audit trail for all user actions';
