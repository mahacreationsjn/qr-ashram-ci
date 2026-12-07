-- Fee installment due notification producer.
-- Emits fee.installment_due notification events with deterministic dedupe keys.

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
  v_requesting_tenant_id UUID := public.requesting_tenant_id();
  v_requesting_role TEXT := public.requesting_user_role();
  v_created_count INTEGER := 0;
BEGIN
  IF v_requesting_tenant_id IS NULL OR v_requesting_role IS NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Authentication required.';
  END IF;

  IF v_requesting_role <> ALL (ARRAY['school_admin'::text, 'platform_admin'::text]) THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Permission denied for fee installment notifications.';
  END IF;

  IF p_tenant_id IS DISTINCT FROM v_requesting_tenant_id THEN
    RAISE EXCEPTION USING
      ERRCODE = '42501',
      MESSAGE = 'Cross-tenant fee installment notifications are not allowed.';
  END IF;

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
      ARRAY_AGG(DISTINCT psl.parent_profile_id) FILTER (WHERE psl.parent_profile_id IS NOT NULL) AS parent_ids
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
    GROUP BY fi.id, fl.id, fl.tenant_id, fl.student_id, fi.sequence, fi.amount, fi.paid_amount, fi.due_date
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
      format('fee.installment_due:%s:%s', e.installment_id, (e.due_date AT TIME ZONE 'UTC')::date),
      jsonb_build_object(
        'title', format('Installment %s is due', e.sequence),
        'message', format('An installment of Rs %.2f is due.', e.amount - COALESCE(e.paid_amount, 0)),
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
  INSERT INTO public.notification_recipients (
    tenant_id,
    notification_event_id,
    recipient_profile_id,
    delivery_channel,
    inbox_status,
    route_target
  )
  SELECT
    ie.tenant_id,
    ie.id,
    parent_id,
    'in_app',
    'unread',
    format('/fees/%s', e.ledger_id)
  FROM inserted_events ie
  JOIN eligible e ON e.installment_id::text = ie.source_record_id
  CROSS JOIN LATERAL unnest(e.parent_ids) AS parent_id;

  GET DIAGNOSTICS v_created_count = ROW_COUNT;
  RETURN v_created_count;
END;
$$;
