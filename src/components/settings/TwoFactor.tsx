import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
type Setup = { id: string; qr: string; secret: string };
export function TwoFactor() {
  const [enabled, setEnabled] = useState<string>();
  const [setup, setSetup] = useState<Setup>();
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [code, setCode] = useState('');
  const [backup, setBackup] = useState<boolean>();
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Проверьте соединение и повторите попытку.');
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    const { data, error } = await supabase.auth.mfa.listFactors();
    if (error) throw Error('Не удалось проверить двухфакторную защиту.');
    setEnabled(data.totp.find((f) => f.status === 'verified')?.id);
    const copy = await supabase.rpc('voz_get_backup');
    if (!copy.error) setBackup(!!copy.data);
  }
  useEffect(() => {
    void run(load);
  }, []);
  async function start() {
    const result = await supabase.auth.mfa.enroll({
      factorType: 'totp',
      issuer: 'Vozduxan',
      friendlyName: 'Vozduxan ' + crypto.randomUUID().slice(0, 8),
    });
    if (result.error) throw Error('Не удалось создать ключ для аутентификатора. Повторите попытку.');
    const { id, totp } = result.data;
    setSetup({ id, secret: totp.secret, qr: totp.qr_code });
  }
  async function verify() {
    const factorId = setup?.id || enabled;
    if (!factorId) return;
    const check = await supabase.auth.mfa.challengeAndVerify({ factorId, code });
    if (check.error) throw Error('Неверный или просроченный код. Введите новый код.');
    if (removing) {
      const result = await supabase.auth.mfa.unenroll({ factorId });
      if (result.error) throw Error('Не удалось отключить защиту.');
      await supabase.auth.refreshSession();
    }
    setCode('');
    setSetup(undefined);
    setRemoving(false);
    await load();
  }
  return (
    <>
      <div className="p-4 rounded-2xl bg-field border border-line space-y-3">
        <h3 className="font-semibold text-sm">Двухфакторная аутентификация</h3>
        {setup || removing ? (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) void run(verify);
            }}
          >
            {setup && (
              <>
                <p className="text-sm">
                  Отсканируйте QR-код в приложении-аутентификаторе или добавьте ключ вручную.
                </p>
                <img
                  width="192"
                  height="192"
                  className="mx-auto p-2 bg-white rounded-xl"
                  src={setup.qr}
                  alt="QR-код для аутентификатора"
                />
                <code className="block select-all text-center break-all text-sm">{setup.secret}</code>
                <p className="text-xs text-secondary">
                  Сохраните ключ в надёжном месте. Если потеряете телефон и ключ, одного пароля для входа
                  будет недостаточно. Другие сеансы могут завершиться.
                </p>
              </>
            )}
            <label className="block text-sm">
              Код из приложения
              <input
                required
                autoComplete="one-time-code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                className="block w-full p-3 mt-2 bg-surface rounded-lg tracking-widest"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </label>
            <div className="flex gap-4 text-sm">
              <button className="text-accent font-medium" disabled={busy}>
                {removing ? 'Подтвердить отключение' : 'Подтвердить код'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    if (setup) await supabase.auth.mfa.unenroll({ factorId: setup.id });
                    setCode('');
                    setSetup(undefined);
                    setRemoving(false);
                  })
                }
              >
                Отмена
              </button>
            </div>
          </form>
        ) : (
          <>
            <p className="text-xs text-secondary">
              {enabled
                ? 'Включена. При входе потребуется код из приложения.'
                : 'Для входа вместе с паролем потребуется одноразовый код.'}
            </p>
            <button
              className="text-accent text-sm font-medium"
              disabled={busy}
              onClick={() => (enabled ? setRemoving(true) : void run(start))}
            >
              {enabled ? 'Отключить 2FA' : 'Настроить 2FA'}
            </button>
          </>
        )}
        {error && (
          <p role="alert" className="text-sm text-rose-500">
            {error}
          </p>
        )}
      </div>
      <div className="p-4 rounded-2xl bg-field border border-line space-y-2">
        <h3 className="font-semibold text-sm">Перенос переписки</h3>
        <p className="text-xs text-secondary">
          {backup === undefined
            ? 'Проверяем копию…'
            : backup
              ? 'Зашифрованная копия ключа сохранена. На новом устройстве войдите с паролем.'
              : 'Выйдите и снова войдите с паролем на устройстве, где открывается история. Копия ключа создастся автоматически.'}
        </p>
        <p className="text-xs text-secondary">
          Перед сбросом пароля сохраните запасную копию в разделе «Сквозное шифрование». Для защиты автоматической копии
          используйте длинный уникальный пароль.
        </p>
      </div>
    </>
  );
}
