import { useState, useEffect } from 'react';
import { supabase } from '@/lib/supabase';

type Info = {
  approval: boolean;
  comments: boolean;
  requests: { id: string; name: string; username: string }[] | null;
  log: { at: string; action: string; actor: string; person: string }[] | null;
};
export function CommunityTools({ id, channel }: { id: string; channel: boolean }) {
  const [info, show] = useState<Info>();
  const [busy, lock] = useState(false);
  const [error, note] = useState('');
  async function run(action = 'view', p_person?: string) {
    lock(true);
    const { data, error } = await supabase.rpc('community_tools', { p_chat: id, p_action: action, p_person });
    if (error) note('Не удалось выполнить действие. Обнови список и проверь права.');
    else {
      show(data);
      note('');
    }
    lock(false);
  }
  useEffect(() => {
    void run();
  }, [id]);
  return (
    <section className="vx-panel bg-field border border-line rounded-2xl p-4">
      <div className="flex items-center justify-between">
        <strong>Управление</strong>
        <button disabled={busy} onClick={() => void run()}>
          Обновить
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {info && (
        <>
          <label className="flex items-center gap-3">
            <input
              type="checkbox"
              className="accent-orange-500 size-5"
              disabled={busy}
              checked={info.approval}
              onChange={() => void run(info.approval ? 'auto' : 'manual')}
            />
            Принимать по заявке
          </label>
          {channel && (
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                className="accent-orange-500 size-5"
                disabled={busy}
                checked={info.comments}
                onChange={() => void run(info.comments ? 'close' : 'open')}
              />
              Разрешить комментарии
            </label>
          )}
          {info.requests?.map((p) => (
            <div key={p.id} className="flex flex-wrap items-center gap-2 border-t border-line">
              <span className="mr-auto truncate">
                {p.name} @{p.username}
              </span>
              <button disabled={busy} onClick={() => void run('approve', p.id)}>
                Принять
              </button>
              <button disabled={busy} onClick={() => void run('reject', p.id)}>
                Отклонить
              </button>
            </div>
          ))}
          <details>
            <summary>Журнал действий</summary>
            <div className="max-h-56 overflow-auto">
              {info.log?.map((l, i) => (
                <div key={i} className="py-2 border-t border-line">
                  {l.actor} · {l.action} {l.person}
                  <small className="block text-secondary">{new Date(l.at).toLocaleString('ru')}</small>
                </div>
              )) || 'Пока нет событий'}
            </div>
          </details>
        </>
      )}
    </section>
  );
}
