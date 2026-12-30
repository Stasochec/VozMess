BEGIN;
-- A real channel for delivery and chat preferences. Only system announcements
-- enter it. The existing E2EE guard and retention of ordinary chats stay intact.
CREATE FUNCTION vozdux_private.news_channel() RETURNS uuid LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT 'a2d8c1cc-7cf4-45c0-9499-a7ade0e95100'::uuid
$$;
DO $init$
DECLARE creator uuid;
BEGIN
 SELECT id INTO STRICT creator FROM public.profiles WHERE role='owner' AND lower(username)='stasochec';
 INSERT INTO public.chats(id,title,type,is_private,admins_only,created_by,description)
 VALUES(vozdux_private.news_channel(),'Vozduxan | Новости','channel',true,true,creator,'Новости разработки, обновления и анонсы от создателя Vozduxan.');
 INSERT INTO vozdux_private.community_options(chat_id,comments) VALUES(vozdux_private.news_channel(),false);
END;
$init$;

CREATE FUNCTION vozdux_private.news_subscribe() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(vozdux_private.news_channel(),new.id,'member') ON CONFLICT DO NOTHING;
 INSERT INTO public.chat_preferences(chat_id,user_id,pinned_at) VALUES(vozdux_private.news_channel(),new.id,now()) ON CONFLICT DO NOTHING;
 RETURN new;
END; $$;
CREATE TRIGGER subscribe_to_news AFTER INSERT ON public.profiles FOR EACH ROW EXECUTE FUNCTION vozdux_private.news_subscribe();
INSERT INTO public.chat_members(chat_id,user_id,role)
 SELECT c.id,p.id,CASE WHEN c.created_by=p.id THEN 'owner' ELSE 'member' END
 FROM public.profiles p CROSS JOIN public.chats c WHERE c.id=vozdux_private.news_channel() ON CONFLICT DO NOTHING;
INSERT INTO public.chat_preferences(chat_id,user_id,pinned_at)
 SELECT vozdux_private.news_channel(),id,now() FROM public.profiles ON CONFLICT DO NOTHING;

-- A subscriber may unpin, mute and archive the channel. Subscribing does not
-- give them access to other users' identities or a list of recipient keys.
CREATE POLICY news_own_membership ON public.chat_members AS RESTRICTIVE FOR SELECT TO authenticated
 USING (chat_id<>'a2d8c1cc-7cf4-45c0-9499-a7ade0e95100' OR user_id=(SELECT auth.uid()));
CREATE POLICY news_keep_membership ON public.chat_members AS RESTRICTIVE FOR DELETE TO authenticated
 USING (chat_id<>'a2d8c1cc-7cf4-45c0-9499-a7ade0e95100');
CREATE POLICY news_no_comments ON public.channel_comments AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (NOT EXISTS(SELECT FROM public.messages m WHERE m.id=message_id AND m.chat_id='a2d8c1cc-7cf4-45c0-9499-a7ade0e95100'));
CREATE POLICY news_protect_posts ON public.messages AS RESTRICTIVE FOR DELETE TO authenticated
 USING(chat_id<>'a2d8c1cc-7cf4-45c0-9499-a7ade0e95100');

CREATE FUNCTION vozdux_private.news_identity_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF tg_table_name='chats' THEN
   IF old.id=vozdux_private.news_channel() THEN RAISE EXCEPTION 'Official channel'; END IF;
 ELSIF new.chat_id=vozdux_private.news_channel() THEN
   IF new.role IS DISTINCT FROM (CASE WHEN new.user_id=(SELECT created_by FROM public.chats WHERE id=new.chat_id) THEN 'owner' ELSE 'member' END)
   THEN RAISE EXCEPTION 'Official channel role'; END IF;
 END IF;
 IF tg_op='DELETE' THEN RETURN old; END IF;
 RETURN new;
