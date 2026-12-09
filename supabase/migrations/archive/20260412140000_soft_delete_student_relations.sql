-- Migration: Soft-delete lifecycle for student relation tables
-- Date: 2026-04-12
-- Author: QR-Ashram hotfix
-- Reversible: no
-- Authority: Student management critical fixes

ALTER TABLE class_students
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

ALTER TABLE parent_student_links
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

COMMENT ON COLUMN class_students.deleted_at IS
  'Soft-delete timestamp for class assignment rows. Null means currently active assignment.';

COMMENT ON COLUMN parent_student_links.deleted_at IS
  'Soft-delete timestamp for parent-student relation rows. Null means currently active relation.';

-- Keep one active class assignment per student by retiring older active duplicates.
WITH ranked_class_links AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY tenant_id, student_profile_id
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM class_students
  WHERE deleted_at IS NULL
)
UPDATE class_students AS cs
SET deleted_at = now()
FROM ranked_class_links AS ranked
WHERE cs.id = ranked.id
  AND ranked.rn > 1
  AND cs.deleted_at IS NULL;

-- Keep one active parent-student pair by retiring duplicate active links.
WITH ranked_parent_links AS (
  SELECT
    id,
    row_number() OVER (
      PARTITION BY tenant_id, parent_profile_id, student_profile_id
      ORDER BY created_at DESC, id DESC
    ) AS rn
  FROM parent_student_links
  WHERE deleted_at IS NULL
)
UPDATE parent_student_links AS psl
SET deleted_at = now()
FROM ranked_parent_links AS ranked
WHERE psl.id = ranked.id
  AND ranked.rn > 1
  AND psl.deleted_at IS NULL;

ALTER TABLE class_students
  DROP CONSTRAINT IF EXISTS class_students_tenant_id_class_id_student_profile_id_academic_year_key;

CREATE UNIQUE INDEX IF NOT EXISTS uq_class_students_active_student
  ON class_students (tenant_id, student_profile_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_class_students_active_class
  ON class_students (tenant_id, class_id)
  WHERE deleted_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_parent_student_links_active_pair
  ON parent_student_links (tenant_id, parent_profile_id, student_profile_id)
  WHERE deleted_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_parent_links_active_student
  ON parent_student_links (tenant_id, student_profile_id)
  WHERE deleted_at IS NULL;

DROP POLICY IF EXISTS "tenant_isolation_select" ON class_students;
CREATE POLICY "tenant_isolation_select" ON class_students
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()) AND (deleted_at IS NULL));

DROP POLICY IF EXISTS "tenant_admin_update" ON class_students;
CREATE POLICY "tenant_admin_update" ON class_students
  FOR UPDATE
  USING (
    (tenant_id = requesting_tenant_id())
    AND (
      requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
    )
  )
  WITH CHECK (
    (tenant_id = requesting_tenant_id())
    AND (
      requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
    )
  );

-- Admin-level SELECT that includes soft-deleted rows (required so that UPDATE
-- WITH CHECK on the new row passes — the default tenant_isolation_select
-- filters by deleted_at IS NULL and would reject the updated row).
DROP POLICY IF EXISTS "tenant_admin_select" ON class_students;
CREATE POLICY "tenant_admin_select" ON class_students
  FOR SELECT
  USING (
    (tenant_id = requesting_tenant_id())
    AND (
      requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
    )
  );

DROP POLICY IF EXISTS "tenant_isolation_select" ON parent_student_links;
CREATE POLICY "tenant_isolation_select" ON parent_student_links
  FOR SELECT
  USING ((tenant_id = requesting_tenant_id()) AND (deleted_at IS NULL));

DROP POLICY IF EXISTS "tenant_admin_update" ON parent_student_links;
CREATE POLICY "tenant_admin_update" ON parent_student_links
  FOR UPDATE
  USING (
    (tenant_id = requesting_tenant_id())
    AND (
      requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
    )
  )
  WITH CHECK (
    (tenant_id = requesting_tenant_id())
    AND (
      requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
    )
  );

DROP POLICY IF EXISTS "tenant_admin_select" ON parent_student_links;
CREATE POLICY "tenant_admin_select" ON parent_student_links
  FOR SELECT
  USING (
    (tenant_id = requesting_tenant_id())
    AND (
      requesting_user_role() = ANY (ARRAY['school_admin'::text, 'platform_admin'::text])
    )
  );
