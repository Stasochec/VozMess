-- Vozduxan 1.9: private, versioned drafts and an independent unread marker.
BEGIN;
ALTER TABLE public.chat_preferences ADD COLUMN IF NOT EXISTS marked_unread BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS public.chat_drafts (
  user_id UUID NOT NULL,
  chat_id UUID NOT NULL,
  content TEXT NOT NULL DEFAULT '' CHECK(char_length(content)<=100000),
  revision BIGINT NOT NULL DEFAULT 1 CHECK(revision>0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY(user_id,chat_id),
  FOREIGN KEY(chat_id,user_id) REFERENCES public.chat_members(chat_id,user_id) ON DELETE CASCADE
);
ALTER TABLE public.chat_drafts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_drafts FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.chat_drafts TO authenticated;
DROP POLICY IF EXISTS "Read own drafts" ON public.chat_drafts;
CREATE POLICY "Read own drafts" ON public.chat_drafts FOR SELECT TO authenticated
USING(user_id=(SELECT auth.uid()) AND public.is_chat_member(chat_id,(SELECT auth.uid())));

CREATE OR REPLACE FUNCTION public.save_chat_draft(p_chat_id UUID,p_content TEXT,p_expected_revision BIGINT)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user UUID:=auth.uid(); draft public.chat_drafts%ROWTYPE;
BEGIN
  IF v_user IS NULL OR NOT public.can_post_message(p_chat_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_content IS NULL OR char_length(p_content)>100000 OR p_expected_revision IS NULL OR p_expected_revision<0 THEN
    RAISE EXCEPTION 'Invalid draft';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(v_user::TEXT||':'||p_chat_id::TEXT,5));
  SELECT * INTO draft FROM public.chat_drafts d WHERE d.user_id=v_user AND d.chat_id=p_chat_id FOR UPDATE;
  IF NOT FOUND THEN
    IF p_expected_revision<>0 THEN
      RETURN jsonb_build_object('saved',FALSE,'chat_id',p_chat_id,'content','','revision',0,'updated_at',NOW());
    END IF;
    IF p_content='' THEN
      RETURN jsonb_build_object('saved',TRUE,'chat_id',p_chat_id,'content','','revision',0,'updated_at',NOW());
    END IF;
    INSERT INTO public.chat_drafts(user_id,chat_id,content) VALUES(v_user,p_chat_id,p_content) RETURNING * INTO draft;
  ELSIF draft.content=p_content THEN
    -- A response may have been lost after a successful update.
    NULL;
  ELSIF draft.revision<>p_expected_revision THEN
    RETURN jsonb_build_object('saved',FALSE,'chat_id',p_chat_id,'content',draft.content,'revision',draft.revision,'updated_at',draft.updated_at);
  ELSE
    UPDATE public.chat_drafts d SET content=p_content,revision=d.revision+1,updated_at=NOW()
    WHERE d.user_id=v_user AND d.chat_id=p_chat_id RETURNING * INTO draft;
  END IF;
  RETURN jsonb_build_object('saved',TRUE,'chat_id',p_chat_id,'content',draft.content,'revision',draft.revision,'updated_at',draft.updated_at);
END;
$$;
REVOKE ALL ON FUNCTION public.save_chat_draft(UUID,TEXT,BIGINT) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.save_chat_draft(UUID,TEXT,BIGINT) TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_publication_tables WHERE pubname='supabase_realtime' AND schemaname='public' AND tablename='chat_drafts') THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_drafts;
  END IF;
END $$;

-- Keep cleared revisions so a stale offline device cannot silently restore old text.
SELECT cron.schedule('vozduxan-expired-drafts','0 * * * *',
  'UPDATE public.chat_drafts SET content='''',revision=revision+1,updated_at=NOW() WHERE content<>'''' AND updated_at<NOW()-INTERVAL ''14 days''');
COMMIT;
NOTIFY pgrst,'reload schema';
