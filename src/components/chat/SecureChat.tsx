import { useState } from 'react';
import { encryptKey, type PrivateKey } from 'openpgp';
import { supabase } from '@/lib/supabase';
import { remember } from '@/lib/deviceIdentity';
import { unlockSecureIdentity, type SecureRecipient } from '@/lib/secureCrypto';

export default function SecureChat({
  user,
  own,
  members,
  onClose,
}: {
  user: string;
  own?: PrivateKey;
  members: SecureRecipient[];
  onClose: () => void;
}) {
  const [password, setPassword] = useState('');
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function transfer() {
    setBusy(true);
    try {
      if (own) {
        const backup = await encryptKey({ privateKey: own, passphrase: password });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([backup.armor()], { type: 'application/pgp-keys' }));
        a.download = 'Vozduxan-' + own.getFingerprint().slice(-8) + '.asc';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } else {
        const { data, error } = await supabase
          .from('secure_user_keys')
          .select('fingerprint')
          .eq('user_id', user)
          .single();
        if (error || !data) throw Error();
        const armored = file
          ? await file.text()
          : localStorage.getItem('vozduxan_secure_key_' + user + '_' + data.fingerprint);
        if (!armored) throw Error();
        const key = await unlockSecureIdentity(armored, password, data.fingerprint);
        await remember(user, key);
      }
      onClose();
    } catch {
      setError(own ? 'Не удалось создать копию.' : 'Проверьте файл ключа и пароль копии.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="flex-1 min-w-0 overflow-y-auto bg-surface text-ink p-5">
      <div className="mx-auto max-w-md space-y-5">
        <button className="text-accent py-2" onClick={onClose}>
          ← К переписке
        </button>
        <h2 className="font-semibold text-xl">Сквозное шифрование</h2>
        <p className="text-sm text-secondary">
          Новые сообщения и файлы шифруются на устройстве. Для дополнительной проверки сравните отпечатки с
          друзьями по другому каналу.
        </p>
        <div className="divide-y divide-zinc-500/20">
          {members.map((m) => (
            <div className="py-2" key={m.user_id}>
              {m.user_id === user ? 'Вы' : m.display_name}
              <div className="text-xs font-mono break-all text-secondary">
                {m.fingerprint
                  ?.toUpperCase()
                  .match(/.{1,4}/g)
                  ?.join(' ') || 'Ожидаем первый вход в 3.6'}
              </div>
            </div>
          ))}
        </div>
        <h3 className="font-semibold">
          {own ? 'Перенос на другое устройство' : 'Открыть переписку на этом устройстве'}
        </h3>
        <p className="text-sm text-secondary">
          {own
            ? 'Сохраните копию до очистки данных браузера. Без копии или старого устройства доступ к переписке будет потерян. Задайте отдельный пароль от 12 символов.'
            : 'На старом устройстве нажмите на замок и сохраните копию. Выберите её здесь и введите пароль копии. Для локального ключа 3.5 достаточно пароля.'}
        </p>
        {!own && (
          <input
            className="w-full"
            type="file"
            accept=".asc"
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        )}
        <input
          className="w-full bg-field p-3 rounded-xl"
          autoComplete="new-password"
          type="password"
          value={password}
          placeholder="Пароль резервной копии"
          onChange={(e) => setPassword(e.target.value)}
        />
        <button
          disabled={busy || password.length < (own ? 12 : 1)}
          className="rounded-xl bg-brand-500 text-white p-3 disabled:opacity-50"
          onClick={transfer}
        >
          {own ? 'Сохранить копию' : 'Восстановить ключ'}
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  );
}
