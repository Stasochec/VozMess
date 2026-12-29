BEGIN;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_secure boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS public.secure_user_keys (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{40,64}$'),
  public_key text NOT NULL CHECK (length(public_key) BETWEEN 100 AND 16000 AND public_key LIKE '-----BEGIN PGP PUBLIC KEY BLOCK-----%'),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.secure_user_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_user_keys FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.secure_user_keys TO authenticated;
CREATE POLICY secure_own_key_read ON public.secure_user_keys FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY secure_own_key_insert ON public.secure_user_keys FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));

CREATE TABLE IF NOT EXISTS public.secure_message_payloads (
  message_id uuid PRIMARY KEY REFERENCES public.messages(id) ON DELETE CASCADE,
  ciphertext text NOT NULL CHECK (length(ciphertext) BETWEEN 100 AND 262144 AND ciphertext LIKE '-----BEGIN PGP MESSAGE-----%'),
  sender_key text NOT NULL,
  recipients uuid[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 100)
);
ALTER TABLE public.secure_message_payloads ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.secure_message_payloads FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.secure_message_payloads TO authenticated;
CREATE POLICY secure_payload_read ON public.secure_message_payloads FOR SELECT TO authenticated USING (
  (SELECT auth.uid()) = ANY(recipients) AND EXISTS (
    SELECT 1 FROM public.messages m WHERE m.id=message_id AND m.is_secure AND m.expires_at>now()
  )
);
CREATE INDEX IF NOT EXISTS secure_message_history_idx ON public.messages(chat_id,created_at DESC,id DESC) WHERE is_secure;

