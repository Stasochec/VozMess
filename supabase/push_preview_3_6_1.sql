BEGIN;
CREATE TABLE vozdux_private.preview_links (
 ref uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 message_id uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
 session_id uuid NOT NULL,
 deadline timestamptz NOT NULL DEFAULT now()+interval '4 minutes'
);
ALTER TABLE vozdux_private.preview_links ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vozdux_private.preview_links FROM PUBLIC,anon,authenticated;
CREATE INDEX preview_deadline_idx ON vozdux_private.preview_links(deadline);
CREATE INDEX preview_message_idx ON vozdux_private.preview_links(message_id);
CREATE FUNCTION vozdux_private.preview_ref(mid uuid,sid uuid) RETURNS uuid LANGUAGE sql VOLATILE SET search_path='' AS $$
 DELETE FROM vozdux_private.preview_links WHERE deadline<now();
 INSERT INTO vozdux_private.preview_links(message_id,session_id) VALUES(mid,sid) RETURNING ref;
$$;
REVOKE ALL ON FUNCTION vozdux_private.preview_ref(uuid,uuid) FROM PUBLIC,anon,authenticated;
-- The worker has no access to browser localStorage. Grant access only to one encrypted payload per push.
CREATE FUNCTION public.voz_push_preview(p_ref uuid,p_message uuid) RETURNS jsonb LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path='' AS $$
 WITH ticket AS (
 DELETE FROM vozdux_private.preview_links WHERE ref=p_ref AND message_id=p_message AND deadline>now() RETURNING message_id,session_id
 )
 SELECT jsonb_build_object('id',m.id,'chat_id',m.chat_id,'sender_id',m.sender_id,'sender_key',p.sender_key,'recipients',p.recipients,'ciphertext',p.ciphertext,'media_url',m.media_url,'user_id',s.user_id,'fingerprint',k.fingerprint,'sender_fp',sk.fingerprint)
 FROM ticket t JOIN public.messages m ON m.id=t.message_id AND m.expires_at>now()
 JOIN public.secure_message_payloads p ON p.message_id=m.id
 JOIN auth.sessions s ON s.id=t.session_id AND s.user_id=ANY(p.recipients) AND (s.not_after IS NULL OR s.not_after>now())
 JOIN public.secure_user_keys k ON k.user_id=s.user_id
 JOIN public.secure_user_keys sk ON sk.user_id=m.sender_id
 WHERE public.is_chat_member(m.chat_id,s.user_id) AND EXISTS(SELECT 1 FROM public.push_subscriptions sub WHERE sub.session_id=s.id AND sub.user_id=s.user_id AND sub.preview)
 AND (s.aal='aal2' OR NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=s.user_id AND f.status='verified'));
$$;
REVOKE ALL ON FUNCTION public.voz_push_preview(uuid,uuid) FROM PUBLIC,authenticated;
GRANT EXECUTE ON FUNCTION public.voz_push_preview(uuid,uuid) TO anon;
CREATE OR REPLACE FUNCTION public.get_push_deliveries(p_message_id uuid) RETURNS TABLE(endpoint text,p256dh text,auth_secret text,preview boolean,chat_id uuid,title text,body text,unread_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT sub.endpoint,sub.p256dh,sub.auth_secret,sub.preview,m.chat_id,
   coalesce(c.title,sender.display_name,'Vozduxan'),CASE WHEN m.is_secure AND sub.preview THEN 'vx361:'||vozdux_private.preview_ref(m.id,sub.session_id) ELSE left(regexp_replace(regexp_replace(coalesce(nullif(m.content,''),CASE WHEN m.gif IS NOT NULL THEN 'GIF · ' || (m.gif->>'title') WHEN m.media_url IS NOT NULL THEN 'Вложение' ELSE 'Новое сообщение' END),'\|\|[^|\n]+\|\|','••••••','g'),':vx_[a-z]+:','✨','g'),200) END,
   (SELECT count(*) FROM public.messages um JOIN public.chat_members mm ON mm.chat_id=um.chat_id AND mm.user_id=cm.user_id WHERE um.sender_id<>cm.user_id AND um.created_at>mm.last_read_at AND um.expires_at>now())
 FROM public.messages m JOIN public.chats c ON c.id=m.chat_id JOIN public.chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id<>m.sender_id
 JOIN public.push_subscriptions sub ON sub.user_id=cm.user_id JOIN auth.sessions sess ON sess.id=sub.session_id AND sess.user_id=sub.user_id AND (sess.not_after IS NULL OR sess.not_after>now())
 LEFT JOIN public.profiles sender ON sender.id=m.sender_id LEFT JOIN public.chat_preferences pref ON pref.chat_id=m.chat_id AND pref.user_id=cm.user_id
 WHERE (sess.aal='aal2' OR NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=cm.user_id AND f.status='verified')) AND m.id=p_message_id AND m.expires_at>now() AND m.created_at>cm.last_read_at AND NOT coalesce(pref.muted,false) AND NOT EXISTS(SELECT 1 FROM public.blocked_users b WHERE b.user_id=cm.user_id AND b.blocked_id=m.sender_id);
$$;
REVOKE ALL ON FUNCTION public.get_push_deliveries(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.get_push_deliveries(uuid) TO service_role;

COMMIT;
NOTIFY pgrst,'reload schema';
