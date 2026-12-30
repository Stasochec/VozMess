import { validGif } from './gifMedia';
import type { PrivateKey } from 'openpgp';
import { decryptSecureContent, type SecureContent, type SecureRow } from './secureCrypto';
import type { Message } from '@/types';
import { useAuthStore } from '@/store/useAuthStore';

let worker: Worker | undefined,
  failed = false,
  sequence = 0,
  generation = 0;
const tasks = new Map<number, { resolve: (v: SecureContent) => void; reject: () => void }>();
const recent = new Map<string, { content: SecureContent; until: number; expected: string }>();
const now = () => Date.now();

// The history window survives chat switches within an authenticated tab. Keep
// signed ciphertext, including edits, for it. Always re-check signatures on read.
type Packet = {
  ciphertext: string;
  sender_key: string;
  recipients: string[];
  message_id?: string;
  target?: string;
};
const packets = new Map<string, { rows: Packet[]; expires: number; size: number }>();
let volume = 0;
function forget(key: string) {
  const item = packets.get(key);
  if (item) {
    volume -= item.size;
    packets.delete(key);
  }
}
export function keepPackets(user: string, key: string, rows: Packet[], expires: string) {
  if (user !== useAuthStore.getState().user?.id) return;
  const id = user + ':' + key;
  forget(id);
  const size = rows.reduce(
    (n, item) => n + item.ciphertext.length + item.sender_key.length + item.recipients.length * 36 + 240,
    0,
  );
  const end = Date.parse(expires);
  if (!size || size > 512 * 1024 || !Number.isFinite(end) || end <= now()) return;
  while (volume + size > 6 * 1024 * 1024 || packets.size >= 900) forget(packets.keys().next().value!);
  packets.set(id, { rows, expires: end, size });
  volume += size;
}
export function getPackets(user: string, key: string) {
  const id = user + ':' + key;
  const item = packets.get(id);
  if (!item || user !== useAuthStore.getState().user?.id) return [];
  if (item.expires <= now()) {
    forget(id);
    return [];
  }
  packets.delete(id);
  packets.set(id, item);
  return item.rows;
}
function stop() {
  worker?.terminate();
  worker = undefined;
  for (const t of tasks.values()) t.reject();
  tasks.clear();
}
export function clearSecureRuntime() {
  generation++;
  stop();
  recent.clear();
  packets.clear();
  volume = 0;
  failed = false;
}
useAuthStore.subscribe((state, old) => {
  if (state.user?.id !== old.user?.id) clearSecureRuntime();
});
function prune() {
  for (const [id, item] of packets) if (item.expires <= now()) forget(id);
  for (const [id, v] of recent) if (v.until <= now()) recent.delete(id);
}
setInterval(prune, 60000);

export function warmContent(message: Message, user: string, trusted: Record<string, string>) {
  const hit = recent.get(user + ':' + message.id);
  if (
    !hit ||
    hit.until <= now() ||
    hit.content.senderId !== message.sender_id ||
    hit.content.chatId !== message.chat_id ||
    hit.expected !== trusted[message.sender_id] ||
    Date.parse(message.expires_at) <= now()
  )
    return;
  return hit.content;
}

export function prepareWorker() {
  if (failed || typeof Worker === 'undefined') return;
  try {
    if (!worker) {
      worker = new Worker(new URL('./decrypt.worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => {
        const task = tasks.get(data.id);
        tasks.delete(data.id);
        if (data.failed) task?.reject();
        else task?.resolve(data.content);
      };
      worker.onerror = () => {
        failed = true;
        stop();
      };
    }
  } catch {
    failed = true;
  }
}
async function background(row: SecureRow, key: PrivateKey, expected: string, user: string) {
  if (!failed && typeof Worker !== 'undefined') {
    const epoch = generation;
    try {
      prepareWorker();
      const id = ++sequence;
      return await new Promise<SecureContent>((resolve, reject) => {
        const timer = setTimeout(() => {
          tasks.delete(id);
          reject();
        }, 15000);
        tasks.set(id, {
          resolve: (v) => {
            clearTimeout(timer);
            resolve(v);
          },
          reject: () => {
            clearTimeout(timer);
            reject();
          },
        });
        worker!.postMessage({ id, user, own: key.getFingerprint(), row, expected });
      });
    } catch {
      if (epoch !== generation) throw Error('Сеанс завершён');
    }
  }
  return decryptSecureContent(row, key, expected);
}
export async function openContent(
  row: SecureRow,
  key: PrivateKey,
  expected: string,
  user: string,
  cache = true,
) {
  const epoch = generation;
  const content = await background(row, key, expected, user);
  if (epoch !== generation || useAuthStore.getState().user?.id !== user) throw Error('Сеанс завершён');
  if (content.gif && !validGif(content.gif)) throw Error('Некорректная GIF');
  if (cache && !content.attachment && content.text.length <= 8192 && Date.parse(row.expires_at) > now()) {
    const id = user + ':' + row.id;
    recent.delete(id);
    if (recent.size >= 360) recent.delete(recent.keys().next().value!);
    recent.set(id, { content, until: Math.min(Date.parse(row.expires_at), now() + 5 * 60000), expected });
  }
  return content;
}
