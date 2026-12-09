CREATE OR REPLACE FUNCTION public.enforce_notification_recipient_authenticated_update()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_auth_role text := auth.role();
  v_requesting_role text := public.requesting_user_role();
BEGIN
  IF v_auth_role = 'authenticated' AND COALESCE(v_requesting_role, '') <> 'platform_admin' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
      OR NEW.tenant_id IS DISTINCT FROM OLD.tenant_id
      OR NEW.notification_event_id IS DISTINCT FROM OLD.notification_event_id
      OR NEW.recipient_profile_id IS DISTINCT FROM OLD.recipient_profile_id
      OR NEW.delivery_channel IS DISTINCT FROM OLD.delivery_channel
      OR NEW.route_target IS DISTINCT FROM OLD.route_target
      OR NEW.delivered_at IS DISTINCT FROM OLD.delivered_at
      OR NEW.dismissed_at IS DISTINCT FROM OLD.dismissed_at
      OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Authenticated notification recipient updates may only modify read status'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.inbox_status IS DISTINCT FROM OLD.inbox_status
      AND NOT (OLD.inbox_status = 'unread' AND NEW.inbox_status = 'read') THEN
      RAISE EXCEPTION 'Authenticated notification recipient updates may only transition inbox_status from unread to read'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.read_at IS DISTINCT FROM OLD.read_at THEN
      IF OLD.read_at IS NOT NULL OR NEW.read_at IS NULL THEN
        RAISE EXCEPTION 'Authenticated notification recipient updates may only set read_at once'
          USING ERRCODE = '42501';
      END IF;
    END IF;

    IF NEW.read_at IS NULL AND NEW.inbox_status = 'read' THEN
      RAISE EXCEPTION 'Authenticated notification recipient updates must set read_at when marking a notification as read'
        USING ERRCODE = '42501';
    END IF;

    IF NEW.read_at IS NOT NULL AND NEW.inbox_status <> 'read' THEN
      RAISE EXCEPTION 'Authenticated notification recipient updates must keep inbox_status aligned with read_at'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_notification_recipients_authenticated_update_guard
  BEFORE UPDATE ON public.notification_recipients
  FOR EACH ROW EXECUTE FUNCTION public.enforce_notification_recipient_authenticated_update();
