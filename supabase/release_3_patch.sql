BEGIN;

-- Fetch the list previews and direct-chat profiles in a single round trip.
CREATE OR REPLACE FUNCTION public.get_chat_list_details(p_chat_ids uuid[])
RETURNS TABLE(chat_id uuid, last_message jsonb, other_user jsonb)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
  SELECT c.id,
         CASE WHEN m.id IS NULL THEN NULL ELSE to_jsonb(m) || jsonb_build_object('sender', to_jsonb(s)) END,
         to_jsonb(other_profile)
  FROM public.chats c
  LEFT JOIN LATERAL (
    SELECT * FROM public.messages msg
    WHERE msg.chat_id = c.id AND msg.expires_at > now()
    ORDER BY msg.created_at DESC, msg.id DESC LIMIT 1
  ) m ON true
  LEFT JOIN public.profiles s ON s.id = m.sender_id
  LEFT JOIN LATERAL (
    SELECT p.* FROM public.chat_members cm JOIN public.profiles p ON p.id = cm.user_id
    WHERE cm.chat_id = c.id AND cm.user_id <> auth.uid() AND c.type = 'direct' AND NOT coalesce(c.is_saved, false)
    LIMIT 1
  ) other_profile ON true
  WHERE c.id = ANY(p_chat_ids) AND public.is_chat_member(c.id, auth.uid());
$$;
REVOKE ALL ON FUNCTION public.get_chat_list_details(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_chat_list_details(uuid[]) TO authenticated;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS album_id uuid;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_poll boolean NOT NULL DEFAULT false;
GRANT INSERT(album_id) ON public.messages TO authenticated;
ALTER TABLE public.chats ADD COLUMN IF NOT EXISTS rules text NOT NULL DEFAULT '' CHECK (char_length(rules) <= 5000);
ALTER TABLE public.chats ADD COLUMN IF NOT EXISTS admins_only boolean NOT NULL DEFAULT false;
GRANT UPDATE(rules, admins_only) ON public.chats TO authenticated;

CREATE TABLE IF NOT EXISTS public.blocked_users (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id, blocked_id), CHECK(user_id <> blocked_id)
);
ALTER TABLE public.blocked_users ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_blocks ON public.blocked_users FOR ALL TO authenticated
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
REVOKE ALL ON public.blocked_users FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.blocked_users TO authenticated;
CREATE INDEX IF NOT EXISTS blocked_users_reverse ON public.blocked_users(blocked_id, user_id);

CREATE OR REPLACE FUNCTION public.guard_chat_post() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NEW.is_system THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.chats c WHERE c.id = NEW.chat_id AND c.type = 'direct'
    AND EXISTS (SELECT 1 FROM public.chat_members cm JOIN public.blocked_users b
      ON (b.user_id = NEW.sender_id AND b.blocked_id = cm.user_id)
      OR (b.blocked_id = NEW.sender_id AND b.user_id = cm.user_id)
      WHERE cm.chat_id = c.id AND cm.user_id <> NEW.sender_id)) THEN
    RAISE EXCEPTION 'Отправка в этот диалог недоступна';
  END IF;
  IF EXISTS (SELECT 1 FROM public.chats c WHERE c.id = NEW.chat_id AND (c.type = 'channel' OR c.admins_only)
    AND NOT EXISTS (SELECT 1 FROM public.chat_members cm WHERE cm.chat_id = c.id AND cm.user_id = NEW.sender_id AND cm.role IN ('owner','admin'))) THEN
    RAISE EXCEPTION 'Публиковать могут только администраторы';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_chat_post() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS release3_guard_chat_post ON public.messages;
CREATE TRIGGER release3_guard_chat_post BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_chat_post();

