-- Migration: Create profiles table (central identity)
-- Date: 2026-03-14
-- Author: QR-Ashram Phase 2
-- Reversible: yes
-- Authority: v1.0-capability-dossier.md §2.2

-- ═══ Profiles (all actors) ═══
CREATE TABLE profiles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     UUID NOT NULL REFERENCES schools(id),
  user_id       UUID UNIQUE REFERENCES auth.users(id),
  full_name     TEXT NOT NULL,
  first_name    TEXT NOT NULL,
  last_name     TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN (
    'school_admin', 'teacher', 'staff', 'parent', 'student'
  )),
  qr_hash       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'ACTIVE'
    CHECK (status IN ('ACTIVE', 'INACTIVE')),
  contact_phone TEXT,
  contact_email TEXT,
  photo_path    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ,
  UNIQUE (tenant_id, qr_hash)
);

-- Indexes
CREATE INDEX idx_profiles_tenant ON profiles(tenant_id);
CREATE INDEX idx_profiles_tenant_created ON profiles(tenant_id, created_at DESC);
CREATE INDEX idx_profiles_tenant_role ON profiles(tenant_id, role);
CREATE INDEX idx_profiles_qr_hash ON profiles(tenant_id, qr_hash);
CREATE INDEX idx_profiles_user_id ON profiles(user_id);

-- RLS
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "platform_admin_all" ON profiles
  FOR ALL USING (
    (auth.jwt() ->> 'role') = 'platform_admin'
  );

CREATE POLICY "tenant_isolation_select" ON profiles
  FOR SELECT USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND deleted_at IS NULL
  );

CREATE POLICY "tenant_admin_insert" ON profiles
  FOR INSERT WITH CHECK (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

CREATE POLICY "tenant_admin_update" ON profiles
  FOR UPDATE USING (
    tenant_id = (auth.jwt() ->> 'tenant_id')::uuid
    AND (auth.jwt() ->> 'role') IN ('school_admin', 'platform_admin')
  );

-- ═══ QR Hash generation helper ═══
CREATE OR REPLACE FUNCTION generate_qr_hash(prefix TEXT)
RETURNS TEXT AS $$
DECLARE
  chars TEXT := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  result TEXT := '';
  i INT;
BEGIN
  FOR i IN 1..4 LOOP
    result := result || substr(chars, floor(random() * length(chars) + 1)::int, 1);
  END LOOP;
  RETURN 'QR-' || prefix || '-' || result;
END;
$$ LANGUAGE plpgsql;

-- ═══ Auto-generate qr_hash on insert ═══
CREATE OR REPLACE FUNCTION set_profile_qr_hash()
RETURNS TRIGGER AS $$
DECLARE
  prefix TEXT;
  attempts INT := 0;
  new_hash TEXT;
BEGIN
  IF NEW.qr_hash IS NOT NULL AND NEW.qr_hash != '' THEN
    RETURN NEW;
  END IF;

  prefix := CASE NEW.role
    WHEN 'student' THEN 'STD'
    WHEN 'teacher' THEN 'TCH'
    WHEN 'school_admin' THEN 'ADM'
    WHEN 'staff' THEN 'OPR'
    WHEN 'parent' THEN 'PAR'
    ELSE 'UNK'
  END;

  LOOP
    new_hash := generate_qr_hash(prefix);
    -- Check uniqueness within tenant
    IF NOT EXISTS (
      SELECT 1 FROM profiles WHERE tenant_id = NEW.tenant_id AND qr_hash = new_hash
    ) THEN
      NEW.qr_hash := new_hash;
      RETURN NEW;
    END IF;
    attempts := attempts + 1;
    IF attempts > 100 THEN
      RAISE EXCEPTION 'Could not generate unique qr_hash after 100 attempts';
    END IF;
  END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profile_qr_hash
  BEFORE INSERT ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION set_profile_qr_hash();

-- ═══ Auto-update updated_at ═══
CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON profiles
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at();
