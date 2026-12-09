-- Migration: Storage buckets + student_documents table
-- Date: 2026-03-15
-- Purpose: Identity Expansion — profile pictures, certificates, school assets
-- Authority: v1.0-platform-spine.md §Phase 3.1

BEGIN;

-- ═══ 1. Student Documents Table ═══

CREATE TABLE IF NOT EXISTS public.student_documents (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     uuid NOT NULL REFERENCES schools(id),
  student_id    uuid NOT NULL REFERENCES profiles(id),
  document_type text NOT NULL,
  file_url      text NOT NULL,
  file_name     text NOT NULL,
  file_size     integer,
  uploaded_by   uuid NOT NULL REFERENCES profiles(id),
  uploaded_at   timestamptz NOT NULL DEFAULT now(),
  created_at    timestamptz NOT NULL DEFAULT now(),

  CONSTRAINT student_documents_type_check CHECK (
    document_type = ANY (ARRAY[
      'marksheet', 'transfer_certificate', 'birth_certificate',
      'id_proof', 'medical_certificate', 'other'
    ])
  )
);

CREATE INDEX IF NOT EXISTS idx_student_documents_student
  ON student_documents(tenant_id, student_id);

ALTER TABLE student_documents ENABLE ROW LEVEL SECURITY;

-- Platform admin full access
DROP POLICY IF EXISTS "platform_admin_all" ON student_documents;
CREATE POLICY "platform_admin_all" ON student_documents
  FOR ALL USING (requesting_user_role() = 'platform_admin');

-- Tenant read own
DROP POLICY IF EXISTS "tenant_read_own" ON student_documents;
CREATE POLICY "tenant_read_own" ON student_documents
  FOR SELECT USING (
    tenant_id = requesting_tenant_id()
    AND requesting_user_role() IN ('school_admin', 'teacher')
  );

-- Tenant insert own
DROP POLICY IF EXISTS "tenant_insert_own" ON student_documents;
CREATE POLICY "tenant_insert_own" ON student_documents
  FOR INSERT WITH CHECK (
    tenant_id = requesting_tenant_id()
    AND requesting_user_role() IN ('school_admin', 'teacher')
  );

-- Tenant delete own (admin only)
DROP POLICY IF EXISTS "tenant_delete_own" ON student_documents;
CREATE POLICY "tenant_delete_own" ON student_documents
  FOR DELETE USING (
    tenant_id = requesting_tenant_id()
    AND requesting_user_role() = 'school_admin'
  );

-- ═══ 2. Storage Buckets ═══
-- Supabase Storage buckets are managed via the storage schema.

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES
  ('profile-images', 'profile-images', false, 2097152,   -- 2 MB
    ARRAY['image/jpeg', 'image/png', 'image/webp']),
  ('certificates',   'certificates',   false, 10485760,  -- 10 MB
    ARRAY['application/pdf', 'image/jpeg', 'image/png']),
  ('school-assets',  'school-assets',  false, 5242880,   -- 5 MB
    ARRAY['image/jpeg', 'image/png', 'image/svg+xml', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

-- ═══ 3. Storage RLS Policies ═══
-- Path convention: {bucket}/{tenant_id}/...

-- Profile images: tenant-scoped upload/read
DROP POLICY IF EXISTS "profile_images_tenant_read" ON storage.objects;
CREATE POLICY "profile_images_tenant_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'profile-images'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
  );

DROP POLICY IF EXISTS "profile_images_tenant_insert" ON storage.objects;
CREATE POLICY "profile_images_tenant_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'profile-images'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() IN ('school_admin', 'teacher', 'staff')
  );

DROP POLICY IF EXISTS "profile_images_tenant_update" ON storage.objects;
CREATE POLICY "profile_images_tenant_update" ON storage.objects
  FOR UPDATE USING (
    bucket_id = 'profile-images'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() IN ('school_admin', 'teacher', 'staff')
  );

DROP POLICY IF EXISTS "profile_images_tenant_delete" ON storage.objects;
CREATE POLICY "profile_images_tenant_delete" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'profile-images'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() IN ('school_admin')
  );

-- Certificates: tenant-scoped
DROP POLICY IF EXISTS "certificates_tenant_read" ON storage.objects;
CREATE POLICY "certificates_tenant_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'certificates'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
  );

DROP POLICY IF EXISTS "certificates_tenant_insert" ON storage.objects;
CREATE POLICY "certificates_tenant_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'certificates'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() IN ('school_admin', 'teacher')
  );

DROP POLICY IF EXISTS "certificates_tenant_delete" ON storage.objects;
CREATE POLICY "certificates_tenant_delete" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'certificates'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() = 'school_admin'
  );

-- School assets: tenant-scoped (admin only for writes)
DROP POLICY IF EXISTS "school_assets_tenant_read" ON storage.objects;
CREATE POLICY "school_assets_tenant_read" ON storage.objects
  FOR SELECT USING (
    bucket_id = 'school-assets'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
  );

DROP POLICY IF EXISTS "school_assets_tenant_insert" ON storage.objects;
CREATE POLICY "school_assets_tenant_insert" ON storage.objects
  FOR INSERT WITH CHECK (
    bucket_id = 'school-assets'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() = 'school_admin'
  );

DROP POLICY IF EXISTS "school_assets_tenant_delete" ON storage.objects;
CREATE POLICY "school_assets_tenant_delete" ON storage.objects
  FOR DELETE USING (
    bucket_id = 'school-assets'
    AND (storage.foldername(name))[1] = requesting_tenant_id()::text
    AND requesting_user_role() = 'school_admin'
  );

COMMIT;
