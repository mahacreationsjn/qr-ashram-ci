-- Migration: Provision default classes during school onboarding
-- Date: 2026-03-25
-- Author: GitHub Copilot
-- Reversible: no
-- Authority: governance requirement for tenant onboarding baseline

ALTER TABLE schools
  ADD COLUMN IF NOT EXISTS school_type TEXT,
  ADD COLUMN IF NOT EXISTS board_affiliation TEXT;

CREATE OR REPLACE FUNCTION provision_default_classes_for_school()
RETURNS TRIGGER AS $$
DECLARE
  target_academic_year TEXT;
BEGIN
  target_academic_year := CASE
    WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 4 THEN
      format(
        '%s-%s',
        EXTRACT(YEAR FROM CURRENT_DATE)::INT,
        lpad(((EXTRACT(YEAR FROM CURRENT_DATE)::INT + 1) % 100)::TEXT, 2, '0')
      )
    ELSE
      format(
        '%s-%s',
        EXTRACT(YEAR FROM CURRENT_DATE)::INT - 1,
        lpad((EXTRACT(YEAR FROM CURRENT_DATE)::INT % 100)::TEXT, 2, '0')
      )
  END;

  INSERT INTO classes (tenant_id, name, section, academic_year)
  SELECT NEW.id, template.name, template.section, target_academic_year
  FROM (VALUES
    ('Nursery', 'A'),
    ('Nursery', 'B'),
    ('LKG', 'A'),
    ('LKG', 'B'),
    ('UKG', 'A'),
    ('UKG', 'B'),
    ('Class 1', 'A'),
    ('Class 1', 'B'),
    ('Class 2', 'A'),
    ('Class 2', 'B'),
    ('Class 3', 'A'),
    ('Class 3', 'B'),
    ('Class 4', 'A'),
    ('Class 4', 'B'),
    ('Class 5', 'A'),
    ('Class 5', 'B'),
    ('Class 6', 'A'),
    ('Class 6', 'B'),
    ('Class 7', 'A'),
    ('Class 7', 'B'),
    ('Class 8', 'A'),
    ('Class 8', 'B'),
    ('Class 9', 'A'),
    ('Class 9', 'B'),
    ('Class 10', 'A'),
    ('Class 10', 'B'),
    ('Class 11', 'A'),
    ('Class 11', 'B'),
    ('Class 12', 'A'),
    ('Class 12', 'B')
  ) AS template(name, section)
  ON CONFLICT (tenant_id, name, section, academic_year) DO NOTHING;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_provision_default_classes_for_school ON schools;

CREATE TRIGGER trg_provision_default_classes_for_school
  AFTER INSERT ON schools
  FOR EACH ROW
  EXECUTE FUNCTION provision_default_classes_for_school();

WITH schools_without_active_classes AS (
  SELECT schools.id AS tenant_id
  FROM schools
  WHERE schools.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM classes
      WHERE classes.tenant_id = schools.id
        AND classes.deleted_at IS NULL
    )
),
default_class_templates AS (
  SELECT *
  FROM (VALUES
    ('Nursery', 'A'),
    ('Nursery', 'B'),
    ('LKG', 'A'),
    ('LKG', 'B'),
    ('UKG', 'A'),
    ('UKG', 'B'),
    ('Class 1', 'A'),
    ('Class 1', 'B'),
    ('Class 2', 'A'),
    ('Class 2', 'B'),
    ('Class 3', 'A'),
    ('Class 3', 'B'),
    ('Class 4', 'A'),
    ('Class 4', 'B'),
    ('Class 5', 'A'),
    ('Class 5', 'B'),
    ('Class 6', 'A'),
    ('Class 6', 'B'),
    ('Class 7', 'A'),
    ('Class 7', 'B'),
    ('Class 8', 'A'),
    ('Class 8', 'B'),
    ('Class 9', 'A'),
    ('Class 9', 'B'),
    ('Class 10', 'A'),
    ('Class 10', 'B'),
    ('Class 11', 'A'),
    ('Class 11', 'B'),
    ('Class 12', 'A'),
    ('Class 12', 'B')
  ) AS templates(name, section)
),
target_academic_year AS (
  SELECT CASE
    WHEN EXTRACT(MONTH FROM CURRENT_DATE) >= 4 THEN
      format(
        '%s-%s',
        EXTRACT(YEAR FROM CURRENT_DATE)::INT,
        lpad(((EXTRACT(YEAR FROM CURRENT_DATE)::INT + 1) % 100)::TEXT, 2, '0')
      )
    ELSE
      format(
        '%s-%s',
        EXTRACT(YEAR FROM CURRENT_DATE)::INT - 1,
        lpad((EXTRACT(YEAR FROM CURRENT_DATE)::INT % 100)::TEXT, 2, '0')
      )
  END AS academic_year
)
INSERT INTO classes (tenant_id, name, section, academic_year)
SELECT schools_without_active_classes.tenant_id, default_class_templates.name, default_class_templates.section, target_academic_year.academic_year
FROM schools_without_active_classes
CROSS JOIN default_class_templates
CROSS JOIN target_academic_year
ON CONFLICT (tenant_id, name, section, academic_year) DO NOTHING;
