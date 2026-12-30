-- Run on a disposable database after release_5_1.sql.
BEGIN;
DO $tests$
DECLARE u uuid:=gen_random_uuid(); sid uuid:=gen_random_uuid(); mid uuid:=gen_random_uuid(); ch uuid:=vozdux_private.news_channel(); author_id uuid; n bigint;
BEGIN
 SELECT created_by INTO STRICT author_id FROM public.chats WHERE id=ch;
 IF EXISTS(SELECT FROM public.profiles p WHERE NOT EXISTS(SELECT FROM public.chat_members m WHERE m.chat_id=ch AND m.user_id=p.id))
 OR (SELECT count(*) FROM public.chat_members WHERE chat_id=ch AND role<>'member')<>1 THEN RAISE EXCEPTION 'Membership'; END IF;
 INSERT INTO public.registration_invites(code) VALUES(u);
 INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES(u,'qa'||left(u::text,8)||'@example.invalid',jsonb_build_object('invite_code',u));
 INSERT INTO auth.sessions(id,user_id,created_at,updated_at) VALUES(sid,u,now(),now());
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',u,'session_id',sid,'role','authenticated')::text,true);
 IF NOT public.is_chat_member(ch,u) OR public.can_post_message(ch) OR NOT EXISTS(SELECT FROM public.chat_preferences WHERE chat_id=ch AND user_id=u AND pinned_at IS NOT NULL) THEN RAISE EXCEPTION 'New subscriber'; END IF;
 BEGIN PERFORM public.news_editor('post',mid,'QA',NULL,true); RAISE EXCEPTION 'Not restricted'; EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'Forbidden' THEN RAISE; END IF; END;
 BEGIN INSERT INTO public.messages(chat_id,sender_id,content,is_system,is_silent) VALUES(ch,u,'QA',true,true); RAISE EXCEPTION 'Unexpected insert'; EXCEPTION WHEN raise_exception THEN IF sqlerrm<>'Official announcements only' THEN RAISE; END IF; END;
 INSERT INTO vozdux_private.news_queue VALUES(mid,author_id,'QA',now()+interval '1 day',true);
 PERFORM vozdux_private.publish_news(mid);
 IF EXISTS(SELECT FROM public.messages WHERE id=mid) THEN RAISE EXCEPTION 'Scheduled too early'; END IF;
 UPDATE vozdux_private.news_queue SET publish_at=now() WHERE id=mid;
 PERFORM vozdux_private.publish_news(mid);
 PERFORM vozdux_private.publish_news(mid);
 IF NOT EXISTS(SELECT FROM public.messages WHERE id=mid AND expires_at>'9999-01-01' AND is_system) THEN RAISE EXCEPTION 'Lost news'; END IF;
 IF NOT EXISTS(SELECT FROM public.get_unread_counts() WHERE chat_id=ch AND unread_count>0) THEN RAISE EXCEPTION 'No unread'; END IF;
 PERFORM public.news_seen(ARRAY[mid,mid]);
 SELECT views INTO n FROM public.news_seen(ARRAY[mid]);
 IF n IS DISTINCT FROM 1 THEN RAISE EXCEPTION 'Duplicate view'; END IF;
 IF (public.toggle_reaction(mid,'👍')->>'success')::boolean IS NOT TRUE THEN RAISE EXCEPTION 'No reaction'; END IF;
 IF public.comments_enabled(ch) IS TRUE THEN RAISE EXCEPTION 'Comments'; END IF;
END; $tests$;
ROLLBACK;
