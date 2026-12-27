import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';

interface Invite {
  code: string;
  created_at: string;
  expires_at: string;
  used_at: string | null;
  revoked_at: string | null;
}

interface RegistrationState {
  invite_only: boolean;
  invites: Invite[];
}

export function RegistrationInvitesPanel() {
  const [state, setState] = useState<RegistrationState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  const perform = async (action: string, code?: string, enabled?: boolean) => {
    setBusy(true);
    setError('');
    const { data, error } = await supabase.rpc('manage_registration_invites', {
      p_action: action,
      ...(code ? { p_code: code } : {}),
      ...(enabled !== undefined ? { p_enabled: enabled } : {}),
    });
    if (error) setError('Не удалось изменить настройки регистрации.');
    else setState(data);
    setBusy(false);
  };

  useEffect(() => { void perform('list'); }, []);

  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(code);
    } catch {
      setError('Скопируйте код вручную.');
    }
  };

  return (
    <section className="rounded-2xl border border-orange-500/30 bg-orange-500/5 p-4 space-y-3">
      <h3 className="font-semibold text-sm flex items-center gap-2">
        <KeyRound className="w-4 h-4 text-accent" /> Регистрация друзей
      </h3>
      {state && <>
        <label className="flex gap-3 items-center justify-between text-sm">
          <span>Только по приглашению</span>
          <input type="checkbox" className="accent-[#FF7A00] w-5 h-5" checked={state.invite_only}
            disabled={busy} onChange={e => void perform('configure', undefined, e.target.checked)} />
        </label>
        <p className="text-sm text-secondary">Код действует 7 дней и позволяет создать один аккаунт.</p>
        <button disabled={busy} onClick={() => void perform('create')}
          className="rounded-xl bg-brand-500 text-[#281705] px-4 py-2 text-sm font-semibold disabled:opacity-50">
          Создать код
        </button>
        <div className="space-y-2 max-h-64 overflow-auto">
          {state.invites.map(invite => {
            const status = invite.used_at ? 'Использован' : invite.revoked_at ? 'Отозван' :
              Date.parse(invite.expires_at) <= Date.now() ? 'Истёк' : '';
            return (
              <div key={invite.code} className="rounded-xl border border-white/10 p-3 space-y-2">
                <input readOnly value={invite.code} aria-label="Код приглашения" className="w-full font-mono text-sm bg-transparent" onFocus={e => e.target.select()} />
                {status ? <p className="text-sm text-secondary">{status}</p> :
                  <div className="flex items-center gap-3 text-sm">
                    <button onClick={() => void copy(invite.code)} className="text-accent font-semibold">{copied === invite.code ? 'Скопировано' : 'Копировать'}</button>
                    <button disabled={busy} onClick={() => void perform('revoke', invite.code)} className="text-secondary">Отозвать</button>
                  </div>}
              </div>
            );
          })}
        </div>
      </>}
      {error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{error}</p>}
    </section>
  );
}