END; $$;
CREATE TRIGGER protect_news BEFORE UPDATE OF created_by,title,type,admins_only,avatar_url OR DELETE ON public.chats FOR EACH ROW EXECUTE FUNCTION vozdux_private.news_identity_guard();
CREATE TRIGGER protect_news_roles BEFORE INSERT OR UPDATE OF role,chat_id,user_id ON public.chat_members FOR EACH ROW EXECUTE FUNCTION vozdux_private.news_identity_guard();

CREATE OR REPLACE FUNCTION public.secure_chat_roster(p_chat_id uuid)
 RETURNS TABLE(user_id uuid, display_name text, fingerprint text, public_key text)
 LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_chat_id=vozdux_private.news_channel() OR auth.uid() IS NULL OR NOT public.is_chat_member(p_chat_id, auth.uid()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 RETURN QUERY SELECT cm.user_id,
  CASE WHEN p.is_hidden AND p.id<>auth.uid() THEN 'Участник' ELSE p.display_name END,
  k.fingerprint,k.public_key
 FROM public.chat_members cm JOIN public.profiles p ON p.id=cm.user_id
 LEFT JOIN public.secure_user_keys k ON k.user_id=cm.user_id
 WHERE cm.chat_id=p_chat_id ORDER BY cm.user_id;
END; $$;

CREATE TABLE vozdux_private.news_queue (
 id uuid PRIMARY KEY, author uuid NOT NULL REFERENCES public.profiles ON DELETE CASCADE,
 body text NOT NULL CHECK(length(btrim(body)) BETWEEN 1 AND 8000),
 publish_at timestamptz NOT NULL, quiet boolean NOT NULL
);
CREATE INDEX news_queue_due ON vozdux_private.news_queue(publish_at);
CREATE TABLE vozdux_private.news_views (
 post uuid REFERENCES public.messages ON DELETE CASCADE,
 viewer uuid REFERENCES public.profiles ON DELETE CASCADE,
 PRIMARY KEY (post,viewer)
);
CREATE INDEX news_viewer ON vozdux_private.news_views(viewer);
ALTER TABLE vozdux_private.news_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE vozdux_private.news_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vozdux_private.news_queue,vozdux_private.news_views FROM PUBLIC,anon,authenticated;

-- Run after tr_clamp_message_ttl. Only validated, queued public announcements
-- are retained. No changes to user messages or their encryption requirement.
CREATE FUNCTION vozdux_private.news_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF new.chat_id=vozdux_private.news_channel() THEN
   IF tg_op<>'INSERT' OR NOT new.is_system OR new.is_secure OR NOT EXISTS(
    SELECT FROM vozdux_private.news_queue q JOIN public.chats c ON c.created_by=q.author
    JOIN public.profiles p ON p.id=q.author AND p.role='owner'
    WHERE c.id=new.chat_id AND q.id=new.id AND q.author=new.sender_id AND q.body=new.content AND q.publish_at<=clock_timestamp()
   ) THEN RAISE EXCEPTION 'Official announcements only'; END IF;
   new.expires_at:='9999-12-31 00:00:00+00';
 END IF;
 RETURN new;
END; $$;
CREATE TRIGGER zz_news_guard BEFORE INSERT OR UPDATE OF content,chat_id,sender_id,expires_at ON public.messages FOR EACH ROW EXECUTE FUNCTION vozdux_private.news_guard();

CREATE FUNCTION vozdux_private.publish_news(only_id uuid DEFAULT NULL) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job vozdux_private.news_queue;
BEGIN
 FOR job IN SELECT q.* FROM vozdux_private.news_queue q JOIN public.profiles p ON p.id=q.author AND p.role='owner'
   WHERE q.publish_at<=clock_timestamp() AND (only_id IS NULL OR q.id=only_id)
   ORDER BY q.publish_at LIMIT 20 FOR UPDATE OF q SKIP LOCKED LOOP
   INSERT INTO public.messages(id,chat_id,sender_id,content,is_system,is_silent)
   VALUES(job.id,vozdux_private.news_channel(),job.author,job.body,true,job.quiet);
   DELETE FROM vozdux_private.news_queue WHERE id=job.id;
 END LOOP;
END; $$;

CREATE FUNCTION public.news_editor(p_action text,p_id uuid DEFAULT NULL,p_text text DEFAULT NULL,p_at timestamptz DEFAULT NULL,p_quiet boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); channel uuid:=vozdux_private.news_channel();
BEGIN
 IF public.voz_session_state()<>'ok' OR NOT EXISTS(
  SELECT FROM public.chats c JOIN public.profiles p ON p.id=c.created_by AND p.role='owner'
  WHERE c.id=channel AND p.id=uid
 ) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 IF p_action='post' THEN
   IF p_id IS NULL OR p_text IS NULL OR p_at>now()+interval '365 days' OR (p_at IS NOT NULL AND p_at<=now()) THEN RAISE EXCEPTION 'Invalid post'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended(p_id::text,51));
   IF NOT EXISTS(SELECT FROM public.messages WHERE id=p_id AND chat_id=channel) THEN
     INSERT INTO vozdux_private.news_queue VALUES(p_id,uid,btrim(p_text),coalesce(p_at,now()),p_quiet)
     ON CONFLICT DO NOTHING;
     IF p_at IS NULL THEN PERFORM vozdux_private.publish_news(p_id); END IF;
   END IF;
 ELSIF p_action='cancel' THEN
   DELETE FROM vozdux_private.news_queue WHERE id=p_id AND author=uid;
   IF NOT FOUND THEN RAISE EXCEPTION 'Already processed'; END IF;
 ELSIF p_action='delete' THEN
   DELETE FROM public.messages WHERE id=p_id AND chat_id=channel AND sender_id=uid;
 ELSIF p_action IS DISTINCT FROM 'list' THEN RAISE EXCEPTION 'Invalid action';
 END IF;
 RETURN coalesce((SELECT jsonb_agg(s) FROM (SELECT id,body,publish_at,quiet FROM vozdux_private.news_queue WHERE author=uid ORDER BY publish_at LIMIT 100)s),'[]'::jsonb);
