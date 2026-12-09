ALTER TABLE public.notification_delivery_jobs
  DROP CONSTRAINT notification_delivery_jobs_status_check;

ALTER TABLE public.notification_delivery_jobs
  ADD CONSTRAINT notification_delivery_jobs_status_check CHECK (
    status = ANY (
      ARRAY[
        'pending'::text,
        'processing'::text,
        'sent'::text,
        'retrying'::text,
        'failed'::text,
        'dead_letter'::text
      ]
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
    RETURNING id, tenant_id, delivery_channel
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
    WHERE ir.delivery_channel = 'push'
    RETURNING 1
  )
  SELECT COUNT(*) INTO v_job_count
  FROM inserted_jobs;

  RETURN v_job_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.requeue_stale_notification_delivery_jobs(
  p_stale_after_seconds integer DEFAULT 900
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_requeued_count integer := 0;
BEGIN
  UPDATE public.notification_delivery_jobs
  SET
    status = 'failed',
    claimed_at = NULL,
    next_attempt_at = now(),
    last_error_code = COALESCE(last_error_code, 'delivery_claim_timeout'),
    last_error_message = COALESCE(
      last_error_message,
      'Job claim timed out before delivery completion.'
    )
  WHERE channel = 'push'
    AND status = 'processing'
    AND claimed_at IS NOT NULL
    AND claimed_at <= now() - make_interval(secs => GREATEST(COALESCE(p_stale_after_seconds, 900), 1));

  GET DIAGNOSTICS v_requeued_count = ROW_COUNT;
  RETURN v_requeued_count;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_notification_delivery_jobs(
  p_limit integer DEFAULT 25
)
RETURNS TABLE (
  job_id uuid,
  tenant_id uuid,
  notification_recipient_id uuid,
  attempt_count integer,
  channel text,
  recipient_profile_id uuid,
  route_target text,
  event_type text,
  event_version integer,
  payload jsonb,
  tokens jsonb
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
BEGIN
  RETURN QUERY
  WITH candidate_jobs AS (
    SELECT ndj.id
    FROM public.notification_delivery_jobs ndj
    WHERE ndj.channel = 'push'
      AND ndj.status = ANY (ARRAY['pending'::text, 'failed'::text])
      AND ndj.next_attempt_at <= now()
      AND ndj.dead_lettered_at IS NULL
    ORDER BY ndj.next_attempt_at ASC, ndj.created_at ASC
    FOR UPDATE OF ndj SKIP LOCKED
    LIMIT GREATEST(COALESCE(p_limit, 25), 1)
  ), claimed_jobs AS (
    UPDATE public.notification_delivery_jobs ndj
    SET
      status = 'processing',
      claimed_at = now(),
      attempt_count = ndj.attempt_count + 1
    FROM candidate_jobs cj
    WHERE ndj.id = cj.id
    RETURNING
      ndj.id,
      ndj.tenant_id,
      ndj.notification_recipient_id,
      ndj.attempt_count,
      ndj.channel
  )
  SELECT
    cj.id AS job_id,
    cj.tenant_id,
    cj.notification_recipient_id,
    cj.attempt_count,
    cj.channel,
    nr.recipient_profile_id,
    nr.route_target,
    ne.event_type,
    ne.event_version,
    ne.payload,
    COALESCE(token_bundle.tokens, '[]'::jsonb) AS tokens
  FROM claimed_jobs cj
  JOIN public.notification_recipients nr
    ON nr.id = cj.notification_recipient_id
   AND nr.tenant_id = cj.tenant_id
  JOIN public.notification_events ne
    ON ne.id = nr.notification_event_id
   AND ne.tenant_id = nr.tenant_id
  LEFT JOIN LATERAL (
    SELECT jsonb_agg(
      jsonb_build_object(
        'tokenId', pdt.id,
        'fcmToken', pdt.fcm_token,
        'platform', pdt.platform
      )
      ORDER BY pdt.last_seen_at DESC, pdt.id
    ) AS tokens
    FROM public.push_device_tokens pdt
    WHERE pdt.tenant_id = nr.tenant_id
      AND pdt.profile_id = nr.recipient_profile_id
      AND pdt.revoked_at IS NULL
      AND pdt.stale_at IS NULL
      AND pdt.permission_state = ANY (ARRAY['granted'::text, 'provisional'::text])
  ) AS token_bundle ON true;
END;
$$;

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
  v_communication_id UUID;
  v_notification_event_id UUID;
  v_recipient_count INTEGER := 0;
  v_idempotency_key TEXT := NULLIF(trim(COALESCE(p_idempotency_key, '')), '');
BEGIN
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

    PERFORM public.create_notification_fanout(
      p_tenant_id,
      v_notification_event_id,
      p_recipient_ids,
      format('/communications/%s', v_communication_id)
    );
  END IF;

  RETURN jsonb_build_object(
    'success', true,
    'communication_id', v_communication_id
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.enqueue_fee_installment_due_notifications(
  p_tenant_id UUID,
  p_as_of TIMESTAMP WITH TIME ZONE DEFAULT now()
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_created_count INTEGER := 0;
  v_event RECORD;
BEGIN
  FOR v_event IN
    WITH eligible AS (
      SELECT
        fi.id AS installment_id,
        fl.id AS ledger_id,
        fl.tenant_id,
        fl.student_id,
        fi.sequence,
        fi.amount,
        fi.paid_amount,
        fi.due_date,
        ARRAY_AGG(DISTINCT psl.parent_profile_id) FILTER (
          WHERE psl.parent_profile_id IS NOT NULL
        ) AS parent_ids
      FROM public.fee_installments fi
      JOIN public.fee_ledgers fl ON fl.id = fi.ledger_id
      LEFT JOIN public.parent_student_links psl
        ON psl.tenant_id = fl.tenant_id
       AND psl.student_profile_id = fl.student_id
       AND psl.deleted_at IS NULL
      WHERE fl.tenant_id = p_tenant_id
        AND fi.status IN ('pending', 'partial', 'overdue')
        AND fi.due_date <= p_as_of
        AND COALESCE(fi.paid_amount, 0) < fi.amount
      GROUP BY
        fi.id,
        fl.id,
        fl.tenant_id,
        fl.student_id,
        fi.sequence,
        fi.amount,
        fi.paid_amount,
        fi.due_date
    ), inserted_events AS (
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
      )
      SELECT
        e.tenant_id,
        'fees',
        'enqueue_fee_installment_due_notifications',
        'fee_installment',
        e.installment_id::text,
        'fee_installment',
        e.installment_id::text,
        NULL,
        'fee.installment_due',
        1,
        format(
          'fee.installment_due:%s:%s',
          e.installment_id,
          (e.due_date AT TIME ZONE 'UTC')::date
        ),
        jsonb_build_object(
          'title', format('Installment %s is due', e.sequence),
          'message', format(
            'An installment of Rs %.2f is due.',
            e.amount - COALESCE(e.paid_amount, 0)
          ),
          'metadata', jsonb_build_object(
            'ledger_id', e.ledger_id,
            'installment_id', e.installment_id,
            'student_id', e.student_id,
            'sequence', e.sequence,
            'due_date', e.due_date,
            'amount_due', ROUND(e.amount - COALESCE(e.paid_amount, 0), 2)
          )
        )
      FROM eligible e
      WHERE COALESCE(array_length(e.parent_ids, 1), 0) > 0
      ON CONFLICT (tenant_id, dedupe_key) DO NOTHING
      RETURNING id, tenant_id, source_record_id
    )
    SELECT
      ie.id,
      ie.tenant_id,
      e.parent_ids,
      e.ledger_id
    FROM inserted_events ie
    JOIN eligible e ON e.installment_id::text = ie.source_record_id
  LOOP
    v_created_count := v_created_count + public.create_notification_fanout(
      v_event.tenant_id,
      v_event.id,
      v_event.parent_ids,
      format('/fees/%s', v_event.ledger_id)
    );
  END LOOP;

  RETURN v_created_count;
END;
$$;
