-- Vozduxan 1.4: private chat organization and saved messages.
BEGIN;
CREATE TABLE IF NOT EXISTS public.chat_preferences (
  user_id UUID NOT NULL,
  chat_id UUID NOT NULL,
  pinned_at TIMESTAMPTZ,
  archived_at TIMESTAMPTZ,
  muted BOOLEAN NOT NULL DEFAULT FALSE,
  PRIMARY KEY(user_id,chat_id),
  FOREIGN KEY(chat_id,user_id) REFERENCES public.chat_members(chat_id,user_id) ON DELETE CASCADE
);
ALTER TABLE public.chat_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_preferences FROM PUBLIC, anon, authenticated;
GRANT SELECT,INSERT,UPDATE ON public.chat_preferences TO authenticated;
DROP POLICY IF EXISTS "Own chat preferences" ON public.chat_preferences;
CREATE POLICY "Own chat preferences" ON public.chat_preferences FOR SELECT TO authenticated
USING (user_id=(SELECT auth.uid()));
DROP POLICY IF EXISTS "Create own chat preferences" ON public.chat_preferences;
CREATE POLICY "Create own chat preferences" ON public.chat_preferences FOR INSERT TO authenticated
WITH CHECK (user_id=(SELECT auth.uid()) AND public.is_chat_member(chat_id,(SELECT auth.uid())));
DROP POLICY IF EXISTS "Update own chat preferences" ON public.chat_preferences;
CREATE POLICY "Update own chat preferences" ON public.chat_preferences FOR UPDATE TO authenticated
USING (user_id=(SELECT auth.uid()))
WITH CHECK (user_id=(SELECT auth.uid()) AND public.is_chat_member(chat_id,(SELECT auth.uid())));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='chat_preferences') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_preferences;
  END IF;
END $$;

ALTER TABLE public.chats ADD COLUMN IF NOT EXISTS is_saved BOOLEAN NOT NULL DEFAULT FALSE
  CHECK (NOT is_saved OR type='direct');
CREATE UNIQUE INDEX IF NOT EXISTS chats_one_saved_per_owner ON public.chats(created_by) WHERE is_saved;

CREATE OR REPLACE FUNCTION public.ensure_saved_chat_member()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM public.chats c WHERE c.id=NEW.chat_id AND c.is_saved
    AND (c.created_by IS DISTINCT FROM NEW.user_id OR NEW.role <> 'owner'))
  THEN RAISE EXCEPTION 'Saved chat belongs to its owner'; END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.ensure_saved_chat_member() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS tr_ensure_saved_chat_member ON public.chat_members;
CREATE TRIGGER tr_ensure_saved_chat_member BEFORE INSERT OR UPDATE ON public.chat_members
FOR EACH ROW EXECUTE FUNCTION public.ensure_saved_chat_member();

CREATE OR REPLACE FUNCTION public.get_or_create_saved_chat()
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user_id UUID:=auth.uid(); saved_id UUID;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('saved:'||v_user_id::TEXT,0));
  INSERT INTO public.chats(type,title,created_by,is_private,is_saved)
  VALUES('direct','Избранное',v_user_id,TRUE,TRUE)
  ON CONFLICT(created_by) WHERE is_saved DO NOTHING RETURNING id INTO saved_id;
  IF saved_id IS NULL THEN
    SELECT c.id INTO saved_id FROM public.chats c WHERE c.is_saved AND c.created_by=v_user_id;
  END IF;
  INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(saved_id,v_user_id,'owner')
  ON CONFLICT(chat_id,user_id) DO NOTHING;
  RETURN saved_id;
END;
$$;
REVOKE ALL ON FUNCTION public.get_or_create_saved_chat() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_or_create_saved_chat() TO authenticated;
COMMIT;
NOTIFY pgrst,'reload schema';
