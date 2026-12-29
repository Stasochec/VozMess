BEGIN;
CREATE SCHEMA IF NOT EXISTS vozdux_private;
REVOKE ALL ON SCHEMA vozdux_private FROM PUBLIC,anon,authenticated;

CREATE TABLE vozdux_private.key_backup (
 owner_id uuid PRIMARY KEY REFERENCES public.secure_user_keys(user_id) ON DELETE CASCADE,
 fingerprint text NOT NULL,
 salt text NOT NULL CHECK (salt ~ '^[A-Za-z0-9+/]{22}==$'),
 nonce text NOT NULL CHECK (nonce ~ '^[A-Za-z0-9+/]{16}$'),
 sealed text NOT NULL CHECK (length(sealed) BETWEEN 200 AND 32000 AND sealed ~ '^[A-Za-z0-9+/]+=*$'),
 updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE vozdux_private.key_backup ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON vozdux_private.key_backup FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.voz_session_state() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE
 WHEN auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=(auth.jwt()->>'session_id')::uuid AND s.user_id=auth.uid() AND (s.not_after IS NULL OR s.not_after>now())) THEN 'expired'
 WHEN coalesce(auth.jwt()->>'aal','aal1')<>'aal2' AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=auth.uid() AND f.status='verified') THEN 'mfa'
 ELSE 'ok' END;
$$;
REVOKE ALL ON FUNCTION public.voz_session_state() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.voz_session_state() TO authenticated;

CREATE FUNCTION public.voz_guard_request() RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE state text;
BEGIN
 IF current_user='authenticated' THEN
   state:=public.voz_session_state();
   IF state='expired' THEN RAISE SQLSTATE 'PT403' USING MESSAGE='voz_session_expired'; END IF;
   IF state='mfa' THEN RAISE SQLSTATE 'PT403' USING MESSAGE='voz_mfa_required'; END IF;
 END IF;
END; $$;
REVOKE ALL ON FUNCTION public.voz_guard_request() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.voz_guard_request() TO authenticated,anon,service_role;

CREATE FUNCTION public.voz_get_backup() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.voz_session_state()<>'ok' THEN RAISE EXCEPTION 'Session verification required'; END IF;
 RETURN (SELECT jsonb_build_object('fingerprint',fingerprint,'salt',salt,'nonce',nonce,'sealed',sealed) FROM vozdux_private.key_backup WHERE owner_id=auth.uid());
END; $$;
CREATE FUNCTION public.voz_save_backup(p_fingerprint text,p_salt text,p_nonce text,p_sealed text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.voz_session_state()<>'ok' OR NOT EXISTS(SELECT 1 FROM public.secure_user_keys WHERE user_id=auth.uid() AND fingerprint=p_fingerprint) THEN RAISE EXCEPTION 'Session verification required'; END IF;
 INSERT INTO vozdux_private.key_backup(owner_id,fingerprint,salt,nonce,sealed)
 VALUES(auth.uid(),p_fingerprint,p_salt,p_nonce,p_sealed)
 ON CONFLICT(owner_id) DO UPDATE SET salt=excluded.salt,nonce=excluded.nonce,sealed=excluded.sealed,updated_at=now();
END; $$;

CREATE FUNCTION public.voz_devices() RETURNS TABLE(id uuid,created_at timestamptz,updated_at timestamptz,user_agent text,is_current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT s.id,s.created_at,s.updated_at,s.user_agent,s.id=(auth.jwt()->>'session_id')::uuid AS is_current
 FROM auth.sessions s WHERE s.user_id=auth.uid() AND public.voz_session_state()='ok' AND (s.not_after IS NULL OR s.not_after>now())
 ORDER BY is_current DESC,s.updated_at DESC NULLS LAST;
$$;
CREATE FUNCTION public.voz_end_session(p_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.voz_session_state()<>'ok' OR p_id IS NULL OR p_id=(auth.jwt()->>'session_id')::uuid THEN RAISE EXCEPTION 'Invalid session'; END IF;
 DELETE FROM auth.sessions WHERE id=p_id AND user_id=auth.uid();
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM public.push_subscriptions WHERE session_id=p_id AND user_id=auth.uid();
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION public.voz_get_backup(),public.voz_save_backup(text,text,text,text),public.voz_devices(),public.voz_end_session(uuid) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.voz_get_backup(),public.voz_save_backup(text,text,text,text),public.voz_devices(),public.voz_end_session(uuid) TO authenticated;

-- Realtime and Storage run outside PostgREST.
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['public.messages','public.secure_message_payloads','public.encrypted_activity','public.scheduled_text_messages','public.secure_user_keys','public.chat_members','public.chats','public.chat_drafts','public.channel_comments','storage.objects'] LOOP
 EXECUTE format('CREATE POLICY session_verified_361 ON %s AS RESTRICTIVE FOR ALL TO authenticated USING ((select public.voz_session_state())=''ok'') WITH CHECK ((select public.voz_session_state())=''ok'')',t);
 END LOOP;
END; $$;
ALTER ROLE authenticator SET pgrst.db_pre_request = 'public.voz_guard_request';
NOTIFY pgrst,'reload config';
COMMIT;
NOTIFY pgrst,'reload schema';
