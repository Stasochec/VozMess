BEGIN;
ALTER TABLE public.profiles ADD COLUMN plus_number bigint UNIQUE, ADD COLUMN plus_style jsonb;
CREATE SEQUENCE vozdux_private.plus_numbers;
CREATE FUNCTION public.has_plus_40() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND (has_vozdux_plus OR role='owner'))
$$;
REVOKE ALL ON FUNCTION public.has_plus_40() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.has_plus_40() TO authenticated;

CREATE FUNCTION vozdux_private.issue_number() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.plus_number IS NULL AND (NEW.role='owner' OR NEW.has_vozdux_plus) THEN
 NEW.plus_number:=nextval('vozdux_private.plus_numbers');
 END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER plus_number BEFORE INSERT OR UPDATE OF has_vozdux_plus,role ON public.profiles FOR EACH ROW EXECUTE FUNCTION vozdux_private.issue_number();
DO $$ DECLARE u uuid;
BEGIN
 FOR u IN SELECT id FROM public.profiles WHERE role='owner' OR has_vozdux_plus ORDER BY (role='owner') DESC,created_at,id LOOP
 UPDATE public.profiles SET plus_number=nextval('vozdux_private.plus_numbers') WHERE id=u;
 END LOOP;
END; $$;

CREATE FUNCTION public.set_plus_look(p_style jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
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
 'status',p_style->>'status','until',least((p_style->>'until')::bigint,floor(extract(epoch from now())*1000)::bigint+604800000),
 'revision',floor(extract(epoch from now())*1000)::bigint);
 UPDATE public.profiles SET plus_style=v WHERE id=uid;
 RETURN v;
END; $$;
REVOKE ALL ON FUNCTION public.set_plus_look(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_plus_look(jsonb) TO authenticated;

INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('plus-art','plus-art',false,3145728,ARRAY['image/gif','image/jpeg','image/webp','image/png']);
CREATE POLICY plus_view ON storage.objects FOR SELECT TO authenticated USING(bucket_id='plus-art' AND EXISTS(SELECT 1 FROM public.profiles p WHERE p.id::text=split_part(name,'/',1) AND (p.has_vozdux_plus OR p.role='owner')));
CREATE POLICY plus_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK(bucket_id='plus-art' AND public.has_plus_40() AND name IN (auth.uid()::text||'/avatar',auth.uid()::text||'/banner'));
CREATE POLICY plus_replace ON storage.objects FOR UPDATE TO authenticated USING(bucket_id='plus-art' AND public.has_plus_40() AND split_part(name,'/',1)=auth.uid()::text)
 WITH CHECK(bucket_id='plus-art' AND name IN (auth.uid()::text||'/avatar',auth.uid()::text||'/banner'));
CREATE POLICY plus_remove ON storage.objects FOR DELETE TO authenticated USING(bucket_id='plus-art' AND split_part(name,'/',1)=auth.uid()::text);

ALTER TABLE public.chats DROP CONSTRAINT chats_pin_count_check, ADD CONSTRAINT chats_pin_count_check CHECK(cardinality(pinned_message_ids)<=50);
CREATE OR REPLACE FUNCTION public.set_chat_message_pin(p_chat_id uuid,p_message_id uuid,p_pin boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  v_type text;
  v_ids uuid[];
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_chat_member(p_chat_id,auth.uid()) THEN
    RETURN jsonb_build_object('success',false,'error','Forbidden');
  END IF;
  SELECT c.type,c.pinned_message_ids INTO v_type,v_ids FROM public.chats c WHERE c.id=p_chat_id FOR UPDATE;
  IF NOT FOUND OR (v_type<>'direct' AND NOT public.is_chat_admin(p_chat_id,auth.uid())) THEN
    RETURN jsonb_build_object('success',false,'error','Forbidden');
  END IF;
  SELECT coalesce(array_agg(p.id ORDER BY p.ord),'{}'::uuid[]) INTO v_ids
  FROM unnest(v_ids) WITH ORDINALITY p(id,ord)
  JOIN public.messages m ON m.id=p.id AND m.chat_id=p_chat_id AND m.expires_at>now();
  IF p_pin THEN
    IF p_message_id IS NULL OR NOT EXISTS (
      SELECT 1 FROM public.messages WHERE id=p_message_id AND chat_id=p_chat_id AND expires_at>now()
    ) THEN RETURN jsonb_build_object('success',false,'error','Message not found'); END IF;
    IF NOT p_message_id=ANY(v_ids) THEN
      IF cardinality(v_ids)>=(CASE WHEN public.has_plus_40() THEN 50 ELSE 20 END) THEN RETURN jsonb_build_object('success',false,'error','Pin limit'); END IF;
      v_ids:=array_prepend(p_message_id,v_ids);
    END IF;
  ELSE
    v_ids:=array_remove(v_ids,coalesce(p_message_id,v_ids[1]));
  END IF;
  UPDATE public.chats SET pinned_message_ids=v_ids,pinned_message_id=v_ids[1] WHERE id=p_chat_id;
  RETURN jsonb_build_object('success',true,'pinned_message_ids',v_ids,'pinned_message_id',v_ids[1]);
END;
$$;
CREATE FUNCTION vozdux_private.limit_attachment() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF NEW.is_secure AND NEW.media_url IS NOT NULL AND EXISTS(
 SELECT 1 FROM storage.objects WHERE bucket_id='chat-media' AND name=NEW.media_url
 AND (metadata->>'size')::bigint> (CASE WHEN public.has_plus_40() THEN 46 ELSE 26 END)*1048576
 ) THEN RAISE EXCEPTION 'Attachment size limit'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER plus_attachment BEFORE INSERT ON public.messages FOR EACH ROW EXECUTE FUNCTION vozdux_private.limit_attachment();
COMMIT;
NOTIFY pgrst,'reload schema';
