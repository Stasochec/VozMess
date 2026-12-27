-- Vozduxan 1.2: server-enforced privacy, invitation links and account access.
BEGIN;

ALTER TABLE public.profiles
  ALTER COLUMN last_seen DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS last_seen_visibility TEXT NOT NULL DEFAULT 'all'
    CHECK (last_seen_visibility IN ('all','nobody')),
  ADD COLUMN IF NOT EXISTS group_invite_visibility TEXT NOT NULL DEFAULT 'all'
    CHECK (group_invite_visibility IN ('all','contacts'));

GRANT UPDATE (last_seen_visibility, group_invite_visibility) ON public.profiles TO authenticated;
REVOKE INSERT, DELETE ON public.profiles FROM authenticated;
REVOKE ALL ON public.message_reactions FROM anon, authenticated;
GRANT SELECT ON public.message_reactions TO authenticated;

CREATE OR REPLACE FUNCTION public.enforce_profile_privacy()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user = 'authenticated' AND NEW.is_hidden AND NOT OLD.is_hidden
     AND NOT (OLD.has_vozdux_plus OR OLD.role = 'owner') THEN
    RAISE EXCEPTION 'Vozdux++ required';
  END IF;
  IF NEW.is_hidden OR NEW.last_seen_visibility = 'nobody' THEN
    NEW.last_seen := NULL;
  ELSIF NEW.last_seen IS DISTINCT FROM OLD.last_seen THEN
    NEW.last_seen := NOW();
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_profile_privacy() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS tr_profile_privacy ON public.profiles;
CREATE TRIGGER tr_profile_privacy BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.enforce_profile_privacy();

UPDATE public.profiles SET last_seen = NULL WHERE is_hidden OR last_seen_visibility = 'nobody';

DROP POLICY IF EXISTS "Profiles readable by authenticated" ON public.profiles;
CREATE POLICY "Profiles readable by authenticated" ON public.profiles FOR SELECT TO authenticated
USING (NOT is_hidden OR id = auth.uid() OR public.get_my_role() IN ('owner','moderator'));

CREATE OR REPLACE FUNCTION public.touch_presence()
RETURNS VOID LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  UPDATE public.profiles SET last_seen = NOW()
   WHERE id = auth.uid() AND NOT is_hidden AND last_seen_visibility = 'all';
$$;
REVOKE ALL ON FUNCTION public.touch_presence() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.touch_presence() TO authenticated;

CREATE OR REPLACE FUNCTION public.can_add_group_member(p_chat_id UUID, p_target_id UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.chats c JOIN public.profiles p ON p.id = p_target_id
    WHERE c.id = p_chat_id AND (
      c.type = 'direct' OR p.id = auth.uid() OR (
        (NOT p.is_hidden OR public.get_my_role() IN ('owner','moderator'))
        AND (p.group_invite_visibility = 'all' OR EXISTS (
          SELECT 1 FROM public.chats d
          JOIN public.chat_members a ON a.chat_id = d.id AND a.user_id = auth.uid()
          JOIN public.chat_members b ON b.chat_id = d.id AND b.user_id = p.id
          WHERE d.type = 'direct'
        ))
      )
    )
  );
