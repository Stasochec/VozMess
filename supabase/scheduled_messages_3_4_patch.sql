BEGIN;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS is_silent boolean NOT NULL DEFAULT false;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS reply_quote text CHECK (length(reply_quote)<=500);
GRANT INSERT(is_silent,reply_quote) ON public.messages TO authenticated;
CREATE OR REPLACE FUNCTION public.guard_reply_quote() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.reply_quote IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.messages src WHERE src.id=NEW.reply_to_id AND src.chat_id=NEW.chat_id AND src.expires_at>now() AND strpos(src.content,NEW.reply_quote)>0) THEN RAISE EXCEPTION 'Invalid reply quote'; END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_reply_quote() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER reply_quote_guard BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_reply_quote();

CREATE OR REPLACE FUNCTION public.enqueue_push() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NOT NEW.is_silent AND EXISTS(SELECT 1 FROM public.chat_members cm JOIN public.push_subscriptions s ON s.user_id=cm.user_id WHERE cm.chat_id=NEW.chat_id AND cm.user_id<>NEW.sender_id) THEN
    INSERT INTO public.push_jobs(message_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.enqueue_push() FROM PUBLIC,anon,authenticated;

CREATE TABLE IF NOT EXISTS public.scheduled_text_messages (
  id uuid PRIMARY KEY,
  chat_id uuid NOT NULL REFERENCES public.chats(id) ON DELETE CASCADE,
  sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  content text NOT NULL CHECK(length(content) BETWEEN 1 AND 100000),
  deliver_at timestamptz NOT NULL,
  is_silent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  failed boolean NOT NULL DEFAULT false
);
ALTER TABLE public.scheduled_text_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.scheduled_text_messages FROM PUBLIC,anon,authenticated;
GRANT SELECT,DELETE ON public.scheduled_text_messages TO authenticated;
CREATE POLICY schedule_own_select ON public.scheduled_text_messages FOR SELECT TO authenticated USING(sender_id=(SELECT auth.uid()));
CREATE POLICY schedule_own_delete ON public.scheduled_text_messages FOR DELETE TO authenticated USING(sender_id=(SELECT auth.uid()));
CREATE INDEX IF NOT EXISTS schedule_due_idx ON public.scheduled_text_messages(deliver_at) WHERE NOT failed;

CREATE OR REPLACE FUNCTION public.schedule_text_message(p_id uuid,p_chat_id uuid,p_content text,p_deliver_at timestamptz,p_silent boolean DEFAULT false)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_user uuid:=auth.uid(); v_token text;
BEGIN
  IF v_user IS NULL OR NOT public.can_post_message(p_chat_id) OR p_id IS NULL OR coalesce(length(btrim(p_content)),0) NOT BETWEEN 1 AND 100000 OR p_deliver_at IS NULL OR p_deliver_at<=now()+interval '10 seconds' OR p_deliver_at>now()+interval '30 days' THEN RAISE EXCEPTION 'Invalid scheduled message'; END IF;
  IF EXISTS(SELECT 1 FROM public.chats c JOIN public.chat_members cm ON cm.chat_id=c.id WHERE c.id=p_chat_id AND c.admins_only AND cm.user_id=v_user AND cm.role NOT IN ('owner','admin')) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  FOR v_token IN SELECT DISTINCT matches[1] FROM regexp_matches(p_content,'(:vx_[a-z]+:)','g') matches LOOP
    IF NOT public.is_vozdux_emoji(v_token) OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=v_user AND (p.has_vozdux_plus OR p.role='owner')) THEN RAISE EXCEPTION 'V++ required'; END IF;
  END LOOP;
  INSERT INTO public.scheduled_text_messages(id,chat_id,sender_id,content,deliver_at,is_silent) VALUES(p_id,p_chat_id,v_user,btrim(p_content),p_deliver_at,coalesce(p_silent,false)) ON CONFLICT(id) DO NOTHING;
  IF NOT EXISTS(SELECT 1 FROM public.scheduled_text_messages WHERE id=p_id AND sender_id=v_user AND chat_id=p_chat_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  RETURN p_id;
END; $$;
REVOKE ALL ON FUNCTION public.schedule_text_message(uuid,uuid,text,timestamptz,boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.schedule_text_message(uuid,uuid,text,timestamptz,boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.deliver_scheduled_text_messages() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE job public.scheduled_text_messages%ROWTYPE; sent integer:=0;
BEGIN
  FOR job IN SELECT * FROM public.scheduled_text_messages WHERE deliver_at<=now() AND NOT failed ORDER BY deliver_at LIMIT 50 FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      IF NOT EXISTS(SELECT 1 FROM public.chat_members cm JOIN public.chats c ON c.id=cm.chat_id WHERE cm.chat_id=job.chat_id AND cm.user_id=job.sender_id AND ((c.type<>'channel' AND NOT c.admins_only) OR cm.role IN ('owner','admin'))) THEN RAISE EXCEPTION 'Forbidden'; END IF;
      INSERT INTO public.messages(id,chat_id,sender_id,content,is_silent,expires_at) VALUES(job.id,job.chat_id,job.sender_id,job.content,job.is_silent,now()+interval '14 days') ON CONFLICT(id) DO NOTHING;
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
SELECT cron.schedule('vozduxan-scheduled-text','* * * * *','SELECT public.deliver_scheduled_text_messages()');
COMMIT;
NOTIFY pgrst,'reload schema';
