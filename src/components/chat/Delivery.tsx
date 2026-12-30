import { useEffect, useState } from 'react';
import { discard, flush, pending, watchQueue, type Pending } from '@/lib/dispatch';
import { useChatStore } from '@/store/useChatStore';
import { X } from 'lucide-react';

async function retry(user: string, id?: string) {
  if (await flush(user, id)) {
    const s = useChatStore.getState();
    if (s.accountId === user) {
      void s.fetchChats();
      if (s.activeChatId) void s.fetchMessages(s.activeChatId);
    }
  }
}
export function useDelivery(user?: string) {
  useEffect(() => {
    if (!user) return;
    let busy = false;
    const drain = async () => {
      if (busy) return;
      busy = true;
      try {
        await retry(user);
      } catch {
      } finally {
        busy = false;
      }
    };
    void drain();
    const timer = setInterval(drain, 30000);
    window.addEventListener('online', drain);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', drain);
    };
  }, [user]);
}
export function PendingBar({ chat, user }: { chat: string; user: string }) {
  const [rows, set] = useState<Pending[]>([]);
  useEffect(() => {
    let live = true;
    let timeout: ReturnType<typeof setTimeout>;
    const update = () => {
      clearTimeout(timeout);
      timeout = setTimeout(
        () =>
          void pending(user)
            .then((items) => {
              if (live) set(items.filter((i) => i.args.p_chat_id === chat));
            })
            .catch(() => {}),
        navigator.onLine ? 450 : 0,
      );
    };
    update();
    const off = watchQueue(update);
    return () => {
      live = false;
      off();
      clearTimeout(timeout);
    };
  }, [chat, user]);
  if (!rows.length) return null;
  const first = rows[0],
    id = first.args.p_message_id;
  const expired = Date.now() - first.at > 86400000;
  return (
    <div role="status" className="vx-strip">
      <span>
        {expired
          ? 'Истёк срок отправки'
          : first.blocked
            ? 'Сервер отклонил отправку'
            : 'В очереди · ' + rows.length}{' '}
        · {new Date(first.at).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })}
      </span>
      {!expired && <button onClick={() => void retry(user, id)}>Повторить</button>}
      <button
        aria-label="Убрать первое из очереди"
        onClick={() => {
          if (confirm('Отменить повторы отправки этого сообщения?')) void discard(id);
        }}
      >
        <X size={17} />
      </button>
    </div>
  );
}
export function PaneDivider() {
  const [width, set] = useState(() => Number(localStorage.getItem('voz-sidebar')) || 0);
  const resize = (n: number) => {
    const w = n ? Math.min(Math.max(n, 276), Math.min(540, window.innerWidth - 380)) : 0;
    set(w);
    localStorage.setItem('voz-sidebar', String(w));
  };
  useEffect(() => {
    if (width) document.documentElement.style.setProperty('--voz-width', width + 'px');
    else document.documentElement.style.removeProperty('--voz-width');
  }, [width]);
  return (
    <div
      className="pane-grip"
      role="separator"
      tabIndex={0}
      aria-label="Ширина списка чатов"
      aria-orientation="vertical"
      aria-valuemin={276}
      aria-valuemax={540}
      aria-valuenow={width || 344}
      onDoubleClick={() => resize(0)}
      onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Home') resize(0);
        if (['ArrowRight', 'ArrowLeft'].includes(e.key)) {
          e.preventDefault();
          resize(e.currentTarget.getBoundingClientRect().left + (e.key === 'ArrowRight' ? 22 : -12));
        }
      }}
    />
  );
}
