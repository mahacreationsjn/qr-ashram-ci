-- Migration: Create classes and assignment tables
-- Date: 2026-03-14
-- Author: QR-Ashram Phase 2
-- Reversible: yes
-- Authority: v1.0-capability-dossier.md §2.3

-- ═══ Classes ═══
CREATE TABLE classes (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES schools(id),
  name          TEXT NOT NULL,
  section       TEXT NOT NULL,
  academic_year TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ,
  UNIQUE (tenant_id, name, section, academic_year)
);

-- Composite unique for compound FK references
ALTER TABLE classes ADD CONSTRAINT classes_tenant_id_id_unique UNIQUE (tenant_id, id);

CREATE INDEX idx_classes_tenant ON classes(tenant_id);
CREATE INDEX idx_classes_tenant_created ON classes(tenant_id, created_at DESC);
CREATE INDEX idx_classes_tenant_year ON classes(tenant_id, academic_year);

ALTER TABLE classes ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON classes
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON classes
  FOR SELECT USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND deleted_at IS NULL
  );

CREATE POLICY "tenant_admin_insert" ON classes
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_admin_update" ON classes
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE TRIGGER trg_classes_updated_at
  BEFORE UPDATE ON classes
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();

-- ═══ Class Students ═══
CREATE TABLE class_students (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES schools(id),
  class_id            UUID NOT NULL,
  student_profile_id  UUID NOT NULL,
  academic_year       TEXT NOT NULL,
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id),
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES profiles(tenant_id, id),
  UNIQUE (tenant_id, class_id, student_profile_id, academic_year)
);

CREATE INDEX idx_class_students_tenant ON class_students(tenant_id);
CREATE INDEX idx_class_students_class ON class_students(tenant_id, class_id);
CREATE INDEX idx_class_students_student ON class_students(tenant_id, student_profile_id);

ALTER TABLE class_students ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON class_students
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON class_students
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON class_students
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- ═══ Class Teachers ═══
CREATE TABLE class_teachers (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES schools(id),
  class_id            UUID NOT NULL,
  teacher_profile_id  UUID NOT NULL,
  is_class_teacher    BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY (tenant_id, class_id) REFERENCES classes(tenant_id, id),
  FOREIGN KEY (tenant_id, teacher_profile_id) REFERENCES profiles(tenant_id, id),
  UNIQUE (tenant_id, class_id, teacher_profile_id)
);

CREATE INDEX idx_class_teachers_tenant ON class_teachers(tenant_id);
CREATE INDEX idx_class_teachers_class ON class_teachers(tenant_id, class_id);

ALTER TABLE class_teachers ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON class_teachers
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON class_teachers
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON class_teachers
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );
