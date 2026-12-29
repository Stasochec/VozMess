BEGIN;

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS gif jsonb;
GRANT INSERT(gif) ON public.messages TO authenticated;

-- Only the recognised, versioned Vozduxan pack is interpreted as a custom emoji.
CREATE OR REPLACE FUNCTION public.is_vozdux_emoji(p_token text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT p_token=ANY(ARRAY[':vx_smile:',':vx_laugh:',':vx_love:',':vx_cry:',':vx_angry:',':vx_wow:',':vx_wink:',':vx_cool:',':vx_think:',':vx_sleep:',':vx_party:',':vx_fire:',':vx_yes:',':vx_no:',':vx_hug:',':vx_salute:']);
$$;

CREATE OR REPLACE FUNCTION public.guard_vozdux_emoji_message() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_token text; v_plus boolean; v_old_count bigint; v_new_count bigint;
BEGIN
  IF NEW.content IS NULL OR NEW.content !~ ':vx_[a-z]+:' THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.content IS NOT DISTINCT FROM OLD.content THEN RETURN NEW; END IF;
  SELECT coalesce(p.has_vozdux_plus,false) OR p.role='owner' INTO v_plus FROM public.profiles p WHERE p.id=NEW.sender_id;
  FOR v_token IN SELECT DISTINCT matches[1] FROM regexp_matches(NEW.content,'(:vx_[a-z]+:)','g') matches LOOP
    IF NOT public.is_vozdux_emoji(v_token) THEN RAISE EXCEPTION 'Unknown Vozdux++ emoji'; END IF;
    IF coalesce(v_plus,false) THEN CONTINUE; END IF;
    -- Forwarded content is copied by the existing server RPC; clients have no INSERT privilege on forwarded_from_name.
    IF TG_OP='INSERT' AND NEW.forwarded_from_name IS NOT NULL THEN CONTINUE; END IF;
    IF TG_OP='UPDATE' THEN
      SELECT count(*) INTO v_old_count FROM regexp_matches(coalesce(OLD.content,''),v_token,'g');
      SELECT count(*) INTO v_new_count FROM regexp_matches(NEW.content,v_token,'g');
      IF v_new_count<=v_old_count THEN CONTINUE; END IF;
    END IF;
    RAISE EXCEPTION 'Vozdux++ required for custom emoji';
  END LOOP;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_vozdux_emoji_message(), public.is_vozdux_emoji(text) FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS release31_emoji_message ON public.messages;
CREATE TRIGGER release31_emoji_message BEFORE INSERT OR UPDATE OF content ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_vozdux_emoji_message();

CREATE OR REPLACE FUNCTION public.guard_vozdux_emoji_reaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.emoji ~ '^:vx_[a-z]+:$' AND (NOT public.is_vozdux_emoji(NEW.emoji) OR NOT EXISTS(
    SELECT 1 FROM public.profiles p WHERE p.id=NEW.user_id AND (p.has_vozdux_plus OR p.role='owner')
  )) THEN RAISE EXCEPTION 'Vozdux++ required for custom reactions'; END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_vozdux_emoji_reaction() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS release31_emoji_reaction ON public.message_reactions;
CREATE TRIGGER release31_emoji_reaction BEFORE INSERT OR UPDATE OF emoji ON public.message_reactions FOR EACH ROW EXECUTE FUNCTION public.guard_vozdux_emoji_reaction();

CREATE OR REPLACE FUNCTION public.toggle_reaction(p_message_id uuid,p_emoji text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target_chat uuid;
BEGIN
  IF auth.uid() IS NULL OR p_emoji IS NULL OR char_length(p_emoji) NOT BETWEEN 1 AND 16 THEN RETURN jsonb_build_object('success',false,'error','Invalid request'); END IF;
  SELECT chat_id INTO target_chat FROM public.messages WHERE id=p_message_id AND expires_at>now();
  IF target_chat IS NULL OR NOT public.is_chat_member(target_chat,auth.uid()) THEN RETURN jsonb_build_object('success',false,'error','Forbidden'); END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::text || auth.uid()::text || p_emoji,2));
  DELETE FROM public.message_reactions WHERE message_id=p_message_id AND user_id=auth.uid() AND emoji=p_emoji;
  IF FOUND THEN RETURN jsonb_build_object('success',true,'active',false); END IF;
  IF p_emoji ~ '^:vx_[a-z]+:$' AND (NOT public.is_vozdux_emoji(p_emoji) OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND (has_vozdux_plus OR role='owner'))) THEN
    RETURN jsonb_build_object('success',false,'error','Vozdux++ required');
  END IF;
  INSERT INTO public.message_reactions(message_id,user_id,emoji) VALUES(p_message_id,auth.uid(),p_emoji);
  RETURN jsonb_build_object('success',true,'active',true);
