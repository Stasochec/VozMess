import { useEffect, useLayoutEffect, useRef, useState, lazy, Suspense } from 'react';
import { ArrowLeft, BadgeCheck, Bell, BellOff, Eye, PenLine, Trash2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useChatStore } from '@/store/useChatStore';
import { useAuthStore } from '@/store/useAuthStore';
import { supabase } from '@/lib/supabase';
import { NEWS_ID } from '@/lib/news';
import { Logo } from '../ui/Logo';
import { RichMessageText } from './RichMessageText';
import './news.css';

const NewsEditor = lazy(() => import('./NewsEditor'));
const emoji = ['🔥', '👍', '❤️', '🎉', '👀'];

function Post({ body }: { body: string }) {
  const [more, expand] = useState(false);
  const split = body.indexOf('\n');
  const title = split > 0 ? body.slice(0, split) : '';
  const release = /^Vozduxan \d+\.\d+\.\d+$/.test(title);
  return (
    <>
      {release && <h2>{title}</h2>}
      {(!release || more) && (
        <div className="news-copy">
          <RichMessageText text={release ? body.slice(split + 1) : body} />
        </div>
      )}
      {release && (
        <button className="news-link" aria-expanded={more} onClick={() => expand(!more)}>
          {more ? 'Свернуть' : 'Что нового'}
        </button>
      )}
    </>
  );
}

