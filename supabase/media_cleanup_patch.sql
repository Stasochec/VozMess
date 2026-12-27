-- 1.2: remove expired attachments through the Storage API with durable retries.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_net WITH SCHEMA extensions;

CREATE TABLE IF NOT EXISTS public.media_cleanup_queue (
  path TEXT PRIMARY KEY,
  queued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  retry_after TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS public.media_cleanup_config (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK(singleton),
  endpoint TEXT NOT NULL,
  token TEXT NOT NULL DEFAULT (gen_random_uuid()::TEXT || gen_random_uuid()::TEXT)
);
ALTER TABLE public.media_cleanup_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_cleanup_config ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.media_cleanup_queue,public.media_cleanup_config FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.cleanup_message_storage()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE file_path TEXT;
BEGIN
  IF OLD.media_url LIKE '%/storage/v1/object/public/chat-media/%' THEN
    file_path := split_part(OLD.media_url,'/storage/v1/object/public/chat-media/',2);
  ELSIF OLD.media_url NOT LIKE 'http%' THEN
    file_path := OLD.media_url;
  END IF;
  IF COALESCE(file_path,'') <> '' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(file_path,1));
    INSERT INTO public.media_cleanup_queue(path) VALUES(file_path) ON CONFLICT DO NOTHING;
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.validate_message_attachment()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF NEW.media_url IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.media_url,1));
    IF EXISTS(SELECT 1 FROM public.media_cleanup_queue WHERE path=NEW.media_url) OR
       EXISTS(SELECT 1 FROM public.messages WHERE media_url=NEW.media_url) OR
       NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='chat-media' AND name=NEW.media_url)
    THEN RAISE EXCEPTION 'Attachment unavailable'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_message_attachment() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS tr_validate_message_attachment ON public.messages;
CREATE TRIGGER tr_validate_message_attachment BEFORE INSERT ON public.messages
 FOR EACH ROW EXECUTE FUNCTION public.validate_message_attachment();

CREATE OR REPLACE FUNCTION public.claim_media_cleanup(p_token TEXT)
RETURNS TEXT[] LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE result TEXT[];
BEGIN
  IF NOT EXISTS(SELECT 1 FROM public.media_cleanup_config WHERE token=p_token) THEN
    RAISE EXCEPTION 'Forbidden';
  END IF;
  WITH candidates AS (
    SELECT q.path FROM public.media_cleanup_queue q
    WHERE q.retry_after<=NOW() AND NOT EXISTS (
      SELECT 1 FROM public.messages m WHERE m.media_url=q.path
      OR m.media_url LIKE '%/storage/v1/object/public/chat-media/' || q.path
    )
    ORDER BY q.queued_at LIMIT 50 FOR UPDATE SKIP LOCKED
  ), claimed AS (
    UPDATE public.media_cleanup_queue q SET retry_after=NOW()+INTERVAL '5 minutes'
    FROM candidates c WHERE q.path=c.path RETURNING q.path
  ) SELECT array_agg(path) INTO result FROM claimed;
  RETURN COALESCE(result,ARRAY[]::TEXT[]);
END;
$$;
CREATE OR REPLACE FUNCTION public.ack_media_cleanup(p_paths TEXT[])
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path=public AS $$
  DELETE FROM public.media_cleanup_queue WHERE path=ANY(p_paths);
$$;
REVOKE ALL ON FUNCTION public.claim_media_cleanup(TEXT),public.ack_media_cleanup(TEXT[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_media_cleanup(TEXT),public.ack_media_cleanup(TEXT[]) TO service_role;

CREATE OR REPLACE FUNCTION public.dispatch_media_cleanup()
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE config public.media_cleanup_config%ROWTYPE;
BEGIN
  SELECT * INTO config FROM public.media_cleanup_config WHERE singleton;
  IF config.endpoint IS NOT NULL AND EXISTS (SELECT 1 FROM public.media_cleanup_queue WHERE retry_after<=NOW()) THEN
    PERFORM net.http_post(url:=config.endpoint,
      headers:=jsonb_build_object('Content-Type','application/json','x-cleanup-token',config.token),
      body:='{}'::jsonb,timeout_milliseconds:=10000);
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.dispatch_media_cleanup() FROM PUBLIC,anon,authenticated;

SELECT cron.schedule('clean-expired-messages-hourly','* * * * *','SELECT public.delete_expired_messages()');
SELECT cron.schedule('vozduxan-media-cleanup','* * * * *','SELECT public.dispatch_media_cleanup()');
COMMIT;
NOTIFY pgrst,'reload schema';
