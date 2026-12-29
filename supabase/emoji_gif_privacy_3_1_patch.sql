BEGIN;

ALTER TABLE public.messages ADD CONSTRAINT messages_local_gif_source_check CHECK (
  gif IS NULL OR gif->>'provider' IS DISTINCT FROM 'vozdux' OR (gif->>'sourceUrl' IS NULL AND gif->>'attribution' IS NULL)
);

CREATE OR REPLACE FUNCTION public.get_push_deliveries(p_message_id uuid) RETURNS TABLE(endpoint text,p256dh text,auth_secret text,preview boolean,chat_id uuid,title text,body text,unread_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT sub.endpoint,sub.p256dh,sub.auth_secret,sub.preview,m.chat_id,
   coalesce(c.title,sender.display_name,'Vozduxan'),left(regexp_replace(regexp_replace(coalesce(nullif(m.content,''),CASE WHEN m.gif IS NOT NULL THEN 'GIF · ' || (m.gif->>'title') WHEN m.media_url IS NOT NULL THEN 'Вложение' ELSE 'Новое сообщение' END),'\|\|[^|\n]+\|\|','••••••','g'),':vx_[a-z]+:','✨','g'),200),
   (SELECT count(*) FROM public.messages um JOIN public.chat_members mm ON mm.chat_id=um.chat_id AND mm.user_id=cm.user_id WHERE um.sender_id<>cm.user_id AND um.created_at>mm.last_read_at AND um.expires_at>now())
 FROM public.messages m JOIN public.chats c ON c.id=m.chat_id JOIN public.chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id<>m.sender_id
 JOIN public.push_subscriptions sub ON sub.user_id=cm.user_id JOIN auth.sessions sess ON sess.id=sub.session_id AND sess.user_id=sub.user_id AND (sess.not_after IS NULL OR sess.not_after>now())
 LEFT JOIN public.profiles sender ON sender.id=m.sender_id LEFT JOIN public.chat_preferences pref ON pref.chat_id=m.chat_id AND pref.user_id=cm.user_id
 WHERE m.id=p_message_id AND m.expires_at>now() AND m.created_at>cm.last_read_at AND NOT coalesce(pref.muted,false) AND NOT EXISTS(SELECT 1 FROM public.blocked_users b WHERE b.user_id=cm.user_id AND b.blocked_id=m.sender_id);
$$;
REVOKE ALL ON FUNCTION public.get_push_deliveries(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_push_deliveries(uuid) TO service_role;
COMMIT;
