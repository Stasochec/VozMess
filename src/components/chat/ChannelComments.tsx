import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';

interface Comment {
  id: string;
  user_id: string;
  content: string;
  created_at: string;
  author: { display_name: string } | null;
}

export function ChannelComments({
  chatId,
  messageId,
  onClose,
  isAdmin,
  encrypted,
  onSend,
  refreshChat,
}: {
  encrypted: Comment[];
  onSend: (text: string) => Promise<void>;
  refreshChat: () => void;
  chatId: string;
  messageId: string;
  onClose: () => void;
  isAdmin: boolean;
}) {
  const accountId = useAuthStore((state) => state.user?.id);
  const [comments, setComments] = useState<Comment[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, allow] = useState(true);
  const refresh = async () => {
    void supabase.rpc('comments_enabled', { p_chat: chatId }).then((r) => {
      if (!r.error) allow(r.data !== false);
    });
    const { data, error } = await supabase
      .from('channel_comments')
      .select('id,user_id,content,created_at,author:profiles!channel_comments_user_id_fkey(display_name)')
      .eq('message_id', messageId)
      .order('created_at', { ascending: false })
      .limit(100);
    if (error) setError('Не удалось загрузить комментарии.');
    else setComments((data as unknown as Comment[]).reverse());
  };
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 10000);
    return () => clearInterval(timer);
  }, [messageId]);
  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-black/50 p-3"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-label="Комментарии"
        className="bg-surface text-ink rounded-2xl w-full max-w-lg max-h-[85dvh] flex flex-col overflow-hidden"
      >
        <header className="p-4 flex justify-between border-b border-line">
          <h2 className="font-semibold">Комментарии</h2>
          <button type="button" onClick={onClose} aria-label="Закрыть комментарии">
            ×
          </button>
        </header>
        <div className="p-4 min-h-[140px] overflow-y-auto space-y-3">
          {!encrypted.length && comments.length === 0 && (
            <p className="text-secondary text-center text-sm">Пока нет комментариев</p>
          )}
          {[...comments, ...encrypted].map((comment) => (
            <article key={comment.id} className="border-b border-line pb-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-accent font-medium text-sm">
                  {comment.author?.display_name || 'Участник'}
                </span>
                {(isAdmin || comment.user_id === accountId) && (
                  <button
                    className="text-xs text-secondary"
                    onClick={async () => {
                      const { error } = await supabase
                        .from(encrypted.includes(comment) ? 'encrypted_activity' : 'channel_comments')
                        .delete()
                        .eq('id', comment.id);
                      if (error) setError('Не удалось удалить комментарий.');
                      else {
                        refreshChat();
                        void refresh();
                      }
                    }}
                  >
                    Удалить
                  </button>
                )}
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{comment.content}</p>
            </article>
          ))}
        </div>
        {error && (
          <p role="alert" className="px-4 text-sm text-rose-500">
            {error}
          </p>
        )}
        {!open ? (
          <p className="text-secondary p-4">Комментарии закрыты</p>
        ) : (
          <form
            className="flex gap-2 p-3 border-t border-line"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!draft.trim() || !accountId || busy) return;
              setBusy(true);
              setError('');
              try {
                await onSend(draft.trim());
                setDraft('');
              } catch {
                setError('Не удалось отправить зашифрованный комментарий.');
              }
              setBusy(false);
            }}
          >
            <input
              className="bg-field rounded-lg p-2 flex-1 min-w-0"
              placeholder="Комментарий…"
              aria-label="Комментарий"
              maxLength={4000}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <button className="text-accent font-medium" disabled={busy || !draft.trim()}>
              Отправить
            </button>
          </form>
        )}
      </section>
    </div>
  );
}
