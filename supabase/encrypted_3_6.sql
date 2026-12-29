BEGIN;
ALTER TABLE public.scheduled_text_messages ADD COLUMN ciphertext text, ADD COLUMN recipients uuid[];
CREATE OR REPLACE FUNCTION public.send_encrypted_message(p_chat_id uuid,p_message_id uuid,p_ciphertext text,p_recipients uuid[],p_fingerprint text,p_media_path text, p_silent boolean, p_deliver_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_user uuid:=auth.uid(); v_members uuid[]; v_ready bigint; v_key text;
BEGIN
  IF v_user IS NULL OR NOT public.can_post_message(p_chat_id) OR p_message_id IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_ciphertext IS NULL OR length(p_ciphertext) NOT BETWEEN 100 AND 262144 OR p_ciphertext NOT LIKE '-----BEGIN PGP MESSAGE-----%' THEN RAISE EXCEPTION 'Expected encrypted content'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::text,23));
  IF EXISTS(SELECT 1 FROM public.messages WHERE id=p_message_id AND chat_id=p_chat_id AND sender_id=v_user AND is_secure) THEN RETURN p_message_id; END IF;
  SELECT array_agg(cm.user_id ORDER BY cm.user_id), count(k.user_id) INTO v_members,v_ready FROM public.chat_members cm
  LEFT JOIN public.secure_user_keys k ON k.user_id=cm.user_id WHERE cm.chat_id=p_chat_id;
  IF v_members IS NULL OR v_ready<>cardinality(v_members) OR cardinality(v_members)>100 OR p_recipients IS DISTINCT FROM v_members THEN RAISE EXCEPTION 'Состав участников или ключи изменились. Обновите список.'; END IF;
  SELECT public_key INTO v_key FROM public.secure_user_keys WHERE user_id=v_user AND fingerprint=p_fingerprint;
  IF v_key IS NULL THEN RAISE EXCEPTION 'Ключ отправителя отсутствует'; END IF;
  IF p_media_path IS NOT NULL AND (p_media_path<>p_chat_id::text||'/'||v_user::text||'/'||p_message_id::text||'.pgp' OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='chat-media' AND name=p_media_path)) THEN RAISE EXCEPTION 'Invalid encrypted attachment'; END IF;
  IF EXISTS(SELECT 1 FROM public.chats c JOIN public.chat_members cm ON cm.chat_id=c.id WHERE c.id=p_chat_id AND c.admins_only AND cm.user_id=v_user AND cm.role NOT IN ('owner','admin')) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_deliver_at IS NOT NULL THEN
    IF p_media_path IS NOT NULL OR p_deliver_at<=now()+interval '10 seconds' OR p_deliver_at>now()+interval '30 days' THEN RAISE EXCEPTION 'Invalid schedule'; END IF;
    INSERT INTO public.scheduled_text_messages(id,chat_id,sender_id,content,deliver_at,is_silent,ciphertext,recipients)
    VALUES(p_message_id,p_chat_id,v_user,'🔒 Защищённое сообщение',p_deliver_at,p_silent,p_ciphertext,v_members);
    RETURN p_message_id;
  END IF;
  INSERT INTO public.messages(id,chat_id,sender_id,content,is_secure,is_silent,media_url,media_type,expires_at)
    VALUES(p_message_id,p_chat_id,v_user,'🔒 Защищённое сообщение',true,p_silent,p_media_path,CASE WHEN p_media_path IS NOT NULL THEN 'file' END,now()+interval '14 days');
  INSERT INTO public.secure_message_payloads(message_id,ciphertext,sender_key,recipients) VALUES(p_message_id,p_ciphertext,v_key,v_members);
  RETURN p_message_id;
END; $$;
REVOKE ALL ON FUNCTION public.send_encrypted_message(uuid,uuid,text,uuid[],text,text,boolean,timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_encrypted_message(uuid,uuid,text,uuid[],text,text,boolean,timestamptz) TO authenticated;


CREATE OR REPLACE FUNCTION public.deliver_scheduled_text_messages() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.scheduled_text_messages%ROWTYPE; sent integer:=0;
BEGIN
  FOR job IN SELECT * FROM public.scheduled_text_messages WHERE deliver_at<=now() AND NOT failed ORDER BY deliver_at LIMIT 50 FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      IF NOT EXISTS(SELECT 1 FROM public.chat_members cm JOIN public.chats c ON c.id=cm.chat_id WHERE cm.chat_id=job.chat_id AND cm.user_id=job.sender_id AND ((c.type<>'channel' AND NOT c.admins_only) OR cm.role IN ('owner','admin'))) THEN RAISE EXCEPTION 'Forbidden'; END IF;
      IF job.ciphertext IS NULL OR job.recipients IS DISTINCT FROM (SELECT array_agg(cm.user_id ORDER BY cm.user_id) FROM public.chat_members cm WHERE cm.chat_id=job.chat_id) THEN RAISE EXCEPTION 'Recipients changed'; END IF;
      INSERT INTO public.messages(id,chat_id,sender_id,content,is_secure,is_silent,expires_at) VALUES(job.id,job.chat_id,job.sender_id,job.content,true,job.is_silent,now()+interval '14 days');
      INSERT INTO public.secure_message_payloads(message_id,ciphertext,sender_key,recipients)
      VALUES(job.id,job.ciphertext,(SELECT public_key FROM public.secure_user_keys WHERE user_id=job.sender_id),job.recipients);
      DELETE FROM public.scheduled_text_messages WHERE id=job.id;
      sent:=sent+1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.scheduled_text_messages SET failed=true WHERE id=job.id;
    END;
  END LOOP;
  DELETE FROM public.scheduled_text_messages WHERE deliver_at<now()-interval '14 days';
  RETURN sent;
END; $$;
REVOKE ALL ON FUNCTION public.deliver_scheduled_text_messages() FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.enqueue_push() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT NEW.is_silent AND EXISTS(SELECT 1 FROM public.chat_members cm JOIN public.push_subscriptions s ON s.user_id=cm.user_id WHERE cm.chat_id=NEW.chat_id AND cm.user_id<>NEW.sender_id) THEN
    INSERT INTO public.push_jobs(message_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
    -- pg_net starts after commit. The minute job remains a retry path.
    BEGIN
      PERFORM net.http_post(url:='https://mofrwkqwddidyqetrnty.supabase.co/functions/v1/push-dispatch', headers:=jsonb_build_object('Content-Type','application/json','x-vozdux-push-secret',secret), body:='{}'::jsonb, timeout_milliseconds:=30000) FROM public.push_config WHERE id=true AND public_key IS NOT NULL;
    EXCEPTION WHEN OTHERS THEN NULL;
    END;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enqueue_push() FROM PUBLIC,anon,authenticated;


COMMIT;
NOTIFY pgrst,'reload schema';
