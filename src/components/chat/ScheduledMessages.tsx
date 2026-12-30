import { useEffect, useRef, useState } from 'react';
import { BellOff, CalendarClock, Trash2, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { messagePreview } from '@/lib/messagePreview';

import { identity } from '@/lib/deviceIdentity';
import { record } from '@/lib/deviceVault';
import { decryptSecureContent, encryptSecureContent, type SecureRow } from '@/lib/secureCrypto';
import { sendEncrypted } from '@/lib/encryptedMessages';
import { useAuthStore } from '@/store/useAuthStore';
interface ScheduledText {
  id: string;
  content: string;
  deliver_at: string;
  failed: boolean;
  is_silent: boolean;
}

function defaultDate() {
  const date = new Date(Date.now() + 10 * 60000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export default function ScheduledMessages({
  chatId,
  content,
  restore,
  topic,
  canSchedule,
  canSendSilent,
  onClose,
  onScheduled,
  onSilent,
}: {
  chatId: string;
  content: string;
  restore?: (text: string) => void;
  topic?: string;
  canSchedule: boolean;
  canSendSilent: boolean;
  onClose: () => void;
  onScheduled: () => void;
  onSilent: () => void;
}) {
  const uid = useAuthStore((s) => s.user?.id);
  const shelf = 'posts:' + uid + ':' + chatId;
  const [loaded, ready] = useState(false);
  const [posts, show] = useState<{ row: SecureRow; text: string }[]>([]);
  useEffect(() => {
    if (!restore || !uid) return;
    let live = true;
    void (async () => {
      const saved = await record<SecureRow[]>(shelf);
      if (!saved?.length) {
        if (live) ready(true);
        return;
      }
      const key = await identity(uid);
      const drafts = await Promise.all(
        saved.map(async (row) => ({
          row,
          text: (await decryptSecureContent(row, key, key.getFingerprint())).text,
        })),
      );
      if (live) {
        show(drafts);
        ready(true);
      }
    })().catch(() => {
      if (live) setError('Не удалось открыть черновики на устройстве.');
    });
    return () => {
      live = false;
    };
  }, [shelf]);
  async function updateDrafts(remove?: string) {
    if (!uid || busy || !loaded) return;
    setBusy(true);
    try {
      const next = posts.filter((p) => p.row.id !== remove);
      if (!remove) {
        const key = await identity(uid),
          id = crypto.randomUUID(),
          recipients = [uid];
        const ciphertext = await encryptSecureContent(
          { version: 1, id, chatId, senderId: uid, recipients, text: content },
          [key.toPublic()],
          key,
        );
        next.unshift({
          text: content,
          row: {
            id,
            chat_id: chatId,
            sender_id: uid,
            created_at: new Date().toISOString(),
            expires_at: '',
            recipients,
            ciphertext,
            sender_key: key.toPublic().armor(),
            media_url: null,
          },
        });
      }
      await record(
        shelf,
        next.map((p) => p.row),
      );
      show(next);
      if (!remove) onScheduled();
    } catch {
      setError('Не удалось обновить черновики.');
    } finally {
      setBusy(false);
    }
  }
  const [rows, setRows] = useState<ScheduledText[]>([]);
  const [date, setDate] = useState(defaultDate);
  const [silent, setSilent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const requestId = useRef(crypto.randomUUID());
  const active = useRef(true);
  async function load() {
    const result = await supabase
      .from('scheduled_text_messages')
      .select('id,content,deliver_at,failed,is_silent,ciphertext,recipients,sender_id,chat_id,created_at')
      .eq('chat_id', chatId)
      .order('deliver_at')
      .limit(100);
    if (!active.current) return;
    if (result.error) setError(result.error.message);
    else {
      const user = useAuthStore.getState().user?.id;
      const rows = result.data || [];
      if (user && rows.length) {
        const own = await identity(user).catch(() => null);
        if (own)
          for (const row of rows) {
            if (!active.current) return;
            if (row.ciphertext) {
              const signed = await decryptSecureContent(
                { ...row, sender_key: own.toPublic().armor(), expires_at: row.deliver_at, media_url: null },
                own,
                own.getFingerprint(),
              ).catch(() => null);
              if (signed) row.content = signed.text;
            }
          }
      }
      if (active.current) setRows(rows);
    }
    setLoading(false);
  }
  useEffect(() => {
    active.current = true;
    void load();
    const timer = setInterval(() => void load(), 15000);
    return () => {
      active.current = false;
      clearInterval(timer);
    };
  }, [chatId]);
  async function schedule() {
    const deliverAt = new Date(date);
    if (
      !Number.isFinite(deliverAt.getTime()) ||
      deliverAt.getTime() < Date.now() + 15000 ||
      deliverAt.getTime() > Date.now() + 30 * 86400000
    ) {
      setError('Выберите время в ближайшие 30 дней.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await sendEncrypted(chatId, useAuthStore.getState().user!.id, {
        id: requestId.current,
        text: content.trim(),
        topic,
        silent,
        deliver: deliverAt.toISOString(),
      });
      if (active.current) {
        requestId.current = crypto.randomUUID();
        onScheduled();
        await load();
      }
    } catch (failure) {
      if (active.current)
        setError(
          typeof failure === 'object' && failure && 'message' in failure
            ? String(failure.message)
            : 'Не удалось сохранить сообщение.',
        );
    } finally {
      if (active.current) setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-[90] bg-black/50 grid place-items-center p-3" onClick={onClose}>
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Отложенные сообщения"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-md max-h-[88dvh] overflow-y-auto rounded-2xl bg-surface border border-line p-4 space-y-4 pop-in"
      >
        <header className="flex items-center gap-2">
          <CalendarClock className="text-accent" />
          <h2 className="font-semibold flex-1">Отложенные сообщения</h2>
          <button type="button" className="tool" aria-label="Закрыть" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        {restore && (
          <section className="vx-panel">
            <strong>Мои черновики на этом устройстве</strong>
            {posts.map((p) => (
              <div key={p.row.id} className="flex gap-3">
                <button
                  className="truncate !shrink text-left flex-1"
                  onClick={() => {
                    if (!content.trim() || confirm('Заменить текст в поле ввода?')) {
                      restore(p.text);
                      onClose();
                    }
                  }}
                >
                  {p.text}
                </button>
                <button
                  disabled={busy}
                  aria-label="Удалить черновик"
                  onClick={() => void updateDrafts(p.row.id)}
                >
                  <Trash2 size={17} />
                </button>
              </div>
            ))}
            <button
              disabled={!loaded || busy || !canSchedule || posts.length >= 30}
              onClick={() => void updateDrafts()}
            >
              Сохранить текст в черновики
            </button>
          </section>
        )}
        {canSendSilent && (
          <button
            type="button"
            className="w-full flex items-center gap-2 rounded-xl bg-field p-3 text-sm"
            onClick={onSilent}
          >
            <BellOff size={20} className="text-accent" />
            Отправить без уведомления
          </button>
        )}
        {canSchedule && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void schedule();
            }}
            className="space-y-2 p-3 rounded-xl border border-line bg-field"
          >
            <p className="text-sm line-clamp-2 break-words">{messagePreview(content)}</p>
            <label className="text-sm block">
              Дата и время
              <input
                type="datetime-local"
                value={date}
                onChange={(event) => setDate(event.target.value)}
                required
                className="block w-full p-2 mt-1 rounded-lg bg-surface border border-line"
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={silent} onChange={(event) => setSilent(event.target.checked)} />
              Без уведомления
            </label>
            <button
              type="submit"
              className="w-full py-2 rounded-xl bg-brand-500 text-black font-semibold disabled:opacity-50"
              disabled={busy}
            >
              Запланировать
            </button>
          </form>
        )}
        {error && (
          <p role="alert" className="text-sm text-rose-500">
            {error}
          </p>
        )}
        {loading && <p className="text-sm text-secondary">Загрузка…</p>}
        {!loading && !rows.length && <p className="text-sm text-secondary">Нет отложенных сообщений.</p>}
        {rows.map((row) => (
          <div key={row.id} className="flex items-center gap-2 p-3 rounded-xl bg-field">
            <div className="flex-1 min-w-0">
              <p className="text-sm break-words line-clamp-3">{messagePreview(row.content)}</p>
              <p className="text-xs text-secondary mt-1">
                {row.failed ? 'Отправка не удалась · ' : ''}
                {new Date(row.deliver_at).toLocaleString('ru-RU')}
                {row.is_silent ? ' · без уведомления' : ''}
              </p>
            </div>
            <button
              type="button"
              aria-label="Отменить отправку"
              className="tool"
              onClick={async () => {
                const result = await supabase.from('scheduled_text_messages').delete().eq('id', row.id);
                if (result.error) setError(result.error.message);
                else void load();
              }}
            >
              <Trash2 size={18} />
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
