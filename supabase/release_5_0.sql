BEGIN;

-- No new tables are exposed through PostgREST.
CREATE TABLE vozdux_private.community_options (
 chat_id uuid PRIMARY KEY REFERENCES public.chats ON DELETE CASCADE,
 approval boolean NOT NULL DEFAULT false,
 comments boolean NOT NULL DEFAULT true
);
CREATE TABLE vozdux_private.join_requests (
 chat_id uuid REFERENCES public.chats ON DELETE CASCADE,
 person uuid REFERENCES public.profiles ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(chat_id,person)
);
CREATE INDEX join_requests_person ON vozdux_private.join_requests(person);
CREATE TABLE vozdux_private.community_log (
 chat_id uuid REFERENCES public.chats ON DELETE CASCADE, actor uuid, person uuid,
 action text NOT NULL, at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX community_log_date ON vozdux_private.community_log(chat_id,at DESC);

CREATE FUNCTION vozdux_private.log_member() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE chat uuid:=coalesce(new.chat_id,old.chat_id); who uuid:=coalesce(new.user_id,old.user_id);
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT FROM public.chats WHERE id=chat AND type IN ('group','channel')) THEN RETURN NULL; END IF;
 IF tg_op='INSERT' THEN DELETE FROM vozdux_private.join_requests WHERE chat_id=chat AND person=who; END IF;
 INSERT INTO vozdux_private.community_log VALUES(chat,auth.uid(),who,CASE tg_op WHEN 'INSERT' THEN 'Вступление' WHEN 'DELETE' THEN 'Выход или исключение' ELSE 'Изменение прав' END);
 RETURN NULL;
END; $$;
CREATE TRIGGER community_member AFTER INSERT OR DELETE OR UPDATE OF role,can_pin,can_edit_info ON public.chat_members FOR EACH ROW EXECUTE FUNCTION vozdux_private.log_member();

CREATE FUNCTION public.community_tools(p_chat uuid,p_action text DEFAULT 'view',p_person uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); title text; channel boolean;
BEGIN
 SELECT type='channel' INTO channel FROM public.chats WHERE id=p_chat AND type IN ('group','channel');
 IF uid IS NULL OR channel IS NULL OR public.voz_session_state()<>'ok' OR public.is_chat_admin(p_chat,uid) IS NOT TRUE THEN RAISE EXCEPTION 'Forbidden'; END IF;
 IF p_action IN ('approve','reject') THEN
   DELETE FROM vozdux_private.join_requests WHERE chat_id=p_chat AND person=p_person;
   IF NOT FOUND THEN RAISE EXCEPTION 'Request already processed'; END IF;
   IF p_action='approve' THEN
     INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(p_chat,p_person,'member') ON CONFLICT DO NOTHING;
     title:='Заявка принята';
   ELSE title:='Заявка отклонена'; END IF;
 ELSIF p_action IN ('manual','auto') THEN
   INSERT INTO vozdux_private.community_options(chat_id,approval) VALUES(p_chat,p_action='manual')
   ON CONFLICT(chat_id) DO UPDATE SET approval=excluded.approval;
   title:=CASE p_action WHEN 'manual' THEN 'Включены заявки' ELSE 'Вход по ссылке' END;
 ELSIF channel AND p_action IN ('open','close') THEN
   INSERT INTO vozdux_private.community_options(chat_id,comments) VALUES(p_chat,p_action='open')
   ON CONFLICT(chat_id) DO UPDATE SET comments=excluded.comments;
   title:=CASE p_action WHEN 'open' THEN 'Открыты комментарии' ELSE 'Закрыты комментарии' END;
 ELSIF p_action IS DISTINCT FROM 'view' THEN RAISE EXCEPTION 'Unknown operation';
 END IF;
 IF title IS NOT NULL THEN INSERT INTO vozdux_private.community_log VALUES(p_chat,uid,CASE WHEN p_action IN ('approve','reject') THEN p_person END,title); END IF;
 RETURN jsonb_build_object(
 'approval',coalesce((SELECT approval FROM vozdux_private.community_options WHERE chat_id=p_chat),false),
 'comments',coalesce((SELECT comments FROM vozdux_private.community_options WHERE chat_id=p_chat),true),
 'requests',(SELECT jsonb_agg(r) FROM (SELECT p.id,p.display_name AS name,p.username FROM vozdux_private.join_requests j JOIN public.profiles p ON p.id=j.person WHERE j.chat_id=p_chat ORDER BY j.created_at LIMIT 50)r),
 'log',(SELECT jsonb_agg(r) FROM (SELECT l.action,l.at,a.display_name AS actor,p.display_name AS person FROM vozdux_private.community_log l LEFT JOIN public.profiles a ON a.id=l.actor LEFT JOIN public.profiles p ON p.id=l.person WHERE l.chat_id=p_chat ORDER BY l.at DESC LIMIT 50)r));
