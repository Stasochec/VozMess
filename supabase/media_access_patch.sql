-- 1.2: new signed links only while the referenced message is active.
BEGIN;
CREATE OR REPLACE FUNCTION public.can_read_message_media(p_path TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT auth.uid() IS NOT NULL AND (
    EXISTS(SELECT 1 FROM public.messages m WHERE
      (m.media_url=p_path OR m.media_url LIKE '%/storage/v1/object/public/chat-media/' || p_path)
      AND m.expires_at>NOW() AND public.is_chat_member(m.chat_id,auth.uid()))
    OR (
      public.is_chat_media_writer(p_path,auth.uid())
      AND NOT EXISTS(SELECT 1 FROM public.messages m WHERE m.media_url=p_path)
      AND NOT EXISTS(SELECT 1 FROM public.media_cleanup_queue q WHERE q.path=p_path)
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_read_message_media(TEXT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.can_read_message_media(TEXT) TO authenticated;
DROP POLICY IF EXISTS "Members read chat media" ON storage.objects;
DROP POLICY IF EXISTS "Legacy chat media readable" ON storage.objects;
CREATE POLICY "Members read chat media" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='chat-media' AND public.can_read_message_media(name));

CREATE OR REPLACE FUNCTION public.toggle_reaction(p_message_id UUID,p_emoji TEXT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE target_chat UUID;
BEGIN
  IF auth.uid() IS NULL OR p_emoji IS NULL OR char_length(p_emoji) NOT BETWEEN 1 AND 16 THEN
    RETURN jsonb_build_object('success',false,'error','Invalid request');
  END IF;
  SELECT chat_id INTO target_chat FROM public.messages WHERE id=p_message_id AND expires_at>NOW();
  IF target_chat IS NULL OR NOT public.is_chat_member(target_chat,auth.uid()) THEN
    RETURN jsonb_build_object('success',false,'error','Forbidden');
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::TEXT || auth.uid()::TEXT || p_emoji,2));
  DELETE FROM public.message_reactions WHERE message_id=p_message_id AND user_id=auth.uid() AND emoji=p_emoji;
  IF FOUND THEN RETURN jsonb_build_object('success',true,'active',false); END IF;
  INSERT INTO public.message_reactions(message_id,user_id,emoji) VALUES(p_message_id,auth.uid(),p_emoji);
  RETURN jsonb_build_object('success',true,'active',true);
END;
$$;
CREATE OR REPLACE FUNCTION public.get_chat_reactions(p_chat_id UUID)
RETURNS TABLE(message_id UUID,emoji TEXT,count BIGINT,reacted_by_me BOOLEAN)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT r.message_id,r.emoji,COUNT(*),BOOL_OR(r.user_id=auth.uid())
  FROM public.message_reactions r JOIN public.messages m ON m.id=r.message_id
  WHERE m.chat_id=p_chat_id AND m.expires_at>NOW() AND public.is_chat_member(p_chat_id,auth.uid())
  GROUP BY r.message_id,r.emoji;
$$;
COMMIT;
NOTIFY pgrst,'reload schema';
