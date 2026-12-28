BEGIN;
ALTER TABLE public.push_subscriptions ADD COLUMN IF NOT EXISTS session_id uuid;

CREATE OR REPLACE FUNCTION public.register_push(p_endpoint text,p_p256dh text,p_auth text,p_preview boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_session uuid := (auth.jwt()->>'session_id')::uuid;
BEGIN
 IF auth.uid() IS NULL OR v_session IS NULL OR p_endpoint IS NULL OR char_length(p_endpoint)>2048 OR p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/' OR p_p256dh IS NULL OR p_p256dh !~ '^[A-Za-z0-9_-]{86,88}$' OR p_auth IS NULL OR p_auth !~ '^[A-Za-z0-9_-]{21,24}$' THEN RAISE EXCEPTION 'Invalid push subscription'; END IF;
 INSERT INTO public.push_subscriptions(endpoint,user_id,p256dh,auth_secret,preview,session_id) VALUES(p_endpoint,auth.uid(),p_p256dh,p_auth,coalesce(p_preview,false),v_session)
 ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,preview=excluded.preview,session_id=excluded.session_id,updated_at=now();
 RETURN true;
END; $$;

CREATE OR REPLACE FUNCTION public.has_push_subscription(p_endpoint text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.push_subscriptions WHERE endpoint=p_endpoint AND user_id=auth.uid() AND session_id=(auth.jwt()->>'session_id')::uuid);
$$;

CREATE OR REPLACE FUNCTION public.get_push_deliveries(p_message_id uuid) RETURNS TABLE(endpoint text,p256dh text,auth_secret text,preview boolean,chat_id uuid,title text,body text,unread_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT sub.endpoint,sub.p256dh,sub.auth_secret,sub.preview,m.chat_id,
   coalesce(c.title,sender.display_name,'Vozduxan'),left(regexp_replace(coalesce(nullif(m.content,''),CASE WHEN m.media_url IS NOT NULL THEN 'Вложение' ELSE 'Новое сообщение' END),'\|\|[^|\n]+\|\|','••••••','g'),200),
   (SELECT count(*) FROM public.messages um JOIN public.chat_members mm ON mm.chat_id=um.chat_id AND mm.user_id=cm.user_id WHERE um.sender_id<>cm.user_id AND um.created_at>mm.last_read_at AND um.expires_at>now())
 FROM public.messages m JOIN public.chats c ON c.id=m.chat_id JOIN public.chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id<>m.sender_id
 JOIN public.push_subscriptions sub ON sub.user_id=cm.user_id JOIN auth.sessions sess ON sess.id=sub.session_id AND sess.user_id=sub.user_id AND (sess.not_after IS NULL OR sess.not_after>now())
 LEFT JOIN public.profiles sender ON sender.id=m.sender_id LEFT JOIN public.chat_preferences pref ON pref.chat_id=m.chat_id AND pref.user_id=cm.user_id
 WHERE m.id=p_message_id AND m.expires_at>now() AND m.created_at>cm.last_read_at AND NOT coalesce(pref.muted,false) AND NOT EXISTS(SELECT 1 FROM public.blocked_users b WHERE b.user_id=cm.user_id AND b.blocked_id=m.sender_id);
$$;
COMMIT;
