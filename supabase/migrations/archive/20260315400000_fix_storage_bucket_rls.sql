-- Migration: Fix storage.buckets RLS — add SELECT policy
-- Date: 2026-03-15
-- Root cause: storage.buckets has RLS enabled but zero policies,
--   so the Supabase Storage API cannot discover buckets for any
--   authenticated user. All upload/download operations fail with
--   "bucket not found" or similar errors.

BEGIN;

-- Allow authenticated users to see the three app buckets.
-- This is required for the Supabase Storage JS client to resolve
-- bucket metadata (file_size_limit, allowed_mime_types) before upload.
CREATE POLICY "authenticated_read_buckets"
  ON storage.buckets
  FOR SELECT
  TO authenticated
  USING (
    name IN ('profile-images', 'certificates', 'school-assets')
  );

COMMIT;
