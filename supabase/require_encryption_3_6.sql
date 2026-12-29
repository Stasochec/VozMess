BEGIN;
-- Apply after clients on Pages have been updated. Keep existing history readable.
CREATE OR REPLACE FUNCTION public.require_encrypted_post() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF NEW.is_system THEN RETURN NEW; END IF;
 IF NOT NEW.is_secure AND (TG_OP='INSERT' OR NEW.content IS DISTINCT FROM OLD.content OR NEW.gif IS DISTINCT FROM OLD.gif OR NEW.media_url IS DISTINCT FROM OLD.media_url) THEN
   RAISE EXCEPTION 'Обновите Vozduxan до версии 3.6 для отправки сообщений';
 END IF;
 IF NEW.is_secure AND (NEW.reply_quote IS NOT NULL OR NEW.media_size IS NOT NULL OR
   (NEW.media_url IS NOT NULL AND NEW.media_url<>NEW.chat_id::text||'/'||NEW.sender_id::text||'/'||NEW.id::text||'.pgp')) THEN
   RAISE EXCEPTION 'Encrypted payload required';
 END IF;
 RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.require_encrypted_post() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER require_encrypted_post BEFORE INSERT OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.require_encrypted_post();
REVOKE EXECUTE ON FUNCTION public.schedule_text_message(uuid,uuid,text,timestamptz,boolean),public.save_chat_draft(uuid,text,bigint) FROM PUBLIC,anon,authenticated;
REVOKE INSERT(message_id,user_id,content) ON public.channel_comments FROM authenticated;
COMMIT;
NOTIFY pgrst,'reload schema';