$$;
REVOKE ALL ON FUNCTION public.can_add_group_member(UUID,UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_add_group_member(UUID,UUID) TO authenticated;

DROP POLICY IF EXISTS "Chat creator or admins add members" ON public.chat_members;
CREATE POLICY "Chat creator or admins add members" ON public.chat_members FOR INSERT TO authenticated
WITH CHECK (
  public.can_add_group_member(chat_id,user_id) AND (
    (EXISTS (SELECT 1 FROM public.chats c WHERE c.id = chat_id AND c.created_by = auth.uid())
      AND (role = 'member' OR (role = 'owner' AND user_id = auth.uid())))
    OR (public.is_chat_admin(chat_id,auth.uid()) AND role IN ('member','admin'))
  )
);
DROP POLICY IF EXISTS "Participants can update chats" ON public.chats;

CREATE TABLE IF NOT EXISTS public.group_invites (
  chat_id UUID PRIMARY KEY REFERENCES public.chats(id) ON DELETE CASCADE,
  token UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.group_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.group_invites FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.group_invite(p_chat_id UUID, p_rotate BOOLEAN DEFAULT FALSE)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result UUID;
BEGIN
  IF public.is_chat_admin(p_chat_id,auth.uid()) IS NOT TRUE OR NOT EXISTS (
    SELECT 1 FROM public.chats WHERE id=p_chat_id AND type='group'
  ) THEN RAISE EXCEPTION 'Forbidden'; END IF;
  INSERT INTO public.group_invites(chat_id) VALUES (p_chat_id) ON CONFLICT (chat_id) DO NOTHING;
  IF p_rotate THEN
    UPDATE public.group_invites SET token=gen_random_uuid(),created_at=NOW() WHERE chat_id=p_chat_id;
  END IF;
  SELECT token INTO result FROM public.group_invites WHERE chat_id=p_chat_id;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.group_invite(UUID,BOOLEAN) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.group_invite(UUID,BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_group_invite(p_token UUID)
RETURNS UUID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE result UUID;
BEGIN
  IF auth.uid() IS NULL THEN RETURN NULL; END IF;
  SELECT chat_id INTO result FROM public.group_invites WHERE token=p_token FOR SHARE;
  IF result IS NULL THEN RETURN NULL; END IF;
  INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(result,auth.uid(),'member')
  ON CONFLICT(chat_id,user_id) DO NOTHING;
  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.join_group_invite(UUID) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.join_group_invite(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.join_group_by_link(p_chat_id UUID)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF auth.uid() IS NULL THEN RETURN FALSE; END IF;
  IF public.is_chat_member(p_chat_id, auth.uid()) THEN RETURN TRUE; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.chats WHERE id=p_chat_id AND type='group' AND NOT COALESCE(is_private,FALSE))
     OR EXISTS (SELECT 1 FROM public.group_invites WHERE chat_id=p_chat_id) THEN RETURN FALSE; END IF;
  INSERT INTO public.chat_members(chat_id,user_id,role) VALUES(p_chat_id,auth.uid(),'member')
  ON CONFLICT(chat_id,user_id) DO NOTHING;
  RETURN TRUE;
END;
$$;

CREATE TABLE IF NOT EXISTS public.registration_settings (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  invite_only BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO public.registration_settings(singleton) VALUES(TRUE) ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS public.registration_invites (
  code UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '7 days',
  used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ
);
ALTER TABLE public.registration_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.registration_invites ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.registration_settings,public.registration_invites FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.registration_requires_invite()
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT invite_only FROM public.registration_settings WHERE singleton;
$$;
REVOKE ALL ON FUNCTION public.registration_requires_invite() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registration_requires_invite() TO anon,authenticated;

CREATE OR REPLACE FUNCTION public.manage_registration_invites(p_action TEXT, p_code UUID DEFAULT NULL, p_enabled BOOLEAN DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF public.get_my_role() IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Forbidden'; END IF;
  IF p_action = 'create' THEN
    INSERT INTO public.registration_invites DEFAULT VALUES;
  ELSIF p_action = 'revoke' THEN
    UPDATE public.registration_invites SET revoked_at=NOW() WHERE code=p_code AND used_at IS NULL;
  ELSIF p_action = 'configure' AND p_enabled IS NOT NULL THEN
    UPDATE public.registration_settings SET invite_only=p_enabled WHERE singleton;
  ELSIF p_action <> 'list' THEN RAISE EXCEPTION 'Invalid action'; END IF;
  RETURN jsonb_build_object(
    'invite_only',public.registration_requires_invite(),
    'invites',COALESCE((SELECT jsonb_agg(to_jsonb(i) ORDER BY created_at DESC) FROM public.registration_invites i),'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.manage_registration_invites(TEXT,UUID,BOOLEAN) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.manage_registration_invites(TEXT,UUID,BOOLEAN) TO authenticated;

CREATE OR REPLACE FUNCTION public.require_registration_invite()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE supplied TEXT := NEW.raw_user_meta_data->>'invite_code';
BEGIN
  IF public.registration_requires_invite() OR COALESCE(supplied,'') <> '' THEN
    UPDATE public.registration_invites SET used_at=NOW()
     WHERE code::TEXT=LOWER(TRIM(supplied)) AND used_at IS NULL AND revoked_at IS NULL AND expires_at>NOW();
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid registration invite'; END IF;
  END IF;
  NEW.raw_user_meta_data := COALESCE(NEW.raw_user_meta_data,'{}'::jsonb) - 'invite_code';
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.require_registration_invite() FROM PUBLIC,anon,authenticated;
DROP TRIGGER IF EXISTS tr_require_registration_invite ON auth.users;
CREATE TRIGGER tr_require_registration_invite BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.require_registration_invite();

-- Messages cannot be backdated or extended. Existing expiration dates are preserved.
CREATE OR REPLACE FUNCTION public.clamp_message_ttl()
RETURNS TRIGGER LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.chat_id := OLD.chat_id;
    NEW.sender_id := OLD.sender_id;
    NEW.media_url := OLD.media_url;
    NEW.media_type := OLD.media_type;
    NEW.is_system := OLD.is_system;
    NEW.created_at := OLD.created_at;
    NEW.is_read := OLD.is_read;
    NEW.expires_at := OLD.expires_at;
  ELSE
    NEW.created_at := NOW();
    NEW.expires_at := LEAST(COALESCE(NEW.expires_at, NOW()+INTERVAL '14 days'), NOW()+INTERVAL '14 days');
    IF NEW.expires_at <= NOW() THEN RAISE EXCEPTION 'Message expired'; END IF;
    IF NEW.media_url IS NOT NULL AND (
      split_part(NEW.media_url,'/',1) <> NEW.chat_id::TEXT OR
      split_part(NEW.media_url,'/',2) <> NEW.sender_id::TEXT OR
      split_part(NEW.media_url,'/',3) = ''
    ) THEN RAISE EXCEPTION 'Invalid attachment path'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
DROP POLICY IF EXISTS "Messages readable by chat members" ON public.messages;
CREATE POLICY "Messages readable by chat members" ON public.messages FOR SELECT TO authenticated
USING (expires_at > NOW() AND public.is_chat_member(chat_id,auth.uid()));

COMMIT;
NOTIFY pgrst, 'reload schema';
