import { supabase } from './supabase';
import { identity, roster, assertAccount } from './deviceIdentity';
import { decryptSecureContent } from './secureCrypto';
import { messagePreview } from './messagePreview';
import type { Message } from '@/types';

const pending = new Map<string, Promise<string>>();
export function securePreview(m: Message, user: string) {
  const id = user + ':' + m.id;
  const existing = pending.get(id);
  if (existing) return existing;
  const task = read(m, user).finally(() => pending.delete(id));
  pending.set(id, task);
  return task;
}
async function read(m: Message, user: string) {
  const [own, payload] = await Promise.all([
    identity(user),
    supabase
      .from('secure_message_payloads')
      .select('ciphertext,sender_key,recipients')
      .eq('message_id', m.id)
      .single(),
  ]);
  if (payload.error || !payload.data) throw Error();
  let trusted = JSON.parse(localStorage.getItem('vozduxan_secure_trust_' + user) || '{}');
  if (!trusted[m.sender_id]) trusted = (await roster(m.chat_id, user, own)).trusted;
  const c = await decryptSecureContent(
    { ...m, ...payload.data, media_url: m.media_url ?? null },
    own,
    trusted[m.sender_id],
  );
  assertAccount(user);
  return (
    messagePreview(c.text) ||
    c.attachment?.name ||
    (c.gif ? 'GIF' : c.reaction ? 'Реакция' : 'Новое сообщение')
  ).slice(0, 200);
}
