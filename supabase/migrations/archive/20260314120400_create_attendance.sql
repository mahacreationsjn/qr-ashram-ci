-- Migration: Create attendance tables
-- Date: 2026-03-14
-- Author: QR-Ashram Phase 2
-- Reversible: yes
-- Authority: v1.0-capability-dossier.md §2.4

-- ═══ Attendance Status Types (global reference) ═══
CREATE TABLE attendance_status_types (
  id        SERIAL PRIMARY KEY,
  code      TEXT NOT NULL UNIQUE,
  label     TEXT NOT NULL,
  category  TEXT NOT NULL CHECK (category IN ('presence', 'absence', 'partial'))
);

INSERT INTO attendance_status_types (code, label, category) VALUES
  ('P', 'Present', 'presence'),
  ('A', 'Absent', 'absence'),
  ('L', 'Late', 'partial'),
  ('H', 'Half-Day', 'partial'),
  ('E', 'Excused', 'absence');

-- Status types are global — no tenant_id, no RLS
-- Read-only for all authenticated users

-- ═══ Attendance Sessions ═══
CREATE TABLE attendance_sessions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES schools(id),
  class_id      UUID NOT NULL,
  session_date  DATE NOT NULL,
  session_type  TEXT NOT NULL DEFAULT 'regular'
    CHECK (session_type IN ('regular', 'exam', 'event')),
  marked_by     UUID REFERENCES profiles(id),
  marked_at     TIMESTAMPTZ,
  status        TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'finalized')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id),
  UNIQUE (tenant_id, class_id, session_date, session_type)
);

CREATE INDEX idx_att_sessions_tenant ON attendance_sessions(tenant_id);
CREATE INDEX idx_att_sessions_tenant_created ON attendance_sessions(tenant_id, created_at DESC);
CREATE INDEX idx_att_sessions_class_date ON attendance_sessions(tenant_id, class_id, session_date);

ALTER TABLE attendance_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON attendance_sessions
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON attendance_sessions
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_teacher_insert" ON attendance_sessions
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('teacher', 'school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_teacher_update" ON attendance_sessions
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('teacher', 'school_admin', 'platform_admin')
  );

-- Composite unique for compound FK
ALTER TABLE attendance_sessions
  ADD CONSTRAINT att_sessions_tenant_id_unique UNIQUE (tenant_id, id);

CREATE TRIGGER trg_att_sessions_updated_at
  BEFORE UPDATE ON attendance_sessions
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

-- ═══ Attendance Records ═══
CREATE TABLE attendance_records (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES schools(id),
  session_id  UUID NOT NULL,
  student_id  UUID NOT NULL,
  status_id   INTEGER NOT NULL REFERENCES attendance_status_types(id),
  marked_by   UUID NOT NULL REFERENCES profiles(id),
  marked_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  remarks     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (tenant_id, session_id) REFERENCES attendance_sessions(tenant_id, id),
  FOREIGN KEY (tenant_id, student_id) REFERENCES profiles(tenant_id, id),
  UNIQUE (tenant_id, session_id, student_id)
);

CREATE INDEX idx_att_records_tenant ON attendance_records(tenant_id);
CREATE INDEX idx_att_records_session ON attendance_records(tenant_id, session_id);
CREATE INDEX idx_att_records_student ON attendance_records(tenant_id, student_id);

ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON attendance_records
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON attendance_records
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_teacher_insert" ON attendance_records
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('teacher', 'school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_teacher_update" ON attendance_records
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('teacher', 'school_admin', 'platform_admin')
  );

-- ═══ Attendance Logs (immutable audit trail) ═══
CREATE TABLE attendance_logs (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES schools(id),
  record_id       UUID NOT NULL REFERENCES attendance_records(id),
  previous_status INTEGER NOT NULL REFERENCES attendance_status_types(id),
  new_status      INTEGER NOT NULL REFERENCES attendance_status_types(id),
  changed_by      UUID NOT NULL REFERENCES profiles(id),
  changed_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_att_logs_tenant ON attendance_logs(tenant_id);
CREATE INDEX idx_att_logs_record ON attendance_logs(record_id);

ALTER TABLE attendance_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON attendance_logs
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

-- Audit logs: read-only for admins
CREATE POLICY "tenant_admin_select" ON attendance_logs
  FOR SELECT USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'teacher')
  );

-- INSERT only — no UPDATE, no DELETE
CREATE POLICY "tenant_teacher_insert" ON attendance_logs
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('teacher', 'school_admin', 'platform_admin')
  );

-- Block UPDATE and DELETE via restrictive policy
CREATE POLICY "no_update" ON attendance_logs
  FOR UPDATE USING (false);

CREATE POLICY "no_delete" ON attendance_logs
  FOR DELETE USING (false);
