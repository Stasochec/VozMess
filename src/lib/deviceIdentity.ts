import { supabase } from './supabase';
import { useAuthStore } from '@/store/useAuthStore';
import type { PrivateKey } from 'openpgp';
import { createSecureIdentity, unlockSecureIdentity, type SecureRecipient } from './secureCrypto';

import {record,localIdentity} from './deviceVault'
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
}
const pending = new Map<string, Promise<PrivateKey>>();
export function identity(user: string) {
  const task = pending.get(user) ?? init(user).finally(() => pending.delete(user));
  pending.set(user, task);
  return task;
}
async function init(user: string) {
  assertAccount(user);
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
  return localIdentity(user,data.fingerprint);
}
export async function roster(chat: string, user: string, key: PrivateKey) {
  const { data, error } = await supabase.rpc('secure_chat_roster', { p_chat_id: chat });
  assertAccount(user);
  if (error || !data?.length) throw Error('Не удалось проверить состав чата.');
  const members = data as SecureRecipient[];
  const name = 'vozduxan_secure_trust_' + user;
  const trusted: Record<string, string> = JSON.parse(localStorage.getItem(name) || '{}');
  trusted[user] = key.getFingerprint();
  for (const m of members) {
    if (!m.fingerprint) continue;
    if (trusted[m.user_id] && trusted[m.user_id] !== m.fingerprint)
      throw Error('Ключ участника изменился. Отправка остановлена.');
    trusted[m.user_id] = m.fingerprint;
  }
  localStorage.setItem(name, JSON.stringify(trusted));
  await record('trusted:'+user,trusted);
  return { members, trusted };
}
