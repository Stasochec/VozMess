-- Vozduxan 1.1: mark only the messages the client actually reached.
-- Apply after features_patch.sql. Older clients can continue using mark_chat_read.
BEGIN;

CREATE OR REPLACE FUNCTION public.mark_chat_read_through(p_chat_id UUID, p_message_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_created_at TIMESTAMPTZ;
BEGIN
  IF v_user_id IS NULL OR NOT public.is_chat_member(p_chat_id, v_user_id) THEN
    RETURN FALSE;
  END IF;

  SELECT created_at INTO v_created_at
  FROM public.messages
  WHERE id = p_message_id AND chat_id = p_chat_id AND expires_at > NOW();

  IF v_created_at IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.chat_members
     SET last_read_at = GREATEST(last_read_at, LEAST(v_created_at, NOW()))
   WHERE chat_id = p_chat_id AND user_id = v_user_id
     AND last_read_at < LEAST(v_created_at, NOW());

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_chat_read_through(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_read_through(UUID, UUID) TO authenticated;

-- Serialize simultaneous attempts to create the same direct conversation.
CREATE OR REPLACE FUNCTION public.create_or_get_direct_chat(p_target_user_id UUID)
RETURNS UUID
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_chat_id UUID;
  v_user_id UUID := auth.uid();
BEGIN
  IF v_user_id IS NULL OR p_target_user_id IS NULL OR v_user_id = p_target_user_id THEN
    RAISE EXCEPTION 'Invalid request';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_target_user_id) THEN
    RAISE EXCEPTION 'User not found';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(
    LEAST(v_user_id::TEXT, p_target_user_id::TEXT) || ':' ||
    GREATEST(v_user_id::TEXT, p_target_user_id::TEXT), 0
  ));

  SELECT c.id INTO v_chat_id
  FROM public.chats c
  JOIN public.chat_members a ON a.chat_id = c.id AND a.user_id = v_user_id
  JOIN public.chat_members b ON b.chat_id = c.id AND b.user_id = p_target_user_id
  WHERE c.type = 'direct'
  ORDER BY c.created_at, c.id
  LIMIT 1;
  IF v_chat_id IS NOT NULL THEN
    RETURN v_chat_id;
  END IF;

  INSERT INTO public.chats (type, created_by) VALUES ('direct', v_user_id) RETURNING id INTO v_chat_id;
  INSERT INTO public.chat_members (chat_id, user_id, role)
  VALUES (v_chat_id, v_user_id, 'owner'), (v_chat_id, p_target_user_id, 'member');
  RETURN v_chat_id;
END;
$$;

REVOKE ALL ON FUNCTION public.create_or_get_direct_chat(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_or_get_direct_chat(UUID) TO authenticated;

-- Typing events use a shared private topic for each chat.
-- Membership is verified by Realtime when joining the topic.
-- Realtime messages already has RLS enabled in managed Supabase.
DROP POLICY IF EXISTS "Vozduxan members receive typing" ON realtime.messages;
CREATE POLICY "Vozduxan members receive typing"
ON realtime.messages FOR SELECT TO authenticated
USING (
  extension = 'broadcast'
  AND EXISTS (
    SELECT 1 FROM public.chat_members cm
    WHERE cm.user_id = (SELECT auth.uid())
      AND 'chat_typing_' || cm.chat_id::TEXT = (SELECT realtime.topic())
  )
);

DROP POLICY IF EXISTS "Vozduxan members send typing" ON realtime.messages;
CREATE POLICY "Vozduxan members send typing"
ON realtime.messages FOR INSERT TO authenticated
WITH CHECK (
  extension = 'broadcast'
  AND EXISTS (
    SELECT 1 FROM public.chat_members cm
    WHERE cm.user_id = (SELECT auth.uid())
      AND 'chat_typing_' || cm.chat_id::TEXT = (SELECT realtime.topic())
  )
);

COMMIT;

NOTIFY pgrst, 'reload schema';
