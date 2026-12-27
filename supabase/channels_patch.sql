-- Vozduxan 1.6: atomic group/channel creation and publishing permissions.
BEGIN;
CREATE OR REPLACE FUNCTION public.create_group_or_channel(p_chat_id UUID,p_title TEXT,p_kind TEXT,p_member_ids UUID[] DEFAULT '{}')
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user UUID:=auth.uid(); v_member UUID;
BEGIN
  IF v_user IS NULL OR p_chat_id IS NULL OR p_kind NOT IN ('group','channel')
    OR p_title IS NULL OR char_length(btrim(p_title)) NOT BETWEEN 1 AND 100
    OR COALESCE(cardinality(p_member_ids),0)>100 THEN RAISE EXCEPTION 'Invalid room'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_chat_id::TEXT,4));
  IF EXISTS(SELECT 1 FROM public.chats c WHERE c.id=p_chat_id AND c.created_by=v_user AND c.type=p_kind) THEN
    RETURN p_chat_id;
  END IF;
  INSERT INTO public.chats(id,type,title,created_by,is_private) VALUES(p_chat_id,p_kind,btrim(p_title),v_user,true);
  INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(p_chat_id,v_user,'owner');
  FOR v_member IN SELECT DISTINCT x FROM unnest(p_member_ids) AS x WHERE x IS NOT NULL AND x<>v_user LOOP
    IF NOT public.can_add_group_member(p_chat_id,v_member) THEN RAISE EXCEPTION 'Member invitation unavailable'; END IF;
    INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(p_chat_id,v_member,'member');
  END LOOP;
  RETURN p_chat_id;
END;
$$;
REVOKE ALL ON FUNCTION public.create_group_or_channel(UUID,TEXT,TEXT,UUID[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.create_group_or_channel(UUID,TEXT,TEXT,UUID[]) TO authenticated;

-- Channel owners manage administrator roles; administrators may remove subscribers.
DROP POLICY IF EXISTS "Chat creator or admins add members" ON public.chat_members;
CREATE POLICY "Chat creator or admins add members" ON public.chat_members FOR INSERT TO authenticated
WITH CHECK (public.can_add_group_member(chat_id,user_id) AND (
  (EXISTS(SELECT 1 FROM public.chats c WHERE c.id=chat_id AND c.created_by=auth.uid())
    AND (role='member' OR (role='owner' AND user_id=auth.uid())))
  OR (public.is_chat_admin(chat_id,auth.uid()) AND role IN ('member','admin') AND NOT EXISTS(
    SELECT 1 FROM public.chats c WHERE c.id=chat_id AND c.type='channel' AND role='admin' AND c.created_by<>auth.uid()
  ))
));

DROP POLICY IF EXISTS "Chat admins update member roles" ON public.chat_members;
CREATE POLICY "Chat admins update member roles" ON public.chat_members FOR UPDATE TO authenticated
USING (public.is_chat_admin(chat_id,auth.uid()) AND role<>'owner' AND NOT EXISTS (
  SELECT 1 FROM public.chats c WHERE c.id=chat_id AND c.type='channel' AND c.created_by<>auth.uid()
))
WITH CHECK (public.is_chat_admin(chat_id,auth.uid()) AND role IN ('member','admin'));

DROP POLICY IF EXISTS "Users leave or admins remove members" ON public.chat_members;
CREATE POLICY "Users leave or admins remove members" ON public.chat_members FOR DELETE TO authenticated
USING (
  (user_id=auth.uid() OR public.is_chat_admin(chat_id,auth.uid()))
  AND NOT EXISTS (SELECT 1 FROM public.chats c WHERE c.id=chat_id AND c.type='channel'
    AND (role='owner' OR (role='admin' AND user_id<>auth.uid() AND c.created_by<>auth.uid())))
);

DROP POLICY IF EXISTS "Members send non-system messages" ON public.messages;
CREATE POLICY "Members send non-system messages" ON public.messages FOR INSERT TO authenticated
WITH CHECK (sender_id=auth.uid() AND is_system=FALSE AND public.can_post_message(chat_id));

DROP POLICY IF EXISTS "Authors edit own messages" ON public.messages;
CREATE POLICY "Authors edit own messages" ON public.messages FOR UPDATE TO authenticated
USING (sender_id=auth.uid() AND is_system=FALSE AND public.can_post_message(chat_id))
WITH CHECK (sender_id=auth.uid() AND is_system=FALSE AND public.can_post_message(chat_id));

CREATE OR REPLACE FUNCTION public.is_chat_media_writer(p_name TEXT,p_user_id UUID)
RETURNS BOOLEAN LANGUAGE SQL STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT p_user_id=auth.uid() AND split_part(p_name,'/',2)=p_user_id::TEXT
    AND public.can_post_message(public.storage_path_chat_id(p_name));
$$;

DROP POLICY IF EXISTS "Authors or trusted moderators delete messages" ON public.messages;
CREATE POLICY "Authors or trusted moderators delete messages" ON public.messages FOR DELETE TO authenticated
USING (
  sender_id=auth.uid() OR public.get_my_role() IN ('owner','moderator')
  OR (public.is_chat_admin(chat_id,auth.uid()) AND EXISTS(SELECT 1 FROM public.chats c WHERE c.id=chat_id AND c.type='channel'))
);

CREATE OR REPLACE FUNCTION public.group_invite(p_chat_id UUID,p_rotate BOOLEAN DEFAULT FALSE)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result UUID;
BEGIN
  IF public.is_chat_admin(p_chat_id,auth.uid()) IS NOT TRUE OR NOT EXISTS(
    SELECT 1 FROM public.chats WHERE id=p_chat_id AND type IN ('group','channel')
  ) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  INSERT INTO public.group_invites(chat_id) VALUES(p_chat_id) ON CONFLICT(chat_id) DO NOTHING;
  IF p_rotate THEN UPDATE public.group_invites SET token=gen_random_uuid(),created_at=NOW() WHERE chat_id=p_chat_id; END IF;
  SELECT token INTO result FROM public.group_invites WHERE chat_id=p_chat_id;
  RETURN result;
END;
$$;
COMMIT;
NOTIFY pgrst,'reload schema';
