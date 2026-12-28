import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface Session { id: string; created_at: string; updated_at: string | null; user_agent: string | null }
interface Block { blocked_id: string; profile: { display_name: string; username: string } | null }

export function PrivacyTools({ accountId }: { accountId: string }) {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    const [sessionResult, blockResult] = await Promise.all([
      supabase.rpc('list_my_sessions'), supabase.from('blocked_users').select('blocked_id,profile:profiles!blocked_users_blocked_id_fkey(display_name,username)').eq('user_id', accountId),
    ]);
    if (sessionResult.error || blockResult.error) setError('Не удалось загрузить данные безопасности.');
    if (!sessionResult.error) setSessions(sessionResult.data || []);
    if (!blockResult.error) setBlocks(blockResult.data as unknown as Block[] || []);
  };
  useEffect(() => { void refresh(); }, [accountId]);
  return <>
    <div className="p-4 rounded-2xl bg-field border border-line space-y-3"><h3 className="font-semibold text-sm">Заблокированные пользователи</h3>
      {!blocks.length && <p className="text-secondary text-xs">Список пуст</p>}
      {blocks.map(block => <div key={block.blocked_id} className="flex justify-between gap-2 items-center"><span className="truncate text-sm">{block.profile?.display_name || block.blocked_id}</span><button type="button" className="text-accent text-sm" onClick={async () => {
        const { error } = await supabase.from('blocked_users').delete().eq('user_id', accountId).eq('blocked_id', block.blocked_id);
        if (error) setError('Не удалось снять блокировку.'); else void refresh();
      }}>Разблокировать</button></div>)}
    </div>
    <div className="p-4 rounded-2xl bg-field border border-line space-y-3"><h3 className="font-semibold text-sm">Устройства и сеансы</h3>
      <div className="max-h-52 overflow-y-auto space-y-2">{sessions.map(session => <div key={session.id} className="border-b border-line pb-2"><p className="text-xs break-words">{session.user_agent || 'Устройство'}</p><p className="text-xs text-secondary">{new Date(session.updated_at || session.created_at).toLocaleString('ru-RU')}</p></div>)}</div>
      <button type="button" className="text-rose-500 text-sm font-medium" disabled={busy} onClick={async () => {
        if (!window.confirm('Завершить все остальные сеансы?')) return;
        setBusy(true); setError('');
        const { error } = await supabase.auth.signOut({ scope: 'others' });
        if (error) setError('Не удалось завершить сеансы.'); else void refresh();
        setBusy(false);
      }}>Завершить остальные сеансы</button>
    </div>
    {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
  </>;
}
