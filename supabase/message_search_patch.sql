-- Vozduxan 1.8: search messages and shared attachments with a stable cursor.
BEGIN;
CREATE OR REPLACE FUNCTION public.search_messages(
  p_query TEXT DEFAULT '',
  p_chat_id UUID DEFAULT NULL,
  p_kind TEXT DEFAULT 'all',
  p_before_created_at TIMESTAMPTZ DEFAULT NULL,
  p_before_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 30
)
RETURNS TABLE(
  id UUID, chat_id UUID, sender_id UUID, sender_name TEXT, content TEXT,
  media_url TEXT, media_type TEXT, media_name TEXT, media_size BIGINT,
  created_at TIMESTAMPTZ, expires_at TIMESTAMPTZ
)
LANGUAGE SQL STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT m.id,m.chat_id,m.sender_id,p.display_name,m.content,
    m.media_url,m.media_type,m.media_name,m.media_size,m.created_at,m.expires_at
  FROM public.messages m
  LEFT JOIN public.profiles p ON p.id=m.sender_id
  WHERE auth.uid() IS NOT NULL
    AND m.expires_at>NOW()
    AND (p_chat_id IS NULL OR m.chat_id=p_chat_id)
    AND p_kind IN ('all','images','files','links')
    AND (
      p_kind='all' OR
      (p_kind='images' AND m.media_url IS NOT NULL AND COALESCE(m.media_type,'image')='image') OR
      (p_kind='files' AND m.media_url IS NOT NULL AND m.media_type='file') OR
      (p_kind='links' AND m.content ~* 'https?://')
    )
    AND (
      (p_kind<>'all' AND COALESCE(btrim(p_query),'')='') OR
      (char_length(btrim(p_query)) BETWEEN 2 AND 200 AND (
        strpos(lower(COALESCE(m.content,'')),lower(btrim(p_query)))>0 OR
        strpos(lower(COALESCE(m.media_name,'')),lower(btrim(p_query)))>0
      ))
    )
    AND (
      p_before_created_at IS NULL OR
      (p_before_id IS NOT NULL AND (m.created_at,m.id)<(p_before_created_at,p_before_id))
    )
  ORDER BY m.created_at DESC,m.id DESC
  LIMIT LEAST(GREATEST(COALESCE(p_limit,30),1),50);
$$;
REVOKE ALL ON FUNCTION public.search_messages(TEXT,UUID,TEXT,TIMESTAMPTZ,UUID,INTEGER) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.search_messages(TEXT,UUID,TEXT,TIMESTAMPTZ,UUID,INTEGER) TO authenticated;
COMMIT;
NOTIFY pgrst,'reload schema';
