BEGIN;
CREATE TABLE public.encrypted_activity (
 id uuid PRIMARY KEY,
 target uuid NOT NULL REFERENCES public.messages(id) ON DELETE CASCADE,
 sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(),
 sender_key text NOT NULL,
 recipients uuid[] NOT NULL,
 ciphertext text NOT NULL CHECK(length(ciphertext) BETWEEN 100 AND 262144 AND ciphertext LIKE '-----BEGIN PGP MESSAGE-----%')
);
CREATE INDEX encrypted_activity_target ON public.encrypted_activity(target,created_at);
ALTER TABLE public.encrypted_activity ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.encrypted_activity FROM PUBLIC,anon,authenticated;
GRANT SELECT,DELETE ON public.encrypted_activity TO authenticated;
CREATE POLICY activity_read ON public.encrypted_activity FOR SELECT TO authenticated USING (
 (SELECT auth.uid())=ANY(recipients) AND EXISTS(SELECT 1 FROM public.messages m WHERE m.id=target AND m.expires_at>now() AND public.is_chat_member(m.chat_id,auth.uid()))
);
CREATE POLICY activity_delete ON public.encrypted_activity FOR DELETE TO authenticated USING (
 EXISTS(SELECT 1 FROM public.messages m WHERE m.id=target AND public.is_chat_member(m.chat_id,auth.uid()) AND (encrypted_activity.sender_id=auth.uid() OR public.is_chat_admin(m.chat_id,auth.uid())))
);
CREATE OR REPLACE FUNCTION public.add_encrypted_activity(p_chat_id uuid,p_target uuid,p_id uuid,p_ciphertext text,p_recipients uuid[],p_fingerprint text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_user uuid:=auth.uid(); v_members uuid[]; v_key text;
BEGIN
 IF v_user IS NULL OR NOT public.is_chat_member(p_chat_id,v_user) OR NOT EXISTS(
 SELECT 1 FROM public.messages m WHERE m.chat_id=p_chat_id AND m.id=p_target AND m.expires_at>now() AND NOT m.is_system
 AND (NOT m.is_secure OR EXISTS(SELECT 1 FROM public.secure_message_payloads s WHERE s.message_id=m.id AND v_user=ANY(s.recipients)))) THEN RAISE EXCEPTION 'Forbidden'; END IF;
 SELECT array_agg(cm.user_id ORDER BY cm.user_id) INTO v_members FROM public.chat_members cm WHERE cm.chat_id=p_chat_id;
 IF p_recipients IS DISTINCT FROM v_members OR cardinality(v_members)>100 OR EXISTS(
 SELECT 1 FROM public.blocked_users b JOIN public.chats c ON c.id=p_chat_id WHERE c.type='direct' AND b.user_id=ANY(v_members) AND b.blocked_id=ANY(v_members)) THEN RAISE EXCEPTION 'Recipients changed'; END IF;
 SELECT public_key INTO STRICT v_key FROM public.secure_user_keys WHERE user_id=v_user AND fingerprint=p_fingerprint;
 INSERT INTO public.encrypted_activity(id,target,sender_id,sender_key,recipients,ciphertext) VALUES(p_id,p_target,v_user,v_key,v_members,p_ciphertext);
 RETURN p_id;
END; $$;
REVOKE ALL ON FUNCTION public.add_encrypted_activity(uuid,uuid,uuid,text,uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.add_encrypted_activity(uuid,uuid,uuid,text,uuid[],text) TO authenticated;
ALTER PUBLICATION supabase_realtime ADD TABLE public.encrypted_activity;
COMMIT;
NOTIFY pgrst,'reload schema';
