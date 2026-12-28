BEGIN;
CREATE TABLE IF NOT EXISTS public.push_config (
  id boolean PRIMARY KEY DEFAULT true CHECK(id),
  secret text NOT NULL DEFAULT gen_random_uuid()::text || gen_random_uuid()::text,
  public_key text, private_key text
);
INSERT INTO public.push_config(id) VALUES(true) ON CONFLICT DO NOTHING;
ALTER TABLE public.push_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_config FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.push_config TO service_role;

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  endpoint text PRIMARY KEY CHECK(char_length(endpoint) <= 2048),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  p256dh text NOT NULL, auth_secret text NOT NULL,
  preview boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON public.push_subscriptions(user_id);
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_subscriptions FROM PUBLIC, anon, authenticated;
GRANT SELECT, DELETE ON public.push_subscriptions TO service_role;

CREATE OR REPLACE FUNCTION public.get_push_public_key() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
  SELECT public_key FROM public.push_config WHERE id=true AND auth.uid() IS NOT NULL;
$$;
CREATE OR REPLACE FUNCTION public.register_push(p_endpoint text,p_p256dh text,p_auth text,p_preview boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR p_endpoint IS NULL OR char_length(p_endpoint)>2048 OR p_endpoint !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)/' OR p_p256dh !~ '^[A-Za-z0-9_-]{86,88}$' OR p_auth !~ '^[A-Za-z0-9_-]{21,24}$' THEN RAISE EXCEPTION 'Invalid push subscription'; END IF;
 INSERT INTO public.push_subscriptions(endpoint,user_id,p256dh,auth_secret,preview) VALUES(p_endpoint,auth.uid(),p_p256dh,p_auth,coalesce(p_preview,false))
 ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id,p256dh=excluded.p256dh,auth_secret=excluded.auth_secret,preview=excluded.preview,updated_at=now();
 RETURN true;
END; $$;
CREATE OR REPLACE FUNCTION public.unregister_push(p_endpoint text) RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 WITH removed AS (DELETE FROM public.push_subscriptions WHERE endpoint=p_endpoint AND user_id=auth.uid() RETURNING 1) SELECT EXISTS(SELECT 1 FROM removed);
$$;
CREATE OR REPLACE FUNCTION public.has_push_subscription(p_endpoint text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.push_subscriptions WHERE endpoint=p_endpoint AND user_id=auth.uid());
$$;
REVOKE ALL ON FUNCTION public.get_push_public_key(),public.register_push(text,text,text,boolean),public.unregister_push(text),public.has_push_subscription(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_push_public_key(),public.register_push(text,text,text,boolean),public.unregister_push(text),public.has_push_subscription(text) TO authenticated;

CREATE TABLE IF NOT EXISTS public.push_jobs (
  message_id uuid PRIMARY KEY REFERENCES public.messages(id) ON DELETE CASCADE,
  created_at timestamptz DEFAULT now() NOT NULL,
  claimed_at timestamptz,
  attempts int DEFAULT 0 NOT NULL
);
ALTER TABLE public.push_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.push_jobs FROM PUBLIC,anon,authenticated;
GRANT SELECT,UPDATE,DELETE ON public.push_jobs TO service_role;
CREATE OR REPLACE FUNCTION public.enqueue_push() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.chat_members cm JOIN public.push_subscriptions s ON s.user_id=cm.user_id WHERE cm.chat_id=NEW.chat_id AND cm.user_id<>NEW.sender_id) THEN
   INSERT INTO public.push_jobs(message_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enqueue_push() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS release3_enqueue_push ON public.messages;
CREATE TRIGGER release3_enqueue_push AFTER INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.enqueue_push();

CREATE OR REPLACE FUNCTION public.claim_push_jobs() RETURNS TABLE(message_id uuid) LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
  UPDATE public.push_jobs j SET claimed_at=now(),attempts=attempts+1 WHERE j.message_id IN (
    SELECT x.message_id FROM public.push_jobs x WHERE x.created_at>now()-interval '10 minutes' AND x.attempts<3 AND (x.claimed_at IS NULL OR x.claimed_at<now()-interval '2 minutes')
    ORDER BY x.created_at LIMIT 20 FOR UPDATE SKIP LOCKED
  ) RETURNING j.message_id;
$$;
CREATE OR REPLACE FUNCTION public.get_push_deliveries(p_message_id uuid) RETURNS TABLE(endpoint text,p256dh text,auth_secret text,preview boolean,chat_id uuid,title text,body text,unread_count bigint)
LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT sub.endpoint,sub.p256dh,sub.auth_secret,sub.preview,m.chat_id,
   coalesce(c.title,sender.display_name,'Vozduxan'),left(coalesce(nullif(m.content,''),CASE WHEN m.media_url IS NOT NULL THEN 'Вложение' ELSE 'Новое сообщение' END),200),
   (SELECT count(*) FROM public.messages um JOIN public.chat_members mm ON mm.chat_id=um.chat_id AND mm.user_id=cm.user_id WHERE um.sender_id<>cm.user_id AND um.created_at>mm.last_read_at AND um.expires_at>now())
 FROM public.messages m JOIN public.chats c ON c.id=m.chat_id JOIN public.chat_members cm ON cm.chat_id=m.chat_id AND cm.user_id<>m.sender_id
 JOIN public.push_subscriptions sub ON sub.user_id=cm.user_id LEFT JOIN public.profiles sender ON sender.id=m.sender_id
 LEFT JOIN public.chat_preferences pref ON pref.chat_id=m.chat_id AND pref.user_id=cm.user_id
 WHERE m.id=p_message_id AND m.expires_at>now() AND m.created_at>cm.last_read_at AND NOT coalesce(pref.muted,false) AND NOT EXISTS(SELECT 1 FROM public.blocked_users b WHERE b.user_id=cm.user_id AND b.blocked_id=m.sender_id);
$$;
REVOKE ALL ON FUNCTION public.claim_push_jobs(),public.get_push_deliveries(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_push_jobs(),public.get_push_deliveries(uuid) TO service_role;

SELECT cron.schedule('vozduxan-push-dispatch','* * * * *', $job$
  DELETE FROM public.push_jobs WHERE created_at<now()-interval '10 minutes' OR (attempts>=3 AND claimed_at<now()-interval '2 minutes');
  SELECT net.http_post(url:='https://mofrwkqwddidyqetrnty.supabase.co/functions/v1/push-dispatch', headers:=jsonb_build_object('Content-Type','application/json','x-vozdux-push-secret',secret), body:='{}'::jsonb, timeout_milliseconds:=30000)
  FROM public.push_config WHERE id=true AND (public_key IS NULL OR EXISTS(SELECT 1 FROM public.push_jobs WHERE attempts<3 AND (claimed_at IS NULL OR claimed_at<now()-interval '2 minutes')));
$job$);
COMMIT;
