import { supabase } from './supabase';
import { useAuthStore } from '@/store/useAuthStore';
import type { PrivateKey } from 'openpgp';
import { createSecureIdentity, unlockSecureIdentity, type SecureRecipient } from './secureCrypto';

import { record, localIdentity } from './deviceVault';
export function assertAccount(user: string) {
  if (!user || useAuthStore.getState().user?.id !== user) throw Error('Войдите снова.');
}
export async function remember(user: string, key: PrivateKey) {
  assertAccount(user);
  const wrapping = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const id = user + ':' + key.getFingerprint();
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(id) },
    wrapping,
    new TextEncoder().encode(key.armor()),
  );
  await record(id, { key: wrapping, iv, sealed });
  unlocked = undefined;
  rosters.clear();
}
let unlocked: { user: string; key: PrivateKey; until: number } | undefined;
const rosters = new Map<string, { until: number; members: SecureRecipient[] }>();
export function clearDeviceCache() {
  unlocked = undefined;
  rosters.clear();
  pending.clear();
}
useAuthStore.subscribe((state, old) => {
  if (state.user?.id !== old.user?.id) clearDeviceCache();
});
setInterval(() => {
  if (unlocked && unlocked.until <= Date.now()) unlocked = undefined;
}, 60000);
const pending = new Map<string, Promise<PrivateKey>>();
export function identity(user: string) {
  assertAccount(user);
  if (unlocked?.user === user && unlocked.until > Date.now()) return Promise.resolve(unlocked.key);
  const task =
    pending.get(user) ??
    init(user)
      .then((key) => {
        assertAccount(user);
        if (pending.get(user) === task) unlocked = { user, key, until: Date.now() + 300000 };
        return key;
      })
      .finally(() => {
        if (pending.get(user) === task) pending.delete(user);
      });
  pending.set(user, task);
  return task;
}
async function init(user: string) {
  assertAccount(user);
  if (!navigator.onLine) {
    const fp = JSON.parse(localStorage.getItem('vozduxan_secure_trust_' + user) || '{}')[user];
    if (!fp) throw Error('Открой чат при подключении к сети для загрузки ключей.');
    return localIdentity(user, fp);
  }
  const { data, error } = await supabase
    .from('secure_user_keys')
    .select('fingerprint')
    .eq('user_id', user)
    .maybeSingle();
  if (error) throw Error('Нет связи с хранилищем ключей.');
  if (!data) {
    const pass = crypto.randomUUID() + crypto.randomUUID();
    const created = await createSecureIdentity(user, pass);
    const key = await unlockSecureIdentity(created.privateKey, pass, created.fingerprint);
    await remember(user, key);
    assertAccount(user);
    const insert = await supabase
      .from('secure_user_keys')
      .insert({ user_id: user, fingerprint: created.fingerprint, public_key: created.publicKey });
    if (!insert.error) return key;
    if (insert.error.code === '23505') throw Error('Ключ уже создан. Обновите страницу.');
    throw Error('Не удалось зарегистрировать ключ. Повторите попытку.');
  }
  return localIdentity(user, data.fingerprint);
}
export async function roster(
  chat: string,
  user: string,
  key: PrivateKey | Promise<PrivateKey>,
  allowRecent = false,
) {
  const cacheKey = user + ':' + chat;
  const cached = rosters.get(cacheKey);
  let { data, error } =
    cached && ((allowRecent && cached.until > Date.now()) || !navigator.onLine)
      ? { data: cached.members, error: null }
      : await supabase.rpc('secure_chat_roster', { p_chat_id: chat });
  const own = await key;
  assertAccount(user);
  // The first roster request can race creation of this device's public key.
  if (!error && !data?.some((m: SecureRecipient) => m.user_id === user && m.fingerprint)) {
    ({ data, error } = await supabase.rpc('secure_chat_roster', { p_chat_id: chat }));
    assertAccount(user);
  }
  if (error || !data?.length) throw Error('Не удалось проверить состав чата.');
  const members = data as SecureRecipient[];
  const name = 'vozduxan_secure_trust_' + user;
  const trusted: Record<string, string> = JSON.parse(localStorage.getItem(name) || '{}');
  trusted[user] = own.getFingerprint();
  assertAccount(user);
  for (const m of members) {
    if (!m.fingerprint) continue;
    if (trusted[m.user_id] && trusted[m.user_id] !== m.fingerprint)
      throw Error(
        'Изменился ключ участника «' + m.display_name + '». Отправка остановлена. Сверьте отпечатки ключей.',
      );
    trusted[m.user_id] = m.fingerprint;
  }
  const serialized = JSON.stringify(trusted);
  if (localStorage.getItem(name) !== serialized) {
    localStorage.setItem(name, serialized);
    await record('trusted:' + user, trusted);
  }
  if (data !== cached?.members) {
    if (rosters.size >= 16) rosters.delete(rosters.keys().next().value!);
    rosters.set(cacheKey, { until: Date.now() + 15000, members });
  }
  return { members, trusted };
}