CREATE OR REPLACE FUNCTION public.secure_chat_roster(p_chat_id uuid)
RETURNS TABLE(user_id uuid, display_name text, fingerprint text, public_key text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_chat_member(p_chat_id, auth.uid()) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  RETURN QUERY SELECT cm.user_id,
    CASE WHEN p.is_hidden AND p.id<>auth.uid() THEN 'Участник' ELSE p.display_name END,
    k.fingerprint,k.public_key
  FROM public.chat_members cm JOIN public.profiles p ON p.id=cm.user_id
  LEFT JOIN public.secure_user_keys k ON k.user_id=cm.user_id
  WHERE cm.chat_id=p_chat_id ORDER BY cm.user_id;
END; $$;
REVOKE ALL ON FUNCTION public.secure_chat_roster(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.secure_chat_roster(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.guard_secure_message()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.is_secure IS DISTINCT FROM OLD.is_secure THEN RAISE EXCEPTION 'Encryption mode is immutable'; END IF;
  IF NEW.is_secure AND (NEW.content IS DISTINCT FROM '🔒 Защищённое сообщение' OR NEW.is_system OR NEW.is_poll OR NEW.gif IS NOT NULL OR NEW.media_name IS NOT NULL OR NEW.forwarded_from_name IS NOT NULL OR NEW.reply_to_id IS NOT NULL OR NEW.album_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Secure message cannot contain plaintext metadata';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_secure_message() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER secure_message_guard BEFORE INSERT OR UPDATE ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_secure_message();

CREATE OR REPLACE FUNCTION public.send_secure_message(p_chat_id uuid,p_message_id uuid,p_ciphertext text,p_recipients uuid[],p_fingerprint text,p_media_path text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_user uuid:=auth.uid(); v_members uuid[]; v_ready bigint; v_key text;
BEGIN
  IF v_user IS NULL OR NOT public.can_post_message(p_chat_id) OR p_message_id IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::text,23));
  IF EXISTS(SELECT 1 FROM public.messages WHERE id=p_message_id AND chat_id=p_chat_id AND sender_id=v_user AND is_secure) THEN RETURN p_message_id; END IF;
  SELECT array_agg(cm.user_id ORDER BY cm.user_id), count(k.user_id) INTO v_members,v_ready FROM public.chat_members cm
  LEFT JOIN public.secure_user_keys k ON k.user_id=cm.user_id WHERE cm.chat_id=p_chat_id;
  IF v_members IS NULL OR v_ready<>cardinality(v_members) OR cardinality(v_members)>100 OR p_recipients IS DISTINCT FROM v_members THEN RAISE EXCEPTION 'Состав участников или ключи изменились. Обновите список.'; END IF;
  SELECT public_key INTO v_key FROM public.secure_user_keys WHERE user_id=v_user AND fingerprint=p_fingerprint;
  IF v_key IS NULL THEN RAISE EXCEPTION 'Ключ отправителя отсутствует'; END IF;
  IF p_media_path IS NOT NULL AND (p_media_path<>p_chat_id::text||'/'||v_user::text||'/'||p_message_id::text||'.pgp' OR NOT EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='chat-media' AND name=p_media_path)) THEN RAISE EXCEPTION 'Invalid encrypted attachment'; END IF;
  INSERT INTO public.messages(id,chat_id,sender_id,content,is_secure,media_url,media_type,expires_at)
    VALUES(p_message_id,p_chat_id,v_user,'🔒 Защищённое сообщение',true,p_media_path,CASE WHEN p_media_path IS NOT NULL THEN 'file' END,now()+interval '14 days');
  INSERT INTO public.secure_message_payloads(message_id,ciphertext,sender_key,recipients) VALUES(p_message_id,p_ciphertext,v_key,v_members);
  RETURN p_message_id;
END; $$;
REVOKE ALL ON FUNCTION public.send_secure_message(uuid,uuid,text,uuid[],text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_secure_message(uuid,uuid,text,uuid[],text,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.get_secure_messages(p_chat_id uuid,p_before timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL)
RETURNS TABLE(id uuid,chat_id uuid,sender_id uuid,created_at timestamptz,expires_at timestamptz,media_url text,ciphertext text,sender_key text,recipients uuid[])
LANGUAGE sql STABLE SECURITY INVOKER SET search_path='' AS $$
  SELECT m.id,m.chat_id,m.sender_id,m.created_at,m.expires_at,m.media_url,s.ciphertext,s.sender_key,s.recipients
  FROM public.messages m JOIN public.secure_message_payloads s ON s.message_id=m.id
  WHERE m.chat_id=p_chat_id AND m.is_secure AND m.expires_at>now() AND (p_before IS NULL OR (m.created_at,m.id)<(p_before,p_before_id))
  ORDER BY m.created_at DESC,m.id DESC LIMIT 30;
$$;
REVOKE ALL ON FUNCTION public.get_secure_messages(uuid,timestamptz,uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_secure_messages(uuid,timestamptz,uuid) TO authenticated;

-- The existing attachment cleanup and message lifetime apply to encrypted files too.
CREATE OR REPLACE FUNCTION public.forward_message(p_source_id uuid,p_target_id uuid,p_message_id uuid,p_media_path text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user uuid:=auth.uid(); src public.messages%ROWTYPE; author text;
BEGIN
  IF v_user IS NULL OR NOT public.can_post_message(p_target_id) OR p_message_id IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::text,2));
  IF EXISTS(SELECT 1 FROM public.messages m WHERE m.id=p_message_id AND m.chat_id=p_target_id AND m.sender_id=v_user AND m.forwarded_from_name IS NOT NULL) THEN RETURN p_message_id; END IF;
  SELECT * INTO src FROM public.messages m WHERE m.id=p_source_id AND m.expires_at>now() AND NOT m.is_system AND NOT m.is_secure AND public.is_chat_member(m.chat_id,v_user);
  IF NOT FOUND THEN RAISE EXCEPTION 'Message unavailable'; END IF;
  IF (src.media_url IS NULL) IS DISTINCT FROM (p_media_path IS NULL) THEN RAISE EXCEPTION 'Attachment required'; END IF;
  SELECT CASE WHEN p.is_hidden AND p.id<>v_user AND public.get_my_role() NOT IN ('owner','moderator') THEN 'Пользователь' ELSE p.display_name END INTO author FROM public.profiles p WHERE p.id=src.sender_id;
  INSERT INTO public.messages(id,chat_id,sender_id,content,media_url,media_type,media_name,media_size,forwarded_from_name,expires_at,gif)
  VALUES(p_message_id,p_target_id,v_user,src.content,p_media_path,src.media_type,src.media_name,src.media_size,COALESCE(src.forwarded_from_name,author,'Пользователь'),src.expires_at,src.gif);
  RETURN p_message_id;
END; $$;
REVOKE ALL ON FUNCTION public.forward_message(uuid,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.forward_message(uuid,uuid,uuid,text) TO authenticated;

CREATE OR REPLACE FUNCTION public.search_messages(p_query text DEFAULT '',p_chat_id uuid DEFAULT NULL,p_kind text DEFAULT 'all',p_before_created_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL,p_limit integer DEFAULT 30)
RETURNS TABLE(id uuid,chat_id uuid,sender_id uuid,sender_name text,content text,media_url text,media_type text,media_name text,media_size bigint,created_at timestamptz,expires_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT m.id,m.chat_id,m.sender_id,p.display_name,m.content,coalesce(m.media_url,m.gif->>'url'),m.media_type,coalesce(m.media_name,m.gif->>'title'),m.media_size,m.created_at,m.expires_at
  FROM public.messages m LEFT JOIN public.profiles p ON p.id=m.sender_id
  WHERE auth.uid() IS NOT NULL AND NOT m.is_secure AND m.expires_at>now() AND (p_chat_id IS NULL OR m.chat_id=p_chat_id)
    AND p_kind IN ('all','images','files','links')
    AND (p_kind='all' OR (p_kind='images' AND (m.media_url IS NOT NULL OR m.gif IS NOT NULL) AND coalesce(m.media_type,'image')='image') OR (p_kind='files' AND m.media_url IS NOT NULL AND m.media_type='file') OR (p_kind='links' AND m.content ~* 'https?://'))
    AND ((p_kind<>'all' AND coalesce(btrim(p_query),'')='') OR (char_length(btrim(p_query)) BETWEEN 2 AND 200 AND (strpos(lower(coalesce(m.content,'')),lower(btrim(p_query)))>0 OR strpos(lower(coalesce(m.media_name,m.gif->>'title','')),lower(btrim(p_query)))>0)))
    AND (p_before_created_at IS NULL OR (p_before_id IS NOT NULL AND (m.created_at,m.id)<(p_before_created_at,p_before_id)))
  ORDER BY m.created_at DESC,m.id DESC LIMIT least(greatest(coalesce(p_limit,30),1),50);
$$;
REVOKE ALL ON FUNCTION public.search_messages(text,uuid,text,timestamptz,uuid,integer) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.search_messages(text,uuid,text,timestamptz,uuid,integer) TO authenticated;

COMMIT;
NOTIFY pgrst,'reload schema';
