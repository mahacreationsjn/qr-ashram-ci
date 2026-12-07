-- Notification foundation: append-only event store, inbox fan-out, delivery outbox,
-- and tenant-safe push device token registry.

CREATE TABLE public.notification_events (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.schools(id),
  source_domain text NOT NULL,
  source_action text NOT NULL,
  source_entity_type text NOT NULL,
  source_entity_id text NOT NULL,
  source_record_type text NOT NULL,
  source_record_id text NOT NULL,
  actor_profile_id uuid REFERENCES public.profiles(id),
  event_type text NOT NULL,
  event_version integer DEFAULT 1 NOT NULL,
  dedupe_key text NOT NULL,
  payload jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT notification_events_event_type_check CHECK (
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
  CONSTRAINT notification_events_event_version_check CHECK (event_version > 0),
  CONSTRAINT notification_events_dedupe_key_nonempty CHECK (char_length(btrim(dedupe_key)) > 0),
  CONSTRAINT notification_events_pkey PRIMARY KEY (id),
  CONSTRAINT notification_events_tenant_dedupe_key_key UNIQUE (tenant_id, dedupe_key)
);

COMMENT ON TABLE public.notification_events IS
  'Append-only notification event log. Rows are created only inside canonical RPC transactions together with the committed source mutation.';

CREATE TABLE public.notification_recipients (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.schools(id),
  notification_event_id uuid NOT NULL REFERENCES public.notification_events(id) ON DELETE CASCADE,
  recipient_profile_id uuid NOT NULL REFERENCES public.profiles(id),
  delivery_channel text NOT NULL,
  inbox_status text DEFAULT 'unread'::text NOT NULL,
  route_target text,
  delivered_at timestamp with time zone,
  read_at timestamp with time zone,
  dismissed_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT notification_recipients_delivery_channel_check CHECK (
    delivery_channel = ANY (ARRAY['push'::text, 'in_app'::text])
  ),
  CONSTRAINT notification_recipients_inbox_status_check CHECK (
    inbox_status = ANY (ARRAY['unread'::text, 'read'::text, 'dismissed'::text])
  ),
  CONSTRAINT notification_recipients_pkey PRIMARY KEY (id),
  CONSTRAINT notification_recipients_unique_recipient_channel UNIQUE (
    notification_event_id,
    recipient_profile_id,
    delivery_channel
  )
);

COMMENT ON TABLE public.notification_recipients IS
  'Committed inbox fan-out for notification events. Read-state may change downstream; source domain truth must not.';

CREATE TABLE public.notification_delivery_jobs (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.schools(id),
  notification_recipient_id uuid NOT NULL REFERENCES public.notification_recipients(id) ON DELETE CASCADE,
  channel text NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  attempt_count integer DEFAULT 0 NOT NULL,
  next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
  claimed_at timestamp with time zone,
  sent_at timestamp with time zone,
  dead_lettered_at timestamp with time zone,
  provider_message_id text,
  last_error_code text,
  last_error_message text,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT notification_delivery_jobs_attempt_count_check CHECK (attempt_count >= 0),
  CONSTRAINT notification_delivery_jobs_channel_check CHECK (
    channel = ANY (ARRAY['push'::text])
  ),
  CONSTRAINT notification_delivery_jobs_status_check CHECK (
    status = ANY (ARRAY['pending'::text, 'processing'::text, 'sent'::text, 'retrying'::text, 'dead_letter'::text])
  ),
  CONSTRAINT notification_delivery_jobs_pkey PRIMARY KEY (id),
  CONSTRAINT notification_delivery_jobs_unique_recipient_channel UNIQUE (
    notification_recipient_id,
    channel
  )
);

COMMENT ON TABLE public.notification_delivery_jobs IS
  'Notification outbox and retry queue. Worker updates are limited to delivery state only.';

CREATE TABLE public.push_device_tokens (
  id uuid DEFAULT gen_random_uuid() NOT NULL,
  tenant_id uuid NOT NULL REFERENCES public.schools(id),
  profile_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  platform text NOT NULL,
  fcm_token text NOT NULL,
  permission_state text NOT NULL,
  metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
  last_seen_at timestamp with time zone DEFAULT now() NOT NULL,
  stale_at timestamp with time zone,
  revoked_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT push_device_tokens_device_id_nonempty CHECK (char_length(btrim(device_id)) > 0),
  CONSTRAINT push_device_tokens_fcm_token_nonempty CHECK (char_length(btrim(fcm_token)) > 0),
  CONSTRAINT push_device_tokens_permission_state_check CHECK (
    permission_state = ANY (ARRAY['granted'::text, 'denied'::text, 'provisional'::text, 'not_determined'::text])
  ),
  CONSTRAINT push_device_tokens_platform_check CHECK (
    platform = ANY (ARRAY['android'::text, 'ios'::text, 'macos'::text, 'linux'::text, 'windows'::text, 'web'::text, 'unknown'::text])
  ),
  CONSTRAINT push_device_tokens_pkey PRIMARY KEY (id),
  CONSTRAINT push_device_tokens_tenant_profile_device_key UNIQUE (tenant_id, profile_id, device_id)
);

COMMENT ON TABLE public.push_device_tokens IS
  'Tenant-safe device token registry for token-targeted mobile push delivery.';

CREATE OR REPLACE FUNCTION public.enforce_push_device_token_tenant_match()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_profile_tenant uuid;
BEGIN
  SELECT p.tenant_id
  INTO v_profile_tenant
  FROM public.profiles p
  WHERE p.id = NEW.profile_id
    AND p.deleted_at IS NULL;

  IF v_profile_tenant IS NULL THEN
    RAISE EXCEPTION 'Profile not found for push device token registration'
      USING ERRCODE = '23503';
  END IF;

  IF v_profile_tenant <> NEW.tenant_id THEN
    RAISE EXCEPTION 'push_device_tokens tenant_id must match profile tenant_id'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$$;

CREATE INDEX idx_notification_events_tenant_created
  ON public.notification_events (tenant_id, created_at DESC);

CREATE INDEX idx_notification_events_type_created
  ON public.notification_events (event_type, created_at DESC);

CREATE INDEX idx_notification_recipients_profile_status_created
  ON public.notification_recipients (recipient_profile_id, inbox_status, created_at DESC);

CREATE INDEX idx_notification_delivery_jobs_status_retry
  ON public.notification_delivery_jobs (status, next_attempt_at ASC);

CREATE INDEX idx_push_device_tokens_profile_active
  ON public.push_device_tokens (tenant_id, profile_id, revoked_at, last_seen_at DESC);

CREATE INDEX idx_push_device_tokens_fcm_token
  ON public.push_device_tokens (fcm_token);

ALTER TABLE public.notification_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_delivery_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_device_tokens ENABLE ROW LEVEL SECURITY;

CREATE POLICY platform_admin_all ON public.notification_events
  USING (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY platform_admin_all ON public.notification_recipients
  USING (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY platform_admin_all ON public.notification_delivery_jobs
  USING (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY platform_admin_all ON public.push_device_tokens
  USING (public.requesting_user_role() = 'platform_admin'::text);

CREATE POLICY own_notification_recipient_select ON public.notification_recipients
  FOR SELECT TO authenticated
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
  );

CREATE POLICY own_push_device_token_select ON public.push_device_tokens
  FOR SELECT TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = push_device_tokens.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = push_device_tokens.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE POLICY own_push_device_token_insert ON public.push_device_tokens
  FOR INSERT TO authenticated
  WITH CHECK (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = push_device_tokens.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = push_device_tokens.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE POLICY own_push_device_token_update ON public.push_device_tokens
  FOR UPDATE TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = push_device_tokens.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = push_device_tokens.tenant_id
        AND p.deleted_at IS NULL
    )
  )
  WITH CHECK (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = push_device_tokens.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = push_device_tokens.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE POLICY own_push_device_token_delete ON public.push_device_tokens
  FOR DELETE TO authenticated
  USING (
    tenant_id = public.requesting_tenant_id()
    AND EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = push_device_tokens.profile_id
        AND p.user_id = auth.uid()
        AND p.tenant_id = push_device_tokens.tenant_id
        AND p.deleted_at IS NULL
    )
  );

CREATE TRIGGER trg_notification_recipients_updated_at
  BEFORE UPDATE ON public.notification_recipients
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE TRIGGER trg_notification_delivery_jobs_updated_at
  BEFORE UPDATE ON public.notification_delivery_jobs
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

CREATE TRIGGER trg_push_device_tokens_tenant_match
  BEFORE INSERT OR UPDATE ON public.push_device_tokens
  FOR EACH ROW EXECUTE FUNCTION public.enforce_push_device_token_tenant_match();

CREATE TRIGGER trg_push_device_tokens_updated_at
  BEFORE UPDATE ON public.push_device_tokens
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();
