import {DeviceCheck} from '../auth/DeviceCheck'
import { TwoFactor } from './TwoFactor';
function deviceName(ua: string) {
  const platform = /iPhone/.test(ua)
    ? 'iPhone'
    : /iPad/.test(ua)
      ? 'iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Windows/.test(ua)
          ? 'Windows'
          : /Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : 'Устройство';
  const browser = /Edg/.test(ua)
    ? 'Edge'
    : /Firefox|FxiOS/.test(ua)
      ? 'Firefox'
      : /Chrome|CriOS/.test(ua)
        ? 'Chrome'
        : /Safari/.test(ua)
          ? 'Safari'
          : 'Браузер';
  return platform + ' · ' + browser;
}
import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface Session {
  is_current: boolean;
  id: string;
  created_at: string;
  updated_at: string | null;
  user_agent: string | null;
}
interface Block {
  blocked_id: string;
  profile: { display_name: string; username: string } | null;
}

export function PrivacyTools({ accountId }: { accountId: string }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    const [sessionResult, blockResult] = await Promise.all([
      supabase.rpc('voz_devices'),
      supabase
        .from('blocked_users')
        .select('blocked_id,profile:profiles!blocked_users_blocked_id_fkey(display_name,username)')
        .eq('user_id', accountId),
    ]);
    if (sessionResult.error || blockResult.error) setError('Не удалось загрузить данные безопасности.');
    if (!sessionResult.error) setSessions(sessionResult.data || []);
    if (!blockResult.error) setBlocks((blockResult.data as unknown as Block[]) || []);
  };
  useEffect(() => {
    void refresh();
  }, [accountId]);
  return (
    <>
      <TwoFactor />
      <div className="p-4 rounded-2xl bg-field border border-line space-y-3">
        <h3 className="font-semibold text-sm">Заблокированные пользователи</h3>
        {!blocks.length && <p className="text-secondary text-xs">Список пуст</p>}
        {blocks.map((block) => (
          <div key={block.blocked_id} className="flex justify-between gap-2 items-center">
            <span className="truncate text-sm">{block.profile?.display_name || block.blocked_id}</span>
            <button
              type="button"
              className="text-accent text-sm"
              onClick={async () => {
                const { error } = await supabase
                  .from('blocked_users')
                  .delete()
                  .eq('user_id', accountId)
                  .eq('blocked_id', block.blocked_id);
                if (error) setError('Не удалось снять блокировку.');
                else void refresh();
              }}
            >
              Разблокировать
            </button>
          </div>
        ))}
      </div>
      <div className="p-4 rounded-2xl bg-field border border-line space-y-3">
        <h3 className="font-semibold text-sm">Устройства и сеансы</h3>
<DeviceCheck/>
        <div className="max-h-64 overflow-y-auto divide-y divide-line">
          {sessions.map((session) => (
            <div key={session.id} className="flex items-center justify-between gap-2 py-3">
              <div className="min-w-0">
                <p className="font-medium text-sm">{deviceName(session.user_agent || '')}</p>
                <p className="text-xs text-secondary">
                  Обновлён {new Date(session.updated_at || session.created_at).toLocaleString('ru-RU')}
                </p>
              </div>
              {session.is_current ? (
                <span className="text-accent text-xs">Это устройство</span>
              ) : (
                <button
                  type="button"
                  className="py-2 text-sm text-rose-500"
                  disabled={busy}
                  onClick={async () => {
                    if (!confirm('Завершить этот сеанс на другом устройстве?')) return;
                    setBusy(true);
                    setError('');
                    try {
                      const result = await supabase.rpc('voz_end_session', { p_id: session.id });
                      if (result.error) throw result.error;
                      await refresh();
                    } catch {
                      setError('Не удалось завершить сеанс.');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Завершить
                </button>
              )}
            </div>
          ))}
        </div>
        <button type="button" className="mr-3 text-sm text-accent" onClick={() => void refresh()}>
          Обновить
        </button>
        <button
          type="button"
          className="text-rose-500 text-sm font-medium"
          disabled={busy}
          onClick={async () => {
            if (!window.confirm('Завершить все остальные сеансы?')) return;
            setBusy(true);
            setError('');
            const { error } = await supabase.auth.signOut({ scope: 'others' });
            if (error) setError('Не удалось завершить сеансы.');
            else void refresh();
            setBusy(false);
          }}
        >
          Завершить остальные сеансы
        </button>
      </div>
      {error && (
        <p role="alert" className="text-sm text-rose-500">
          {error}
        </p>
      )}
    </>
  );
}