END; $$;

CREATE FUNCTION vozdux_private.request_join(chat uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.voz_session_state()<>'ok' THEN RAISE EXCEPTION 'Forbidden'; END IF;
 IF public.is_chat_member(chat,auth.uid()) THEN RETURN true; END IF;
 IF (SELECT approval FROM vozdux_private.community_options WHERE chat_id=chat FOR SHARE) THEN
  INSERT INTO vozdux_private.join_requests(chat_id,person) VALUES(chat,auth.uid()) ON CONFLICT DO NOTHING;
  RETURN false;
 END IF;
 INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(chat,auth.uid(),'member') ON CONFLICT DO NOTHING;
 RETURN true;
END; $$;
CREATE OR REPLACE FUNCTION public.join_group_invite(p_token uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE result uuid;
BEGIN
 SELECT chat_id INTO result FROM public.group_invites WHERE token=p_token FOR SHARE;
 IF result IS NULL OR auth.uid() IS NULL THEN RETURN NULL; END IF;
 IF NOT vozdux_private.request_join(result) THEN RETURN '00000000-0000-0000-0000-000000000000'; END IF;
 RETURN result;
END; $$;
CREATE OR REPLACE FUNCTION public.join_group_by_link(p_chat_id uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RETURN false; END IF;
 IF public.is_chat_member(p_chat_id,auth.uid()) THEN RETURN true; END IF;
 IF NOT EXISTS(SELECT FROM public.chats WHERE id=p_chat_id AND type='group' AND NOT coalesce(is_private,false))
 OR EXISTS(SELECT FROM public.group_invites WHERE chat_id=p_chat_id) THEN RETURN false; END IF;
 IF NOT vozdux_private.request_join(p_chat_id) THEN RETURN NULL; END IF;
 RETURN true;
END; $$;

-- Encrypted comments use an explicit operation. Old activity is preserved.
ALTER TABLE public.encrypted_activity ADD COLUMN is_comment boolean;
ALTER TABLE public.encrypted_activity ALTER COLUMN is_comment SET DEFAULT false;
CREATE FUNCTION public.comments_enabled(p_chat uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT public.voz_session_state()='ok' AND public.is_chat_member(p_chat,auth.uid()) AND
 NOT EXISTS(SELECT FROM vozdux_private.community_options WHERE chat_id=p_chat AND NOT comments);
$$;
CREATE POLICY comments_gate ON public.channel_comments AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (EXISTS(SELECT FROM public.messages m WHERE m.id=message_id AND public.comments_enabled(m.chat_id)));
CREATE FUNCTION public.add_channel_comment(p_chat_id uuid,p_target uuid,p_id uuid,p_ciphertext text,p_recipients uuid[],p_fingerprint text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF public.comments_enabled(p_chat_id) IS NOT TRUE OR NOT EXISTS(SELECT FROM public.chats WHERE id=p_chat_id AND type='channel') THEN RAISE EXCEPTION 'Comments closed'; END IF;
 PERFORM public.add_encrypted_activity(p_chat_id,p_target,p_id,p_ciphertext,p_recipients,p_fingerprint);
 UPDATE public.encrypted_activity SET is_comment=true WHERE id=p_id;
 RETURN p_id;
END; $$;

CREATE OR REPLACE FUNCTION public.set_plus_look(p_style jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v jsonb; uid uuid:=auth.uid();
BEGIN
 IF NOT public.has_plus_40() OR public.voz_session_state()<>'ok' OR jsonb_typeof(p_style)<>'object' OR length(p_style::text)>2048 THEN RAISE EXCEPTION 'V++ required'; END IF;
 IF coalesce(p_style->>'tone','') NOT IN ('default','orange','sea','iris','rose','blue')
 OR coalesce(p_style->>'badge','') NOT IN ('classic','orbit','gem')
 OR coalesce(p_style->>'banner','') NOT IN ('plain','dusk','tide','ember','custom')
 OR coalesce(p_style->>'status','') NOT IN ('','🎧','🌙','🛠️','🔥','🎮','☕','✈️','💤','🧡','⚡')
 OR coalesce(p_style->>'avatar','') NOT IN ('','gif')
 OR coalesce(p_style->>'effect','') NOT IN ('off','heart','fire','party')
 THEN RAISE EXCEPTION 'Invalid style'; END IF;
 v:=jsonb_build_object('tone',p_style->>'tone','badge',p_style->>'badge','banner',p_style->>'banner','avatar',p_style->>'avatar','effect',p_style->>'effect',
 'starts',greatest(0,least(coalesce((p_style->>'starts')::bigint,0),floor(extract(epoch from now())*1000)::bigint+604800000)),'status',p_style->>'status','until',least((p_style->>'until')::bigint,floor(extract(epoch from now())*1000)::bigint+604800000),
 'revision',floor(extract(epoch from now())*1000)::bigint);
 UPDATE public.profiles SET plus_style=v WHERE id=uid;
 RETURN v;
END; $$;

-- Opt-in. Existing sessions are trusted at activation. A stale device cannot lock out the account indefinitely.
CREATE TABLE vozdux_private.device_checks (
 person uuid REFERENCES auth.users(id) ON DELETE CASCADE,
 sid uuid PRIMARY KEY, approved boolean NOT NULL, challenge uuid UNIQUE, deadline timestamptz
);
CREATE INDEX device_checks_person ON vozdux_private.device_checks(person);
REVOKE ALL ON vozdux_private.device_checks,vozdux_private.community_options,vozdux_private.join_requests,vozdux_private.community_log FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION vozdux_private.log_member(),vozdux_private.request_join(uuid) FROM PUBLIC,anon,authenticated;
CREATE OR REPLACE FUNCTION public.voz_session_state() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT CASE
 WHEN auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM auth.sessions s WHERE s.id=(auth.jwt()->>'session_id')::uuid AND s.user_id=auth.uid() AND (s.not_after IS NULL OR s.not_after>now())) THEN 'expired'
 WHEN coalesce(auth.jwt()->>'aal','aal1')<>'aal2' AND EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=auth.uid() AND f.status='verified') THEN 'mfa'
 WHEN EXISTS(SELECT FROM vozdux_private.device_checks v JOIN auth.sessions s ON s.id=v.sid AND s.user_id=v.person
  WHERE v.person=auth.uid() AND v.approved AND coalesce(s.updated_at,s.created_at)>now()-interval '24 hours' AND (s.not_after IS NULL OR s.not_after>now()))
 AND NOT EXISTS(SELECT FROM vozdux_private.device_checks v WHERE v.person=auth.uid() AND v.sid=(auth.jwt()->>'session_id')::uuid AND v.approved)
 THEN 'qr' ELSE 'ok' END;
$$;

CREATE OR REPLACE FUNCTION public.voz_guard_request() RETURNS void LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE state text;
BEGIN
 IF current_user='authenticated' THEN
   state:=public.voz_session_state();
   IF state='expired' THEN RAISE SQLSTATE 'PT403' USING MESSAGE='voz_session_expired'; END IF;
   IF state='mfa' THEN RAISE SQLSTATE 'PT403' USING MESSAGE='voz_mfa_required'; END IF;
   IF state='qr' AND coalesce(current_setting('request.path',true),'') NOT IN ('/rpc/voz_session_state','/rpc/device_check') THEN RAISE SQLSTATE 'PT403' USING MESSAGE='voz_qr_required'; END IF;
 END IF;
END; $$;

CREATE FUNCTION public.device_check(p_action text,p_code uuid DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE uid uuid:=auth.uid(); me uuid:=(auth.jwt()->>'session_id')::uuid; state text; code uuid; until_at timestamptz;
BEGIN
 IF uid IS NULL OR me IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(uid::text,50));
 state:=public.voz_session_state();
 IF state NOT IN ('ok','qr') THEN RAISE EXCEPTION 'Forbidden'; END IF;
 DELETE FROM vozdux_private.device_checks d WHERE d.person=uid AND NOT EXISTS(SELECT FROM auth.sessions WHERE id=d.sid AND user_id=uid);
 IF state='qr' THEN
   IF p_action IS DISTINCT FROM 'ticket' THEN RAISE EXCEPTION 'Forbidden'; END IF;
   SELECT challenge,deadline INTO code,until_at FROM vozdux_private.device_checks WHERE person=uid AND sid=me AND NOT approved AND deadline>now();
   IF code IS NULL THEN
     code:=gen_random_uuid(); until_at:=now()+interval '120 seconds';
     INSERT INTO vozdux_private.device_checks VALUES(uid,me,false,code,until_at)
       ON CONFLICT(sid) DO UPDATE SET challenge=excluded.challenge,deadline=excluded.deadline,approved=false;
   END IF;
   RETURN jsonb_build_object('code',code,'expires',until_at);
 ELSIF p_action='enable' THEN
   INSERT INTO vozdux_private.device_checks(person,sid,approved)
   SELECT uid,id,true FROM auth.sessions WHERE user_id=uid AND (not_after IS NULL OR not_after>now())
   ON CONFLICT(sid) DO NOTHING;
 ELSIF p_action='disable' THEN
   DELETE FROM vozdux_private.device_checks WHERE person=uid;
 ELSIF p_action='approve' THEN
   UPDATE vozdux_private.device_checks d SET approved=true,challenge=NULL,deadline=NULL
   WHERE d.person=uid AND d.sid<>me AND d.challenge=p_code AND d.deadline>now() AND NOT d.approved
     AND EXISTS(SELECT FROM auth.sessions s WHERE s.id=d.sid AND s.user_id=uid AND (s.not_after IS NULL OR s.not_after>now()))
     AND EXISTS(SELECT FROM vozdux_private.device_checks a WHERE a.person=uid AND a.sid=me AND a.approved);
   IF NOT FOUND THEN RAISE EXCEPTION 'Invalid code'; END IF;
 ELSIF p_action NOT IN ('status','ticket') OR p_action IS NULL THEN RAISE EXCEPTION 'Unknown operation';
 END IF;
 RETURN jsonb_build_object('enabled',EXISTS(SELECT FROM vozdux_private.device_checks WHERE person=uid AND approved));
END; $$;

REVOKE ALL ON FUNCTION public.community_tools(uuid,text,uuid),public.device_check(text,uuid),public.comments_enabled(uuid),public.add_channel_comment(uuid,uuid,uuid,text,uuid[],text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.community_tools(uuid,text,uuid),public.device_check(text,uuid),public.comments_enabled(uuid),public.add_channel_comment(uuid,uuid,uuid,text,uuid[],text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