export default function NewsChannel({ user, onBack }: { user: string; onBack: () => void }) {
  const { chat, rows, muted, pending, older, busy, target, issue } = useChatStore(
    useShallow((s) => ({
      chat: s.chats.find((c) => c.id === NEWS_ID),
      rows: s.messages,
      muted: !!s.chatPreferences[NEWS_ID]?.muted,
      pending: s.isLoadingMessages,
      older: s.hasOlder[NEWS_ID],
      busy: s.loadingOlder,
      target: s.messageTarget,
      issue: s.error,
    })),
  );
  const owner = useAuthStore((s) => s.profile?.role === 'owner') && chat?.created_by === user;
  const [editing, edit] = useState(false);
  const [error, warn] = useState('');
  const [counts, count] = useState<Record<string, number>>({});
  const stream = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ key: string; y: number }>();
  const last = useRef<string>();
  const bottom = useRef(true);
  const ids = rows.map((m) => m.id).join(',');
  const seen = useRef(new Set<string>());
  const latest = rows[rows.length - 1]?.id;
  const active = () =>
    useChatStore.getState().accountId === user && useChatStore.getState().activeChatId === NEWS_ID;
  useLayoutEffect(() => {
    const el = stream.current;
    if (!el || !latest) return;
    if (target?.chatId === NEWS_ID) {
      const node = document.getElementById('post-' + target.messageId);
      if (!node) return;
      node.scrollIntoView({ block: 'center' });
      useChatStore.getState().clearMessageTarget(target.messageId);
    } else if (anchor.current) {
      const node = document.getElementById('post-' + anchor.current.key);
      if (node) el.scrollTop += node.getBoundingClientRect().top - anchor.current.y;
      anchor.current = undefined;
    } else if (!last.current || (bottom.current && latest !== last.current)) el.scrollTop = el.scrollHeight;
    last.current = latest;
  }, [ids, target]);
  useEffect(() => {
    const el = stream.current;
    if (!el || !ids) return;
    const visible = new Set<string>();
    let timer: ReturnType<typeof setTimeout>;
    async function register(refreshCounts = false) {
      if (document.visibilityState !== 'visible' || !document.hasFocus() || !active() || !navigator.onLine)
        return;
      if (latest && visible.has(latest) && chat?.unread_count)
        void useChatStore.getState().markChatRead(NEWS_ID, latest);
      const fresh = [...visible].filter((id) => refreshCounts || !seen.current.has(id)).slice(0, 100);
      if (!fresh.length) return;
      fresh.forEach((id) => seen.current.add(id));
      const { data, error } = await supabase.rpc('news_seen', { p_ids: fresh });
      if (error || !Array.isArray(data)) {
        fresh.forEach((id) => seen.current.delete(id));
        return;
      }
      if (active())
        count((prev) => ({ ...prev, ...Object.fromEntries(data.map((v) => [v.post_id, v.views])) }));
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = (e.target as HTMLElement).dataset.post!;
          if (e.isIntersecting && e.intersectionRect.height > 0) visible.add(id);
          else visible.delete(id);
        }
        clearTimeout(timer);
        timer = setTimeout(register, 350);
      },
      { root: el },
    );
    el.querySelectorAll('[data-post]').forEach((n) => observer.observe(n));
    const update = () => void register();
    const timerId = setInterval(() => void register(true), 60000);
    window.addEventListener('focus', update);
    window.addEventListener('online', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timerId);
      observer.disconnect();
      clearTimeout(timer);
      window.removeEventListener('focus', update);
      window.removeEventListener('online', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [ids, chat?.unread_count]);
  async function reaction(id: string, symbol: string) {
    warn('');
    const { data, error } = await supabase.rpc('toggle_reaction', { p_message_id: id, p_emoji: symbol });
    if (error || !data?.success) warn('Не удалось поставить реакцию.');
    else if (active()) void useChatStore.getState().loadReactions(NEWS_ID);
  }
  async function remove(id: string) {
    if (!confirm('Удалить публикацию у всех подписчиков?')) return;
    const { error } = await supabase.rpc('news_editor', { p_action: 'delete', p_id: id });
    if (error) warn('Не удалось удалить публикацию.');
    else if (active()) {
      void useChatStore.getState().fetchMessages(NEWS_ID);
      void useChatStore.getState().fetchChats();
    }
  }
  async function mute() {
    const ok = await useChatStore.getState().setChatPreference(NEWS_ID, { muted: !muted });
    warn(ok ? '' : 'Не удалось сохранить настройку уведомлений.');
  }
  const muteLabel = muted ? 'Включить уведомления' : 'Отключить уведомления';
  return (
    <main className="news-channel">
      <header className="conversation-header">
        <button className="md:hidden tool" onClick={onBack} aria-label="Назад к чатам">
          <ArrowLeft size={21} />
        </button>
        <Logo variant="icon-only" size={39} />
        <div className="min-w-0 flex-1">
          <h1>
            <span className="truncate">Vozduxan | Новости</span>
            <BadgeCheck size={17} className="shrink-0 fill-orange-500 text-white" />
          </h1>
          <p className="truncate text-xs text-secondary">Официальный канал разработчика</p>
        </div>
        <button className="tool" aria-label={muteLabel} title={muteLabel} onClick={() => void mute()}>
          {muted ? <BellOff size={20} /> : <Bell size={20} />}
        </button>
      </header>
      <div
        className="news-scroll"
        ref={stream}
        onScroll={(e) => {
          const n = e.currentTarget;
          bottom.current = n.scrollHeight - n.clientHeight - n.scrollTop < 70;
        }}
      >
        <div className="news-feed">
          {older && (
            <button
              className="news-link self-center"
              disabled={busy}
              onClick={async () => {
                const n = stream.current?.querySelector('article');
                if (n) anchor.current = { key: rows[0].id, y: n.getBoundingClientRect().top };
                await useChatStore.getState().fetchMessages(NEWS_ID, true);
                if (useChatStore.getState().error) anchor.current = undefined;
              }}
            >
              {busy ? 'Загрузка…' : 'Предыдущие новости'}
            </button>
          )}
          {!rows.length && (
            <div className="news-empty">
              <Logo size={64} variant="icon-only" />
              <h2>{pending ? 'Загрузка новостей…' : 'Vozduxan | Новости'}</h2>
              {!pending && (
                <p>
                  {owner
                    ? 'Расскажи об обновлении или запланируй анонс.'
                    : 'Здесь появятся новости разработки и анонсы обновлений.'}
                </p>
              )}
            </div>
          )}
          {rows.map((m) => (
            <article key={m.id} data-post={m.id} id={'post-' + m.id}>
              <div className="news-byline">
                <strong>Vozduxan</strong>
                <BadgeCheck size={16} className="fill-orange-500 text-white" />
                <time dateTime={m.created_at}>
                  {new Date(m.created_at).toLocaleString('ru', {
                    day: 'numeric',
                    month: 'short',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </time>
                {owner && (
                  <button onClick={() => void remove(m.id)} aria-label="Удалить публикацию">
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
              <Post body={m.content || ''} />
              <footer>
                {emoji.map((icon) => {
                  const r = m.reactions?.find((v) => v.emoji === icon);
                  return (
                    <button
                      key={icon}
                      aria-pressed={!!r?.reacted_by_me}
                      onClick={() => void reaction(m.id, icon)}
                    >
                      {icon}
                      {r && <span>{r.count}</span>}
                    </button>
                  );
                })}
                <span
                  title="Уникальные просмотры"
                  className="flex items-center gap-1 ml-auto text-xs text-secondary"
                >
                  <Eye size={15} />
                  {counts[m.id] ?? '–'}
                </span>
              </footer>
            </article>
          ))}
        </div>
      </div>
      {(error || issue) && (
        <p className="text-sm text-center text-accent p-2" role="alert">
          {error || issue}
        </p>
      )}
      <div className="news-bottom">
        {owner ? (
          <button className="news-action" onClick={() => edit(true)}>
            <PenLine size={17} />
            Написать в канал
          </button>
        ) : (
          <button className="news-link" onClick={() => void mute()}>
            {muteLabel}
          </button>
        )}
      </div>
      {editing && owner && (
        <Suspense fallback={null}>
          <NewsEditor user={user} close={() => edit(false)} />
        </Suspense>
      )}
    </main>
  );
}
