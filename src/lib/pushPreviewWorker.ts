import { localIdentity, record } from './deviceVault';
import { decryptSecureContent } from './secureCrypto';
import { messagePreview } from './messagePreview';

export async function preview(ref: string, message: string, chat: string) {
  const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
  const url = import.meta.env.VITE_SUPABASE_URL;
  if (!key || !url) throw Error();
  const response = await fetch(url + '/rest/v1/rpc/voz_push_preview', {
    method: 'POST',
    credentials: 'omit',
    cache: 'no-store',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_ref: ref, p_message: message }),
  });
  if (!response.ok) throw Error();
  const row = await response.json();
  if (row?.id !== message || row.chat_id !== chat || !row.recipients.includes(row.user_id)) throw Error();
  const own = await localIdentity(row.user_id, row.fingerprint);
  const known = await record<Record<string, string>>('trusted:' + row.user_id);
  const body = await decryptSecureContent(row, own, known?.[row.sender_id] || row.sender_fp);
  return (messagePreview(body.text) || body.attachment?.name || (body.gif ? 'GIF' : 'Новое сообщение')).slice(
    0,
    200,
  );
}
