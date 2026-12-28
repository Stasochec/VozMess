BEGIN;
ALTER TABLE public.chat_preferences ADD COLUMN IF NOT EXISTS sound text NOT NULL DEFAULT 'default' CHECK(sound IN ('default','soft','none'));
ALTER TABLE public.chat_members ADD COLUMN IF NOT EXISTS can_pin boolean NOT NULL DEFAULT true;
ALTER TABLE public.chat_members ADD COLUMN IF NOT EXISTS can_edit_info boolean NOT NULL DEFAULT true;

CREATE OR REPLACE FUNCTION public.set_admin_permissions(p_chat_id uuid,p_member_id uuid,p_can_pin boolean,p_can_edit_info boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.chat_members WHERE chat_id=p_chat_id AND user_id=auth.uid() AND role='owner') THEN RAISE EXCEPTION 'Forbidden'; END IF;
 UPDATE public.chat_members SET can_pin=p_can_pin,can_edit_info=p_can_edit_info WHERE id=p_member_id AND chat_id=p_chat_id AND role='admin';
 RETURN FOUND;
END; $$;
REVOKE ALL ON FUNCTION public.set_admin_permissions(uuid,uuid,boolean,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_admin_permissions(uuid,uuid,boolean,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_chat_admin_permissions() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_pin boolean; v_edit boolean;
BEGIN
 IF auth.uid() IS NULL THEN RETURN NEW; END IF;
 SELECT cm.can_pin,cm.can_edit_info INTO v_pin,v_edit FROM public.chat_members cm WHERE cm.chat_id=OLD.id AND cm.user_id=auth.uid() AND cm.role='admin';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NOT v_pin AND pg_trigger_depth()=1 AND (NEW.pinned_message_ids IS DISTINCT FROM OLD.pinned_message_ids OR NEW.pinned_message_id IS DISTINCT FROM OLD.pinned_message_id) THEN RAISE EXCEPTION 'Нет права закреплять сообщения'; END IF;
 IF NOT v_edit AND (NEW.title IS DISTINCT FROM OLD.title OR NEW.description IS DISTINCT FROM OLD.description OR NEW.avatar_url IS DISTINCT FROM OLD.avatar_url OR NEW.is_private IS DISTINCT FROM OLD.is_private OR NEW.rules IS DISTINCT FROM OLD.rules OR NEW.admins_only IS DISTINCT FROM OLD.admins_only) THEN RAISE EXCEPTION 'Нет права менять информацию о чате'; END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_chat_admin_permissions() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS release3_admin_permissions ON public.chats;
CREATE TRIGGER release3_admin_permissions BEFORE UPDATE ON public.chats FOR EACH ROW EXECUTE FUNCTION public.guard_chat_admin_permissions();
COMMIT;