END; $$;
REVOKE ALL ON FUNCTION public.toggle_reaction(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.toggle_reaction(uuid,text) TO authenticated;

-- GIFs retain a validated provider URL and attribution independently of private uploaded files.
CREATE OR REPLACE FUNCTION public.guard_message_gif() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_provider text; v_url text; v_source text;
BEGIN
  IF NEW.gif IS NULL THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.gif IS NOT DISTINCT FROM OLD.gif THEN RETURN NEW; END IF;
  IF jsonb_typeof(NEW.gif)<>'object' OR NEW.media_url IS NOT NULL OR NEW.media_type IS DISTINCT FROM 'image' OR NEW.is_poll OR NEW.is_system
    OR char_length(NEW.gif::text)>6000 OR jsonb_typeof(NEW.gif->'title') IS DISTINCT FROM 'string' OR char_length(btrim(NEW.gif->>'title')) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'Invalid GIF metadata';
  END IF;
  v_provider:=NEW.gif->>'provider'; v_url:=NEW.gif->>'url'; v_source:=NEW.gif->>'sourceUrl';
  IF v_url IS NULL OR char_length(v_url)>2048 OR v_provider IS NULL THEN RAISE EXCEPTION 'Invalid GIF URL'; END IF;
  IF v_provider='vozdux' THEN
    IF v_url !~ '^vozdux:(laugh|love|cry|party|yes|salute)$' THEN RAISE EXCEPTION 'Unknown Vozduxan GIF'; END IF;
  ELSIF v_provider IN ('commons','giphy') THEN
    IF v_source IS NULL OR char_length(v_source)>2048 OR jsonb_typeof(NEW.gif->'attribution') IS DISTINCT FROM 'string' OR char_length(btrim(NEW.gif->>'attribution')) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Attribution required'; END IF;
    IF v_provider='commons' AND (v_url !~* '^https://upload[.]wikimedia[.]org/wikipedia/commons/[^[:space:]?#]+[.]gif$' OR v_source !~ '^https://commons[.]wikimedia[.]org/wiki/File:[^[:space:]]+$') THEN RAISE EXCEPTION 'Invalid Wikimedia GIF'; END IF;
    IF v_provider='giphy' AND (v_url !~* '^https://media[0-9]*[.]giphy[.]com/media/[^[:space:]?#]+[.]gif([?][^[:space:]#]*)?$' OR v_source !~ '^https://giphy[.]com/gifs/[^[:space:]]+$') THEN RAISE EXCEPTION 'Invalid GIPHY URL'; END IF;
  ELSE RAISE EXCEPTION 'Unknown GIF provider';
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.guard_message_gif() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS release31_message_gif ON public.messages;
CREATE TRIGGER release31_message_gif BEFORE INSERT OR UPDATE OF gif ON public.messages FOR EACH ROW EXECUTE FUNCTION public.guard_message_gif();

CREATE OR REPLACE FUNCTION public.forward_message(p_source_id uuid,p_target_id uuid,p_message_id uuid,p_media_path text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE v_user uuid:=auth.uid(); src public.messages%ROWTYPE; author text;
BEGIN
  IF v_user IS NULL OR NOT public.can_post_message(p_target_id) OR p_message_id IS NULL THEN RAISE EXCEPTION 'Forbidden'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_message_id::text,2));
  IF EXISTS(SELECT 1 FROM public.messages m WHERE m.id=p_message_id AND m.chat_id=p_target_id AND m.sender_id=v_user AND m.forwarded_from_name IS NOT NULL) THEN RETURN p_message_id; END IF;
  SELECT * INTO src FROM public.messages m WHERE m.id=p_source_id AND m.expires_at>now() AND NOT m.is_system AND public.is_chat_member(m.chat_id,v_user);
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
  WHERE auth.uid() IS NOT NULL AND m.expires_at>now() AND (p_chat_id IS NULL OR m.chat_id=p_chat_id)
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
