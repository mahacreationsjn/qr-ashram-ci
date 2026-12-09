CREATE POLICY own_notification_event_select ON public.notification_events
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.notification_recipients nr
      JOIN public.profiles p
        ON p.id = nr.recipient_profile_id
       AND p.deleted_at IS NULL
      WHERE nr.notification_event_id = notification_events.id
        AND nr.tenant_id = notification_events.tenant_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_events.tenant_id
    )
  );
