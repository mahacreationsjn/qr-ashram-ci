CREATE TABLE public.notification_preferences (
  tenant_id uuid NOT NULL REFERENCES public.schools(id),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  event_type text NOT NULL,
  channel text NOT NULL,
  enabled boolean DEFAULT true NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT notification_preferences_event_type_check CHECK (
    event_type = ANY (
      ARRAY[
        'fee.created'::text,
        'fee.discount_applied'::text,
        'fee.installment_due'::text,
        'fee.installment_overdue'::text,
        'fee.payment_recorded'::text,
        'fee.payment_completed'::text,
        'communication.sent'::text
      ]
    )
  ),
  CONSTRAINT notification_preferences_channel_check CHECK (
    channel = ANY (ARRAY['push'::text, 'in_app'::text])
  ),
  CONSTRAINT notification_preferences_enabled_not_null CHECK (enabled IS NOT NULL),
  CONSTRAINT notification_preferences_unique UNIQUE (tenant_id, profile_id, event_type, channel)
);

COMMENT ON TABLE public.notification_preferences IS
  'Per-profile notification channel preferences. Delivery job creation consults this table before enqueueing push jobs.';

CREATE INDEX idx_notification_preferences_profile
  ON public.notification_preferences (tenant_id, profile_id, channel, event_type);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_admin_all ON public.notification_preferences
  USING (public.requesting_user_role() = 'platform_admin'::text)
  WITH CHECK (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY own_notification_preferences_select ON public.notification_preferences
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = notification_preferences.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_preferences.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE POLICY own_notification_preferences_insert ON public.notification_preferences
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = notification_preferences.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_preferences.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE POLICY own_notification_preferences_update ON public.notification_preferences
  FOR UPDATE TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = notification_preferences.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_preferences.tenant_id
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = notification_preferences.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = notification_preferences.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE OR REPLACE FUNCTION public.create_notification_fanout(
  p_tenant_id uuid,
  p_notification_event_id uuid,
  p_recipient_ids uuid[],
  p_route_target text
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_job_count integer := 0;
BEGIN
  WITH distinct_recipient_ids AS (
    SELECT DISTINCT recipient_id
    FROM unnest(COALESCE(p_recipient_ids, ARRAY[]::uuid[])) AS recipient_id
    WHERE recipient_id IS NOT NULL
  ), inserted_recipients AS (
    INSERT INTO public.notification_recipients (
      tenant_id,
      notification_event_id,
      recipient_profile_id,
      delivery_channel,
      inbox_status,
      route_target
    )
    SELECT
      p_tenant_id,
      p_notification_event_id,
      dri.recipient_id,
      channel.delivery_channel,
      'unread',
      NULLIF(p_route_target, '')
    FROM distinct_recipient_ids dri
    CROSS JOIN (
      VALUES ('in_app'::text), ('push'::text)
    ) AS channel(delivery_channel)
    RETURNING id, tenant_id, notification_event_id, recipient_profile_id, delivery_channel
  ), inserted_jobs AS (
    INSERT INTO public.notification_delivery_jobs (
      tenant_id,
      notification_recipient_id,
      channel,
      status,
      next_attempt_at
    )
    SELECT
      ir.tenant_id,
      ir.id,
      'push',
      'pending',
      now()
    FROM inserted_recipients ir
    JOIN public.notification_events ne
      ON ne.id = ir.notification_event_id
     AND ne.tenant_id = ir.tenant_id
    LEFT JOIN public.notification_preferences np
      ON np.tenant_id = ir.tenant_id
     AND np.profile_id = ir.recipient_profile_id
     AND np.event_type = ne.event_type
     AND np.channel = 'push'
    WHERE ir.delivery_channel = 'push'
      AND COALESCE(np.enabled, true)
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_job_count
  FROM inserted_jobs;

  RETURN v_job_count;
END;
$$;
