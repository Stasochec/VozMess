BEGIN;
ALTER TABLE public.chats ADD COLUMN IF NOT EXISTS pinned_message_ids uuid[] NOT NULL DEFAULT '{}';

UPDATE public.chats c SET pinned_message_ids = ARRAY[c.pinned_message_id]
WHERE cardinality(c.pinned_message_ids)=0 AND c.pinned_message_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM public.messages m WHERE m.id=c.pinned_message_id AND m.chat_id=c.id AND m.expires_at>now());

ALTER TABLE public.chats ADD CONSTRAINT chats_pin_count_check CHECK (cardinality(pinned_message_ids) <= 20);

CREATE INDEX IF NOT EXISTS idx_messages_chat_cursor ON public.messages(chat_id,created_at DESC,id DESC);

CREATE OR REPLACE FUNCTION public.set_chat_message_pin(p_chat_id uuid,p_message_id uuid,p_pin boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_type text;
  v_ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_chat_member(p_chat_id,auth.uid()) THEN
    RETURN jsonb_build_object('success',false,'error','Forbidden');
  END IF;
  SELECT c.type,c.pinned_message_ids INTO v_type,v_ids FROM public.chats c WHERE c.id=p_chat_id FOR UPDATE;
  IF NOT FOUND OR (v_type<>'direct' AND NOT public.is_chat_admin(p_chat_id,auth.uid())) THEN
    RETURN jsonb_build_object('success',false,'error','Forbidden');
  END IF;
  SELECT coalesce(array_agg(p.id ORDER BY p.ord),'{}'::uuid[]) INTO v_ids
  FROM unnest(v_ids) WITH ORDINALITY p(id,ord)
  JOIN public.messages m ON m.id=p.id AND m.chat_id=p_chat_id AND m.expires_at>now();
  IF p_pin THEN
    IF p_message_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.messages WHERE id=p_message_id AND chat_id=p_chat_id AND expires_at>now()
    ) THEN RETURN jsonb_build_object('success',false,'error','Message not found'); END IF;
    IF NOT p_message_id=ANY(v_ids) THEN
      IF cardinality(v_ids)>=20 THEN RETURN jsonb_build_object('success',false,'error','Pin limit'); END IF;
      v_ids:=array_prepend(p_message_id,v_ids);
    END IF;
  ELSE
    v_ids:=array_remove(v_ids,coalesce(p_message_id,v_ids[1]));
  END IF;
  UPDATE public.chats SET pinned_message_ids=v_ids,pinned_message_id=v_ids[1] WHERE id=p_chat_id;
  RETURN jsonb_build_object('success',true,'pinned_message_ids',v_ids,'pinned_message_id',v_ids[1]);
END;
$$;
REVOKE ALL ON FUNCTION public.set_chat_message_pin(uuid,uuid,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_chat_message_pin(uuid,uuid,boolean) TO authenticated;

-- Older clients use the most recent pin and can still pin or unpin it.
CREATE OR REPLACE FUNCTION public.set_pinned_message(p_chat_id uuid,p_message_id uuid)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
  SELECT public.set_chat_message_pin(p_chat_id,p_message_id,p_message_id IS NOT NULL);
$$;
REVOKE ALL ON FUNCTION public.set_pinned_message(uuid,uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_pinned_message(uuid,uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.clear_pin_on_message_delete()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE public.chats
  SET pinned_message_ids=array_remove(pinned_message_ids,OLD.id),
      pinned_message_id=(array_remove(pinned_message_ids,OLD.id))[1]
  WHERE id=OLD.chat_id AND (OLD.id=ANY(pinned_message_ids) OR pinned_message_id=OLD.id);
  RETURN OLD;
END;
$$;
REVOKE ALL ON FUNCTION public.clear_pin_on_message_delete() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.get_message_page_reactions(p_chat_id uuid,p_message_ids uuid[])
RETURNS TABLE(message_id uuid,emoji text,count bigint,reacted_by_me boolean)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT r.message_id,r.emoji,count(*),bool_or(r.user_id=auth.uid())
  FROM public.message_reactions r JOIN public.messages m ON m.id=r.message_id
  WHERE m.chat_id=p_chat_id AND m.expires_at>now() AND m.id=ANY(p_message_ids)
    AND public.is_chat_member(p_chat_id,auth.uid())
  GROUP BY r.message_id,r.emoji;
$$;
REVOKE ALL ON FUNCTION public.get_message_page_reactions(uuid,uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_message_page_reactions(uuid,uuid[]) TO authenticated;
COMMIT;
NOTIFY pgrst,'reload schema';
