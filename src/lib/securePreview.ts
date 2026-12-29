import { supabase } from './supabase';
import { identity, roster, assertAccount } from './deviceIdentity';
import { openContent, warmContent } from './secureRuntime';
import type { SecureRow } from './secureCrypto';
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
type Payload = Pick<SecureRow, 'ciphertext' | 'sender_key' | 'recipients'>;
const queue = new Map<
  string,
  { id: string; user: string; resolve: (p: Payload) => void; reject: () => void }
>();
function request(id: string, user: string) {
  return new Promise<Payload>((resolve, reject) => {
    if (!queue.size) queueMicrotask(flush);
    queue.set(user + ':' + id, { id, user, resolve, reject });
  });
}
async function flush() {
  const batch = [...queue.values()];
  queue.clear();
  for (let i = 0; i < batch.length; i += 50) {
    const page = batch.slice(i, i + 50);
    try {
      assertAccount(page[0].user);
      const { data, error } = await supabase
        .from('secure_message_payloads')
        .select('message_id,ciphertext,sender_key,recipients')
        .in(
          'message_id',
          page.map((p) => p.id),
        );
      if (error) throw error;
      const byId = new Map(data?.map((row) => [row.message_id, row]));
      for (const task of page) {
        const item = byId.get(task.id);
        if (item && task.user === page[0].user) task.resolve(item);
        else task.reject();
      }
    } catch {
      page.forEach((task) => task.reject());
    }
  }
}
async function read(m: Message, user: string) {
  let trusted = JSON.parse(localStorage.getItem('vozduxan_secure_trust_' + user) || '{}');
  let c = warmContent(m, user, trusted);
  if (!c) {
    const [own, payload] = await Promise.all([identity(user), request(m.id, user)]);
    if (!trusted[m.sender_id]) trusted = (await roster(m.chat_id, user, own, true)).trusted;
    c = await openContent(
      { ...m, ...payload, media_url: m.media_url ?? null },
      own,
      trusted[m.sender_id],
      user,
    );
  }
  assertAccount(user);
  return (
    messagePreview(c.text) ||
    c.attachment?.name ||
    (c.gif ? 'GIF' : c.reaction ? 'Реакция' : 'Новое сообщение')
  ).slice(0, 200);
}
