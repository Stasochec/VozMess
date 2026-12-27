-- Vozduxan 1.7: editing timestamps and atomic batches of forwarded messages.
BEGIN;
ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION public.clamp_message_ttl()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.chat_id := OLD.chat_id;
    NEW.sender_id := OLD.sender_id;
    NEW.media_url := OLD.media_url;
    NEW.media_type := OLD.media_type;
    NEW.media_name := OLD.media_name;
    NEW.media_size := OLD.media_size;
    NEW.forwarded_from_name := OLD.forwarded_from_name;
    NEW.is_system := OLD.is_system;
    NEW.created_at := OLD.created_at;
    NEW.is_read := OLD.is_read;
    NEW.expires_at := OLD.expires_at;
    NEW.edited_at := CASE WHEN NEW.content IS DISTINCT FROM OLD.content THEN clock_timestamp() ELSE OLD.edited_at END;
  ELSE
    NEW.created_at := clock_timestamp();
    NEW.edited_at := NULL;
    NEW.expires_at := LEAST(COALESCE(NEW.expires_at,NOW()+INTERVAL '14 days'),NOW()+INTERVAL '14 days');
    IF NEW.expires_at <= NOW() THEN RAISE EXCEPTION 'Message expired'; END IF;
    IF NEW.media_url IS NOT NULL AND (
      split_part(NEW.media_url,'/',1)<>NEW.chat_id::TEXT OR
      split_part(NEW.media_url,'/',2)<>NEW.sender_id::TEXT OR
      split_part(NEW.media_url,'/',3)=''
    ) THEN RAISE EXCEPTION 'Invalid attachment path'; END IF;
    IF NEW.media_url IS NULL THEN NEW.media_name:=NULL; NEW.media_size:=NULL; END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.forward_messages(p_target_id UUID,p_items JSONB)
RETURNS UUID[] LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE item JSONB; forwarded UUID[]:='{}'; source_ids UUID[]:='{}'; source_id UUID; message_id UUID;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_post_message(p_target_id) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items)<>'array' THEN RAISE EXCEPTION 'Invalid messages'; END IF;
  IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Select 1 to 50 messages'; END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    source_id:=(item->>'source_id')::UUID;
    message_id:=(item->>'message_id')::UUID;
    IF source_id IS NULL OR message_id IS NULL OR source_id=ANY(source_ids) OR message_id=ANY(forwarded) THEN
      RAISE EXCEPTION 'Duplicate or invalid message';
    END IF;
    source_ids:=array_append(source_ids,source_id);
    forwarded:=array_append(forwarded,public.forward_message(source_id,p_target_id,message_id,item->>'media_path'));
  END LOOP;
  RETURN forwarded;
END;
$$;
REVOKE ALL ON FUNCTION public.forward_messages(UUID,JSONB) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.forward_messages(UUID,JSONB) TO authenticated;
COMMIT;
NOTIFY pgrst,'reload schema';
