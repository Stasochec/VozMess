import { useSettingsStore } from '@/store/useSettingsStore';
import { openContent } from '@/lib/secureRuntime';
import { identity, roster } from '@/lib/deviceIdentity';
import { decode, materialize, type Decoded } from '@/lib/encryptedMessages';
import type { Message } from '@/types';
import { messagePreview } from '@/lib/messagePreview';
import React, { useEffect, useRef, useState } from 'react';
import { FileText, Image, Link2, Search, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { formatChatDate } from '@/lib/dateUtils';
import { formatFileSize, resolveMediaUrl } from '@/lib/storage';
import { useAuthStore } from '@/store/useAuthStore';
import { useChatStore } from '@/store/useChatStore';

type SearchKind = 'all' | 'images' | 'files' | 'links';

interface SearchResult {
  id: string;
  chat_id: string;
  sender_name: string | null;
  content: string | null;
  media_url: string | null;
  media_name: string | null;
  media_size: number | null;
  media_type: string | null;
  created_at: string;
  expires_at: string;
}

const PAGE_SIZE = 30;
const filters: { id: SearchKind; label: string }[] = [
  { id: 'all', label: 'Все' },
  { id: 'images', label: 'Фото' },
  { id: 'files', label: 'Файлы' },
  { id: 'links', label: 'Ссылки' },
];

function Thumbnail({ item }: { item: SearchResult }) {
  const saver = useSettingsStore((s) => s.saveData);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (saver) return;
    let cancelled = false;
    const refresh = () => {
      void resolveMediaUrl(item.media_url, item.expires_at)
        .then((value) => {
          if (!cancelled) setUrl(value);
        })
        .catch(() => {
          if (!cancelled) setUrl(null);
        });
    };
    refresh();
    const timer = setInterval(refresh, 5 * 60_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [item.media_url, item.expires_at, saver]);
  return url ? (
    <img
      src={url}
      alt={item.media_name || 'Фото'}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="w-full aspect-square object-cover rounded-lg"
      onError={() => setUrl(null)}
    />
  ) : (
    <span className="grid place-items-center aspect-square bg-zinc-500/10 rounded-lg">
      <Image className="w-6 h-6 text-zinc-400" />
    </span>
  );
}

export function MessageSearchModal({
  chatId,
  onClose,
  initialQuery = '',
  attachments = Boolean(chatId),
}: {
  initialQuery?: string;
  attachments?: boolean;
  chatId?: string;
  onClose: () => void;
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const chats = useChatStore((state) => state.chats);
  const [kind, setKind] = useState<SearchKind>(attachments ? 'images' : 'all');
  const [input, setInput] = useState(initialQuery);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [now, setNow] = useState(Date.now);
  const request = useRef(0);
  const [day, calendar] = useState('');
  const [author, by] = useState('');
  type Indexed = Message & { haystack: string };
  const index = useRef(new Map<number, { items: Indexed[]; more: boolean }>());
  const cached = useRef(new Map<string, Decoded>());
  useEffect(
    () => () => {
      cached.current.forEach((item) => item.release?.());
      cached.current.clear();
      index.current.clear();
    },
    [userId, chatId],
  );
  const offset = useRef(0);
  const query = input.trim();
  const canSearch = query.length >= 2 || Boolean(day || author.trim() || kind !== 'all');

  const fetchPage = async (cursor?: SearchResult) => {
    const id = ++request.current;
    if (!userId || !canSearch) return;
    setBusy(true);
    setError('');
    try {
      if (!cursor) offset.current = 0;
      const own = await identity(userId);
      const trust = new Map<string, Record<string, string>>();
      const page: SearchResult[] = [];
      let more = true;
      while (more && page.length < PAGE_SIZE && id === request.current) {
        const start = offset.current;
        let batch = index.current.get(start);
        if (!batch) {
          let builder = supabase
            .from('messages')
            .select(
              '*,sender:profiles!messages_sender_id_fkey(display_name),secure_message_payloads(ciphertext,sender_key,recipients)',
            )
            .gt('expires_at', new Date().toISOString());
          if (chatId) builder = builder.eq('chat_id', chatId);
          const { data, error } = await builder
            .order('created_at', { ascending: false })
            .order('id', { ascending: false })
            .range(offset.current, offset.current + PAGE_SIZE - 1);
          if (id !== request.current) return;
          if (error) throw error;
          const full = data.length === PAGE_SIZE;
          for (const row of data) {
            // The index needs decoded fields only. Do not retain encrypted payloads per result.
            if (id !== request.current) return;
            const payload = Array.isArray(row.secure_message_payloads)
              ? row.secure_message_payloads[0]
              : row.secure_message_payloads;
            Reflect.deleteProperty(row, 'secure_message_payloads');
            if (!row.is_secure || !payload || cached.current.has(row.id)) continue;
            if (!trust.has(row.chat_id))
              trust.set(row.chat_id, (await roster(row.chat_id, userId, own)).trusted);
            try {
              const item = await decode({ ...row, ...payload }, own, trust.get(row.chat_id)!, userId);
              if (id !== request.current) {
                item.release?.();
                return;
              }
              cached.current.set(row.id, item);
            } catch {
              continue;
            }
          }
          const edits = [];
          const targets = data.filter((m) => m.is_secure).map((m) => m.id);
          if (targets.length) {
            const chatsById = new Map(data.map((m) => [m.id, m.chat_id]));
            for (let skip = 0; id === request.current; skip += 100) {
              const res = await supabase
                .from('encrypted_activity')
                .select('*')
                .in('target', targets)
                .order('created_at')
                .order('id')
                .range(skip, skip + 99);
              if (res.error) throw res.error;
              if (id !== request.current) return;
              for (const row of res.data) {
                const chat = chatsById.get(row.target);
                if (!chat || id !== request.current) continue;
                if (!trust.has(chat)) trust.set(chat, (await roster(chat, userId, own, true)).trusted);
                const body = await openContent(
                  { ...row, chat_id: chat, media_url: null },
                  own,
                  trust.get(chat)![row.sender_id],
                  userId,
                  false,
                ).catch(() => null);
                if (body?.edit === row.target) edits.push({ ...row, body, name: '' });
              }
              if (res.data.length < 100) break;
            }
          }
          if (id !== request.current) return;
          batch = {
            more: full,
            items: materialize(data.reverse() as Message[], cached.current, userId, edits)
              .reverse()
              .map((m) => ({
                ...m,
                haystack: [m.content, m.media_name, m.gif?.title, m.topic, m.reply_quote]
                  .join(' ')
                  .toLocaleLowerCase(),
              })),
          };
          index.current.set(start, batch);
        }
        more = batch.more;
        offset.current += PAGE_SIZE;
        for (const m of batch.items) {
          const d = new Date(m.created_at);
          if (day && new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10) !== day)
            continue;
          if (
            author.trim() &&
            !m.sender?.display_name?.toLocaleLowerCase().includes(author.trim().toLocaleLowerCase())
          )
            continue;
          if (m.is_secure && !m.decrypted) continue;
          if (
            (kind === 'images' && m.media_type !== 'image') ||
            (kind === 'files' && m.media_type !== 'file') ||
            (kind === 'links' && !/https?:\/\//i.test(m.content || ''))
          )
            continue;
          if (!m.haystack.includes(query.toLocaleLowerCase())) continue;
          page.push({
            ...m,
            sender_name: m.sender?.display_name ?? null,
            media_url: m.media_url || m.gif?.url || null,
            media_name: m.media_name || null,
            media_type: m.media_type || null,
            media_size: m.media_size ?? null,
          });
        }
      }
      if (id !== request.current || useAuthStore.getState().user?.id !== userId) return;
      setResults((prev) => (cursor ? [...prev, ...page] : page));
      setHasMore(more);
    } catch {
      if (id === request.current && useAuthStore.getState().user?.id === userId)
        setError('Не удалось загрузить результаты поиска.');
    } finally {
      if (id === request.current) setBusy(false);
    }
  };

  useEffect(() => {
    request.current++;
    setResults([]);
    setError('');
    setHasMore(false);
    setBusy(canSearch && Boolean(userId));
    const timer = setTimeout(() => {
      if (canSearch) void fetchPage();
    }, 250);
    return () => {
      request.current++;
      clearTimeout(timer);
    };
  }, [query, kind, chatId, userId, author, day]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      clearInterval(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose]);

  const chatName = (id: string) => {
    const chat = chats.find((c) => c.id === id);
    return chat?.other_user?.display_name || chat?.title || 'Диалог';
  };
  const openResult = async (item: SearchResult) => {
    if (Date.parse(item.expires_at) <= Date.now()) return;
    if (!useChatStore.getState().chats.some((c) => c.id === item.chat_id))
      await useChatStore.getState().fetchChats();
    if (useAuthStore.getState().user?.id !== userId) return;
    if (!useChatStore.getState().chats.some((c) => c.id === item.chat_id)) {
      setError('Диалог недоступен.');
      return;
    }
    useChatStore.getState().openMessage(item.chat_id, item.id);
    onClose();
  };
  const visible = results.filter((item) => Date.parse(item.expires_at) > now);

  return (
    <div
      className="mobile-page search-page fixed inset-0 z-[95] bg-black/60 flex items-center justify-center p-3"
      onClick={onClose}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label={attachments ? 'Вложения чата' : 'Поиск сообщений'}
        className="w-full max-w-lg max-h-[85dvh] flex flex-col rounded-2xl shadow-xl overflow-hidden bg-surface text-ink"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="px-4 py-3 flex items-center justify-between border-b border-zinc-500/15">
          <div className="min-w-0">
            <h2 className="font-bold">{attachments ? 'Вложения чата' : 'Поиск сообщений'}</h2>
            {chatId && <p className="text-xs text-zinc-500 truncate">{chatName(chatId)}</p>}
          </div>
          <button type="button" aria-label="Закрыть поиск" onClick={onClose} className="p-2">
            <X className="w-5 h-5" />
          </button>
        </header>
        <div className="px-4 py-3 space-y-3">
          <label className="flex items-center gap-2 rounded-xl px-3 bg-zinc-500/10">
            <Search className="w-4 h-4 text-zinc-500" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              maxLength={200}
              autoFocus={!attachments}
              placeholder="Текст сообщения или имя файла"
              className="w-full min-w-0 py-3 outline-none bg-transparent text-sm"
            />
            {input && (
              <button onClick={() => setInput('')} aria-label="Очистить" className="p-1 text-zinc-500">
                <X className="w-4 h-4" />
              </button>
            )}
          </label>
          <div className="grid grid-cols-2 gap-2 text-sm">
            <input
              className="min-w-0 bg-field rounded-xl p-2"
              aria-label="Автор"
              placeholder="Автор"
              value={author}
              onChange={(e) => by(e.target.value)}
              maxLength={64}
            />
            <input
              className="min-w-0 bg-field rounded-xl p-2"
              aria-label="Дата сообщения"
              type="date"
              value={day}
              onChange={(e) => calendar(e.target.value)}
            />
          </div>
          <div className="flex gap-1.5 overflow-x-auto">
            {filters.map((filter) => (
              <button
                key={filter.id}
                onClick={() => setKind(filter.id)}
                className={`flex-1 px-1.5 py-2.5 rounded-lg text-[13px] font-medium whitespace-nowrap ${kind === filter.id ? 'text-accent bg-selected' : 'text-secondary hover:bg-hover'}`}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 overflow-y-auto px-3 pb-3">
          {visible.length > 0 && (
            <div className={kind === 'images' ? 'grid grid-cols-3 gap-2' : 'space-y-1'}>
              {visible.map((item) =>
                kind === 'images' ? (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void openResult(item)}
                    className="min-w-0 text-left p-1 rounded-xl hover:bg-orange-500/10"
                  >
                    <Thumbnail item={item} />
                    <p className="text-[10px] text-zinc-500 truncate px-1 mt-1">
                      {chatId ? formatChatDate(item.created_at) : chatName(item.chat_id)}
                    </p>
                  </button>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void openResult(item)}
                    className="text-left flex items-center gap-3 w-full p-3 rounded-xl hover:bg-orange-500/10"
                  >
                    <span className="w-9 h-9 shrink-0 grid place-items-center rounded-lg bg-orange-500/10 text-orange-500">
                      {item.media_url ? (
                        <FileText className="w-5 h-5" />
                      ) : kind === 'links' ? (
                        <Link2 className="w-5 h-5" />
                      ) : (
                        <Search className="w-5 h-5" />
                      )}
                    </span>
                    <span className="flex-1 min-w-0">
                      <span className="flex justify-between gap-2 text-xs font-semibold">
                        <span className="truncate">
                          {chatId ? item.sender_name || 'Пользователь' : chatName(item.chat_id)}
                        </span>
                        <span className="shrink-0 text-zinc-500 font-normal">
                          {formatChatDate(item.created_at)}
                        </span>
                      </span>
                      <span className="block truncate text-sm">
                        {item.media_name || messagePreview(item.content) || 'Вложение'}
                      </span>
                      {item.media_name && (
                        <span className="block text-[11px] text-zinc-500 truncate">
                          {item.media_size != null ? formatFileSize(item.media_size) + ' · ' : ''}
                          {messagePreview(item.content)}
                        </span>
                      )}
                    </span>
                  </button>
                ),
              )}
            </div>
          )}
          {error && (
            <p role="alert" className="text-xs text-rose-500 text-center p-5">
              {error}
            </p>
          )}
          {busy && <p className="text-xs text-orange-500 text-center p-4">Поиск…</p>}
          {!busy && !error && !visible.length && (
            <p className="text-xs text-zinc-500 text-center p-6">
              {canSearch ? 'Ничего не найдено' : 'Введите не менее двух символов'}
            </p>
          )}
          {hasMore && (
            <button
              disabled={busy}
              onClick={() => void fetchPage(results[results.length - 1])}
              className="w-full mt-2 p-3 text-xs font-semibold text-orange-500 hover:bg-orange-500/10 rounded-xl disabled:opacity-40"
            >
              Загрузить ещё
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
