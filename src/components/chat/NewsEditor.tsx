import { useEffect, useRef, useState } from 'react';
import { CalendarClock, X, Trash2, BellOff, Send, FileText } from 'lucide-react';
import { version } from '../../../package.json';
import { supabase } from '@/lib/supabase';
import { useChatStore } from '@/store/useChatStore';
import { RichMessageText } from './RichMessageText';
import { NEWS_ID } from '@/lib/news';
declare const __NEWS_NOTES__: string;
const template = 'Vozduxan ' + version + '\n' + __NEWS_NOTES__;
type Job = { id: string; body: string; publish_at: string; quiet: boolean };
export default function NewsEditor({ user, close }: { user: string; close: () => void }) {
  const name = 'voz-news-draft:' + user;
  const used = 'voz-news-template:' + user + ':' + version;
  const [body, write] = useState(
    () => sessionStorage.getItem(name) ?? (localStorage.getItem(used) ? '' : template),
  );
  const [when, schedule] = useState('');
  const [quiet, silence] = useState(false);
  const [preview, toggle] = useState(false);
  const [jobs, list] = useState<Job[]>([]);
  const [message, notify] = useState('');
  const [busy, lock] = useState(false);
  const id = useRef(crypto.randomUUID());
  const request = useRef(0);
  const change = (v: string) => {
    write(v);
    sessionStorage.setItem(name, v);
    id.current = crypto.randomUUID();
    notify('');
  };
  async function run(action: string, job?: string) {
    const seq = ++request.current;
    if (
      action === 'post' &&
      when &&
      (!Number.isFinite(Date.parse(when)) ||
        Date.parse(when) < Date.now() + 15000 ||
        Date.parse(when) > Date.now() + 365 * 86400000)
    )
      return notify('Выбери время от 15 секунд до года вперёд.');
    lock(true);
    notify('');
    try {
      const { data, error } = await supabase.rpc('news_editor', {
        p_action: action,
        ...(action === 'post'
          ? {
              p_id: id.current,
              p_text: body.trim(),
              p_at: when ? new Date(when).toISOString() : null,
              p_quiet: quiet,
            }
          : job
            ? { p_id: job }
            : {}),
      });
      if (seq !== request.current || useChatStore.getState().accountId !== user) return;
      if (error || !Array.isArray(data)) throw Error();
      list(data);
      if (action === 'post') {
        localStorage.setItem(used, '1');
        change('');
        toggle(false);
        schedule('');
        silence(false);
        if (!when) {
          void useChatStore.getState().fetchMessages(NEWS_ID);
          void useChatStore.getState().fetchChats();
          close();
        } else notify('Публикация запланирована');
      }
    } catch {
      notify('Проверь соединение и права владельца. Текст остался в черновике.');
    } finally {
      if (seq === request.current) lock(false);
    }
  }
  useEffect(() => {
    void run('list');
    return () => {
      request.current++;
    };
  }, []);
  return (
    <div
      className="news-overlay"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !busy) close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) close();
      }}
    >
      <section role="dialog" aria-modal="true" aria-label="Новая публикация" className="news-editor">
        <header>
          <h2>{preview ? 'Предпросмотр' : 'Новая публикация'}</h2>
          <button className="tool" disabled={busy} onClick={close} aria-label="Закрыть">
            <X size={20} />
          </button>
        </header>
        <fieldset disabled={busy}>
          {!preview ? (
            <>
              <button
                className="news-link"
                onClick={() => {
                  if (!body.trim() || confirm('Заменить черновик списком изменений?')) change(template);
                }}
              >
                <FileText size={16} /> Что нового в {version}
              </button>
              <textarea
                autoFocus
                aria-label="Текст публикации"
                placeholder="О чём расскажем?"
                maxLength={8000}
                value={body}
                onChange={(e) => change(e.target.value)}
              />
              <div className="flex justify-between gap-3 text-xs text-secondary">
                <span>
                  Увидят все пользователи, включая будущих. Публикации хранятся на сервере без E2EE.
                </span>
                <span>{body.length}/8000</span>
              </div>
              <label>
                <CalendarClock size={18} /> Отложить
                <input type="datetime-local" value={when} onChange={(e) => schedule(e.target.value)} />
              </label>
              <label>
                <BellOff size={18} /> Без звука
                <input type="checkbox" checked={quiet} onChange={(e) => silence(e.target.checked)} />
              </label>
              <button className="news-action" disabled={!body.trim()} onClick={() => toggle(true)}>
                Предпросмотр
              </button>
            </>
          ) : (
            <>
              <div className="news-copy">
                <RichMessageText text={body.trim()} />
              </div>
              <p className="text-sm text-secondary">
                {when
                  ? 'По местному времени · ' + new Date(when).toLocaleString('ru-RU')
                  : 'Всем подписчикам сейчас'}
                {quiet ? ' · Без уведомления' : ''}
              </p>
              <div className="flex gap-4">
                <button className="news-link" onClick={() => toggle(false)}>
                  Изменить
                </button>
                <button className="news-action flex-1" onClick={() => void run('post')}>
                  <Send size={17} />
                  {when ? 'Запланировать' : 'Опубликовать'}
                </button>
              </div>
            </>
          )}
          {message && (
            <p role="status" className="text-sm text-accent">
              {message}
            </p>
          )}
          {jobs.length > 0 && <h3 className="font-semibold">Запланировано · {jobs.length}</h3>}
          {jobs.map((j) => (
            <div className="flex items-center gap-2" key={j.id}>
              <div className="min-w-0 flex-1">
                <small className="text-secondary">{new Date(j.publish_at).toLocaleString('ru-RU')}</small>
                <p className="truncate">{j.body}</p>
              </div>
              <button
                className="tool"
                aria-label="Отменить публикацию"
                onClick={() => {
                  if (confirm('Отменить запланированную публикацию?')) void run('cancel', j.id);
                }}
              >
                <Trash2 size={17} />
              </button>
            </div>
          ))}
        </fieldset>
      </section>
    </div>
  );
}
