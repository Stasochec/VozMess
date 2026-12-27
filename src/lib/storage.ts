import { supabase } from './supabase';

export const CHAT_MEDIA_BUCKET = 'chat-media';
const SIGNED_URL_TTL_SECONDS = 15 * 60;

export const resolveMediaUrl = async (value?: string | null, expiresAt?: string): Promise<string | null> => {
  if (!value) return null;
  const ttl = expiresAt
    ? Math.min(SIGNED_URL_TTL_SECONDS, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000))
    : SIGNED_URL_TTL_SECONDS;
  if (!Number.isFinite(ttl) || ttl <= 0) return null;
  const legacyPrefix = '/storage/v1/object/public/chat-media/';
  const path = value.includes(legacyPrefix) ? value.split(legacyPrefix)[1] : value;
  if (/^https?:\/\//i.test(path)) return path;
  const { data, error } = await supabase.storage.from(CHAT_MEDIA_BUCKET).createSignedUrl(path, ttl);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
};

export const buildMediaPath = (chatId: string, userId: string, fileName: string) =>
  chatId + '/' + userId + '/' + fileName;
