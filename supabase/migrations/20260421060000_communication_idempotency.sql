ALTER TABLE public.communications
  ADD COLUMN idempotency_key text;

ALTER TABLE public.communications
  ADD CONSTRAINT communications_idempotency_key_nonempty
  CHECK (idempotency_key IS NULL OR char_length(btrim(idempotency_key)) > 0);

CREATE UNIQUE INDEX idx_communications_tenant_idempotency_key
  ON public.communications (tenant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE OR REPLACE FUNCTION public.send_communication_atomic(
  p_tenant_id UUID,
  p_title TEXT,
  p_body TEXT,
  p_sent_by UUID,
  p_target_type TEXT,
  p_target_value TEXT,
  p_channel TEXT,
  p_recipient_ids UUID[],
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_requesting_tenant_id UUID := public.requesting_tenant_id();
  v_requesting_role TEXT := public.requesting_user_role();
  v_communication_id UUID;
  v_notification_event_id UUID;
  v_recipient_count INTEGER := 0;
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
BEGIN
  IF v_requesting_tenant_id IS NULL OR v_requesting_role IS NULL THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'auth_required',
      'error', 'Authentication required.'
    );
  END IF;

  IF v_requesting_role <> ALL (ARRAY['school_admin'::text, 'platform_admin'::text]) THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'You do not have permission to send communications.'
    );
  END IF;

  IF p_tenant_id IS DISTINCT FROM v_requesting_tenant_id THEN
    RETURN jsonb_build_object(
      'success', false,
      'code', 'forbidden',
      'error', 'Cross-tenant communication is not allowed.'
    );
  END IF;

  IF v_idempotency_key IS NOT NULL THEN
    SELECT c.id
    INTO v_communication_id
    FROM public.communications c
    WHERE c.tenant_id = p_tenant_id
      AND c.idempotency_key = v_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'success', true,
        'communication_id', v_communication_id,
        'duplicate', true
      );
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.communications (
      tenant_id,
      title,
      body,
      sent_by,
      target_type,
      target_value,
      channel,
      status,
      sent_at,
      idempotency_key
    ) VALUES (
      p_tenant_id,
      p_title,
      p_body,
      p_sent_by,
      p_target_type,
      NULLIF(p_target_value, ''),
      p_channel,
      'sent',
      now(),
      v_idempotency_key
    )
    RETURNING id INTO v_communication_id;
  EXCEPTION
    WHEN unique_violation THEN
      IF v_idempotency_key IS NOT NULL THEN
        SELECT c.id
        INTO v_communication_id
        FROM public.communications c
        WHERE c.tenant_id = p_tenant_id
          AND c.idempotency_key = v_idempotency_key
        LIMIT 1;

        IF FOUND THEN
          RETURN jsonb_build_object(
            'success', true,
            'communication_id', v_communication_id,
            'duplicate', true
          );
        END IF;
      END IF;

      RAISE;
  END;

  IF COALESCE(array_length(p_recipient_ids, 1), 0) > 0 THEN
    WITH recipient_ids AS (
      SELECT DISTINCT recipient_id
      FROM unnest(p_recipient_ids) AS recipient_id
      WHERE recipient_id IS NOT NULL
    )
    INSERT INTO public.communication_recipients (
      tenant_id,
      communication_id,
      recipient_id,
      delivered
    )
    SELECT
      p_tenant_id,
      v_communication_id,
      recipient_id,
      p_channel = 'in_app'
    FROM recipient_ids;

    GET DIAGNOSTICS v_recipient_count = ROW_COUNT;
  END IF;

  IF p_channel = 'in_app' AND v_recipient_count > 0 THEN
    INSERT INTO public.notification_events (
      tenant_id,
      source_domain,
      source_action,
      source_entity_type,
      source_entity_id,
      source_record_type,
      source_record_id,
      actor_profile_id,
      event_type,
      event_version,
      dedupe_key,
      payload
    ) VALUES (
      p_tenant_id,
      'communications',
      'send_communication_atomic',
      'communication',
      v_communication_id::text,
      'communication',
      v_communication_id::text,
      p_sent_by,
      'communication.sent',
      1,
      format('communication.sent:%s', v_communication_id),
      jsonb_build_object(
        'title', p_title,
        'message', p_body,
        'metadata', jsonb_build_object(
          'communication_id', v_communication_id,
          'channel', p_channel,
          'target_type', p_target_type,
          'target_value', NULLIF(p_target_value, ''),
          'recipient_count', v_recipient_count
        )
      )
    )
    RETURNING id INTO v_notification_event_id;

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
      v_notification_event_id,
      recipient_id,
      'in_app',
      'unread',
      format('/communications/%s', v_communication_id)
    FROM (
      SELECT DISTINCT recipient_id
      FROM unnest(p_recipient_ids) AS recipient_id
      WHERE recipient_id IS NOT NULL
    ) AS recipient_ids;
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'communication_id', v_communication_id
  );
END;
$$;
