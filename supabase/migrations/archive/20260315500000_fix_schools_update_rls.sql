-- Fix: school_admin cannot UPDATE schools table (logo_path, settings, etc.)
-- The schools table only had a SELECT policy for tenant and an ALL policy for
-- platform_admin.  school_admin users could read their school but not update it,
-- which silently caused logo_path writes to be no-ops.

CREATE POLICY "tenant_admin_update"
  ON public.schools
  FOR UPDATE
  TO authenticated
  USING (
    id = requesting_tenant_id()
    AND requesting_user_role() = 'school_admin'
  )
  WITH CHECK (
    id = requesting_tenant_id()
    AND requesting_user_role() = 'school_admin'
  );
