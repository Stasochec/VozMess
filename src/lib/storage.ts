import { supabase } from './supabase';
import { localGifUrl } from './gifMedia';

export const CHAT_MEDIA_BUCKET = 'chat-media';
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
const SIGNED_URL_TTL_SECONDS = 15 * 60;

const localMedia = new Map<string,()=>Promise<string|null>>();
export function registerMedia(source:string,load:()=>Promise<Blob>){
 let pending:Promise<string|null>|undefined;
 localMedia.set(source,()=>pending??=load().then(blob=>localMedia.has(source)?URL.createObjectURL(blob):null).catch(()=>{pending=undefined;return null}));
 return ()=>{localMedia.delete(source);void pending?.then(url=>{if(url)URL.revokeObjectURL(url)})}
}

export const resolveMediaUrl = async (value?: string | null, expiresAt?: string): Promise<string | null> => {
  if (!value) return null;
  const ttl = expiresAt
    ? Math.min(SIGNED_URL_TTL_SECONDS, Math.floor((Date.parse(expiresAt) - Date.now()) / 1000))
    : SIGNED_URL_TTL_SECONDS;
  if (!Number.isFinite(ttl) || ttl <= 0) return null;
  if (value.startsWith('encrypted:')) return localMedia.get(value)?.()??null;
  if (value.startsWith('vozdux:')) return localGifUrl(value);
  const legacyPrefix = '/storage/v1/object/public/chat-media/';
  const path = value.includes(legacyPrefix) ? value.split(legacyPrefix)[1] : value;
  if (/^https?:\/\//i.test(path)) return path;
  const { data, error } = await supabase.storage.from(CHAT_MEDIA_BUCKET).createSignedUrl(path, ttl);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
};

export const buildMediaPath = (chatId: string, userId: string, fileName: string) =>
  chatId + '/' + userId + '/' + fileName;

export const mediaExtension = (name: string) => name.match(/\.([a-zA-Z0-9]{1,12})$/)?.[1].toLowerCase() || 'bin';

export const formatFileSize = (bytes: number) => bytes >= 1024 * 1024
  ? `${(bytes / (1024 * 1024)).toFixed(1)} МБ`
  : bytes >= 1024 ? `${Math.ceil(bytes / 1024)} КБ` : `${bytes} Б`;

export const storageMediaPath = (value: string) => {
  const prefix = '/storage/v1/object/public/chat-media/';
  const path = value.includes(prefix) ? value.split(prefix)[1] : value;
  return /^https?:\/\//i.test(path) ? null : path;
};

export async function downloadMedia(url: string, name: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Файл недоступен');
  const blobUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = name.replace(/[\\/\x00-\x1f]/g, '_').slice(0, 255) || 'attachment';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
}