END; $$;

CREATE FUNCTION public.news_seen(p_ids uuid[]) RETURNS TABLE(post_id uuid, views bigint) LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); channel uuid:=vozdux_private.news_channel();
BEGIN
 IF public.voz_session_state()<>'ok' OR public.is_chat_member(channel,uid) IS NOT TRUE OR cardinality(p_ids)>100 THEN RAISE EXCEPTION 'Forbidden'; END IF;
 INSERT INTO vozdux_private.news_views(post,viewer)
 SELECT id,uid FROM public.messages WHERE chat_id=channel AND id=ANY(p_ids) ON CONFLICT DO NOTHING;
 RETURN QUERY SELECT v.post,count(*) FROM vozdux_private.news_views v WHERE v.post=ANY(p_ids) GROUP BY v.post;
END; $$;
CREATE OR REPLACE FUNCTION public.get_unread_counts() RETURNS TABLE(chat_id uuid, unread_count bigint)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT cm.chat_id, COUNT(m.id) FROM public.chat_members cm
 LEFT JOIN public.messages m ON m.chat_id=cm.chat_id AND m.created_at>cm.last_read_at AND m.sender_id<>cm.user_id
 AND (NOT coalesce(m.is_system,false) OR cm.chat_id=vozdux_private.news_channel()) AND m.expires_at>now()
 WHERE cm.user_id=auth.uid() GROUP BY cm.chat_id
$$;
REVOKE ALL ON FUNCTION vozdux_private.news_channel(),vozdux_private.news_subscribe(),vozdux_private.news_identity_guard(),vozdux_private.news_guard(),vozdux_private.publish_news(uuid) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.news_editor(text,uuid,text,timestamptz,boolean),public.news_seen(uuid[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.news_editor(text,uuid,text,timestamptz,boolean),public.news_seen(uuid[]) TO authenticated;
SELECT cron.schedule('vozduxan-news','* * * * *','SELECT vozdux_private.publish_news()');
NOTIFY pgrst,'reload schema';
COMMIT;
