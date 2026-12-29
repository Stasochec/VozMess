import { supabase } from './supabase';
import { assertAccount, identity, remember } from './deviceIdentity';
import { openKey, sealKey, type Backup } from './keyBackup';
import { takeLoginPassword } from '@/store/useAuthStore';

const running = new Map<string, Promise<string>>();
export function prepareDevice(user: string, sessionId: string) {
  const task = running.get(sessionId) ?? sync(user).finally(() => running.delete(sessionId));
  running.set(sessionId, task);
  return task;
}
export async function sync(user: string, password = takeLoginPassword(user)) {
  if (!password) return '';
  try {
    const result = await supabase.rpc('voz_get_backup');
    if (result.error) throw result.error;
    const backup: Backup | null = result.data;
    assertAccount(user);
    if (backup) {
      const { data, error } = await supabase
        .from('secure_user_keys')
        .select('fingerprint')
        .eq('user_id', user)
        .single();
      if (error || !data || data.fingerprint !== backup.fingerprint) throw Error();
      const restored = await openKey(user, password, backup, data.fingerprint).catch(() => null);
      if (restored) {
        await remember(user, restored);
        return '';
      }
    }
    // A verified login on a device with the original key can rewrap it after password recovery.
    const own = await identity(user);
    const copy = await sealKey(user, password, own);
    assertAccount(user);
    const saved = await supabase.rpc('voz_save_backup', {
      p_fingerprint: copy.fingerprint,
      p_salt: copy.salt,
      p_nonce: copy.nonce,
      p_sealed: copy.sealed,
    });
    if (saved.error) throw saved.error;
    return '';
  } catch {
    return 'Автоперенос ключа не завершён. Войдите с паролем на устройстве с доступом к истории, затем повторите вход здесь. Также можно восстановить копию в разделе «Сквозное шифрование».';
  }
}
