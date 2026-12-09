-- Migration: Create staff and student extension tables
-- Date: 2026-03-14
-- Author: QR-Ashram Phase 2
-- Reversible: yes
-- Authority: v1.0-capability-dossier.md §2.2

-- ═══ Staff Extensions ═══
CREATE TABLE staff_extensions (
  profile_id    UUID PRIMARY KEY REFERENCES profiles(id),
  tenant_id     UUID NOT NULL REFERENCES schools(id),
  designation   TEXT,
  department    TEXT,
  joined_date   DATE,
  staff_role    TEXT NOT NULL CHECK (staff_role IN ('TEACHER', 'ADMIN', 'OPERATOR')),
  FOREIGN KEY (tenant_id, profile_id) REFERENCES profiles(tenant_id, id)
);

-- Create the composite unique needed for the FK above
ALTER TABLE profiles ADD CONSTRAINT profiles_tenant_id_id_unique UNIQUE (tenant_id, id);

-- Re-create the FK now that the unique constraint exists
ALTER TABLE staff_extensions DROP CONSTRAINT IF EXISTS staff_extensions_tenant_id_profile_id_fkey;
ALTER TABLE staff_extensions
  ADD CONSTRAINT staff_extensions_tenant_id_profile_id_fkey
  FOREIGN KEY (tenant_id, profile_id) REFERENCES profiles(tenant_id, id);

CREATE INDEX idx_staff_ext_tenant ON staff_extensions(tenant_id);

ALTER TABLE staff_extensions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON staff_extensions
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON staff_extensions
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON staff_extensions
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_admin_update" ON staff_extensions
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- ═══ Student Extensions ═══
CREATE TABLE student_extensions (
  profile_id      UUID PRIMARY KEY REFERENCES profiles(id),
  tenant_id       UUID NOT NULL REFERENCES schools(id),
  admission_number TEXT NOT NULL,
  roll_number     TEXT,
  gender          TEXT NOT NULL CHECK (gender IN ('MALE', 'FEMALE', 'OTHER')),
  dob             DATE,
  enrollment_date DATE,
  academic_year   TEXT NOT NULL,
  previous_school TEXT,
  UNIQUE (tenant_id, admission_number),
  FOREIGN KEY (tenant_id, profile_id) REFERENCES profiles(tenant_id, id)
);

CREATE INDEX idx_student_ext_tenant ON student_extensions(tenant_id);
CREATE INDEX idx_student_ext_admission ON student_extensions(tenant_id, admission_number);

ALTER TABLE student_extensions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON student_extensions
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON student_extensions
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON student_extensions
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_admin_update" ON student_extensions
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- ═══ Student Health Records ═══
CREATE TABLE student_health_records (
  student_profile_id  UUID PRIMARY KEY REFERENCES profiles(id),
  tenant_id           UUID NOT NULL REFERENCES schools(id),
  blood_group         TEXT,
  allergies           TEXT[] DEFAULT '{}',
  chronic_conditions  TEXT,
  medications         TEXT,
  special_instructions TEXT,
  alert_flag          BOOLEAN NOT NULL DEFAULT false,
  support_requirements TEXT,
  learning_accommodations TEXT,
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES profiles(tenant_id, id)
);

CREATE INDEX idx_health_tenant ON student_health_records(tenant_id);

ALTER TABLE student_health_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON student_health_records
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

-- Health records: restricted to admin + authorized staff
CREATE POLICY "tenant_admin_select" ON student_health_records
  FOR SELECT USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'teacher')
  );

CREATE POLICY "tenant_admin_insert" ON student_health_records
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_admin_update" ON student_health_records
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- ═══ Parent-Student Links ═══
CREATE TABLE parent_student_links (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES schools(id),
  parent_profile_id   UUID NOT NULL,
  student_profile_id  UUID NOT NULL,
  relation            TEXT NOT NULL CHECK (relation IN ('FATHER', 'MOTHER', 'GUARDIAN')),
  is_emergency_contact BOOLEAN NOT NULL DEFAULT false,
  FOREIGN KEY (tenant_id, parent_profile_id) REFERENCES profiles(tenant_id, id),
  FOREIGN KEY (tenant_id, student_profile_id) REFERENCES profiles(tenant_id, id)
);

CREATE INDEX idx_parent_links_tenant ON parent_student_links(tenant_id);
CREATE INDEX idx_parent_links_student ON parent_student_links(tenant_id, student_profile_id);
CREATE INDEX idx_parent_links_parent ON parent_student_links(tenant_id, parent_profile_id);

ALTER TABLE parent_student_links ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON parent_student_links
  FOR ALL USING ((auth.jwt() ->> 'role') = 'platform_admin');

CREATE POLICY "tenant_isolation_select" ON parent_student_links
  FOR SELECT USING (tenant_id = (auth.jwt() ->> 'tenant_id')::uuid);

CREATE POLICY "tenant_admin_insert" ON parent_student_links
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );
