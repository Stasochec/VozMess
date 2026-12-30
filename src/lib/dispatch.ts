import { assertAccount } from './deviceIdentity';
import { getSupabaseCredentials, supabase } from './supabase';
import { CHAT_MEDIA_BUCKET } from './storage';

export type Envelope = {
  p_message_id: string;
  p_chat_id: string;
  p_ciphertext: string;
  p_recipients: string[];
  p_fingerprint: string;
  p_media_path: string | null;
  p_silent: boolean;
  p_deliver_at: string | null;
};
export type Pending = { user: string; at: number; args: Envelope; blocked?: boolean };
const event = 'voz-outbox';
export function watchQueue(fn: () => void) {
  window.addEventListener(event, fn);
  return () => window.removeEventListener(event, fn);
}
async function store<T>(op: (s: IDBObjectStore) => IDBRequest<T>, write = false) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('vozduxan-outbox', 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore('pending', { keyPath: 'args.p_message_id' }).createIndex('user', 'user');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('pending', write ? 'readwrite' : 'readonly');
      const req = op(tx.objectStore('pending'));
      tx.oncomplete = () => {
        resolve(req.result);
        if (write) window.dispatchEvent(new Event(event));
      };
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function pending(user: string): Promise<Pending[]> {
  const rows: Pending[] = await store((s) => s.index('user').getAll(user));
  return rows.sort((a, b) => a.at - b.at);
}
export const discard = (id: string) => store((s) => s.delete(id), true);
const save = (row: Pending) => store((s) => s.put(row), true);
async function lock<T>(id: string, fn: () => Promise<T>) {
  return navigator.locks ? navigator.locks.request('voz-send-' + id, fn) : fn();
}
async function attempt(row: Pending, first = false) {
  const { args, user } = row;
  const id = args.p_message_id;
  if (!navigator.onLine) return false;
  if (!first && !(await store((s) => s.get(id)))) return false;
  if (Date.now() - row.at > 86400000) {
    if (!row.blocked) await save({ ...row, blocked: true });
    return false;
  }
  assertAccount(user);
  const response = await Promise.resolve(supabase.rpc('send_encrypted_message', args)).catch(() => null);
  if (!response) return false;
  const { data, error, status } = response;
  if (!error && data === id) {
    await discard(id);
    return true;
  }
  if (error && (status === 0 || status >= 500 || status === 429 || status === 408 || status === 401))
    return false;
  if (first) {
    await discard(id);
    throw Error('Отправка отклонена. Проверьте состав чата и права.');
  }
  await save({ ...row, blocked: true });
  return false;
}
export async function dispatch(user: string, args: Envelope) {
  const row = { user, args, at: Date.now() };
  return lock(args.p_message_id, async () => {
    assertAccount(user);
    if (args.p_deliver_at) {
      const { data, error } = await supabase.rpc('send_encrypted_message', args);
      if (error || data !== args.p_message_id) throw Error('Проверьте очередь публикаций и соединение.');
      return true;
    }
    await save(row);
    return attempt(row, true);
  });
}
export async function flush(user: string, only?: string) {
  if (!navigator.onLine) return false;
  let sent = false;
  for (const row of await pending(user)) {
    const id = row.args.p_message_id;
    if (only ? id !== only : row.blocked) continue;
    if (await lock(id, () => attempt(row))) sent = true;
  }
  return sent;
}
export async function uploadCipher(
  user: string,
  path: string,
  blob: Blob,
  signal: AbortSignal,
  progress: (n: number) => void,
) {
  const { url, key } = getSupabaseCredentials();
  const { data } = await supabase.auth.getSession();
  if (!data.session || data.session.user.id !== user) throw Error('Войдите снова.');
  assertAccount(user);
  signal.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url.replace(/\/$/, '') + '/storage/v1/object/' + CHAT_MEDIA_BUCKET + '/' + path);
    xhr.setRequestHeader('apikey', key);
    xhr.setRequestHeader('Authorization', 'Bearer ' + data.session!.access_token);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(Math.round((100 * e.loaded) / e.total));
    };
    const stop = () => xhr.abort();
    signal.addEventListener('abort', stop, { once: true });
    xhr.onloadend = () => {
      signal.removeEventListener('abort', stop);
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(Error(signal.aborted ? 'Загрузка отменена' : 'Не удалось загрузить зашифрованный файл.'));
    };
    xhr.timeout = 300000;
    xhr.send(blob);
  });
}
