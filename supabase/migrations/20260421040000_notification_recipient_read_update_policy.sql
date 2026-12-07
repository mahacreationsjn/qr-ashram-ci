CREATE POLICY own_notification_recipient_read_update ON public.notification_recipients
  FOR UPDATE TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = notification_recipients.recipient_profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_recipients.tenant_id
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = notification_recipients.recipient_profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_recipients.tenant_id
        AND p.deleted_at IS NULL
    )
  );