CREATE TABLE IF NOT EXISTS public.chat_polls (
  message_id uuid PRIMARY KEY REFERENCES public.messages(id) ON DELETE CASCADE,
  options text[] NOT NULL CHECK (cardinality(options) BETWEEN 2 AND 10)
);
CREATE TABLE IF NOT EXISTS public.poll_votes (
  message_id uuid NOT NULL REFERENCES public.chat_polls(message_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  choice integer NOT NULL CHECK(choice BETWEEN 1 AND 10),
  PRIMARY KEY(message_id, user_id)
);
ALTER TABLE public.chat_polls ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.poll_votes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_polls, public.poll_votes FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_chat_poll(p_chat_id uuid, p_question text, p_options text[])
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_id uuid;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_chat_member(p_chat_id, auth.uid()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_question IS NULL OR char_length(btrim(p_question)) NOT BETWEEN 1 AND 300 OR p_options IS NULL
    OR cardinality(p_options) NOT BETWEEN 2 AND 10 OR EXISTS (SELECT 1 FROM unnest(p_options) o WHERE o IS NULL OR char_length(btrim(o)) NOT BETWEEN 1 AND 100)
    OR (SELECT count(DISTINCT lower(btrim(o))) FROM unnest(p_options) o) <> cardinality(p_options) THEN RAISE EXCEPTION 'Invalid poll'; END IF;
  INSERT INTO public.messages(chat_id,sender_id,content,is_poll,expires_at)
  VALUES(p_chat_id,auth.uid(),btrim(p_question),true,now()+interval '14 days') RETURNING id INTO v_id;
  INSERT INTO public.chat_polls(message_id,options) VALUES(v_id,p_options);
  RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_chat_poll(p_message_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('options',p.options,'counts',ARRAY(SELECT count(v.user_id) FROM generate_subscripts(p.options,1) i
    LEFT JOIN public.poll_votes v ON v.message_id=p.message_id AND v.choice=i GROUP BY i ORDER BY i),
    'mine',(SELECT choice FROM public.poll_votes WHERE message_id=p.message_id AND user_id=auth.uid()))
  FROM public.chat_polls p JOIN public.messages m ON m.id=p.message_id
  WHERE p.message_id=p_message_id AND m.expires_at>now() AND public.is_chat_member(m.chat_id,auth.uid());
$$;

CREATE OR REPLACE FUNCTION public.vote_chat_poll(p_message_id uuid,p_choice integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_count integer;
BEGIN
  SELECT cardinality(p.options) INTO v_count FROM public.chat_polls p JOIN public.messages m ON m.id=p.message_id
    WHERE p.message_id=p_message_id AND m.expires_at>now() AND public.is_chat_member(m.chat_id,auth.uid());
  IF v_count IS NULL OR p_choice IS NULL OR p_choice NOT BETWEEN 1 AND v_count THEN RAISE EXCEPTION 'Invalid vote'; END IF;
  INSERT INTO public.poll_votes(message_id,user_id,choice) VALUES(p_message_id,auth.uid(),p_choice)
    ON CONFLICT(message_id,user_id) DO UPDATE SET choice=excluded.choice;
  RETURN public.get_chat_poll(p_message_id);
END;
$$;

CREATE TABLE IF NOT EXISTS public.channel_comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL CHECK(char_length(btrim(content)) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS channel_comments_message ON public.channel_comments(message_id, created_at);
ALTER TABLE public.channel_comments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.channel_comments FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE, INSERT(message_id,user_id,content) ON public.channel_comments TO authenticated;
CREATE POLICY read_channel_comments ON public.channel_comments FOR SELECT TO authenticated USING (EXISTS (
  SELECT 1 FROM public.messages m JOIN public.chats c ON c.id=m.chat_id WHERE m.id=message_id AND c.type='channel' AND m.expires_at>now() AND public.is_chat_member(m.chat_id,auth.uid())));
CREATE POLICY write_channel_comments ON public.channel_comments FOR INSERT TO authenticated WITH CHECK (user_id=auth.uid() AND EXISTS (
  SELECT 1 FROM public.messages m JOIN public.chats c ON c.id=m.chat_id WHERE m.id=message_id AND c.type='channel' AND m.expires_at>now() AND public.is_chat_member(m.chat_id,auth.uid())));
CREATE POLICY delete_channel_comments ON public.channel_comments FOR DELETE TO authenticated USING (EXISTS (
  SELECT 1 FROM public.messages m WHERE m.id=message_id AND m.expires_at>now() AND public.is_chat_member(m.chat_id,auth.uid())
  AND (user_id=auth.uid() OR public.is_chat_admin(m.chat_id,auth.uid()))));

REVOKE ALL ON FUNCTION public.create_chat_poll(uuid,text,text[]), public.get_chat_poll(uuid), public.vote_chat_poll(uuid,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_chat_poll(uuid,text,text[]), public.get_chat_poll(uuid), public.vote_chat_poll(uuid,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.list_my_sessions() RETURNS TABLE(id uuid,created_at timestamptz,updated_at timestamptz,user_agent text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT s.id,s.created_at,s.updated_at,s.user_agent FROM auth.sessions s WHERE s.user_id=auth.uid() ORDER BY s.updated_at DESC NULLS LAST;
$$;
REVOKE ALL ON FUNCTION public.list_my_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_my_sessions() TO authenticated;

COMMIT;
