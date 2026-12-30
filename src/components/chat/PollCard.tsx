import { useAuthStore } from '@/store/useAuthStore';
import { sendEncrypted } from '@/lib/encryptedMessages';
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/lib/supabase';

interface PollResults {
  options: string[];
  counts: number[];
  mine: number | null;
}

export function PollCard({
  messageId,
  encrypted,
  chatId,
}: {
  messageId: string;
  encrypted?: PollResults;
  chatId: string;
}) {
  const [oldPoll, setPoll] = useState<PollResults | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const poll = encrypted || oldPoll;
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { rootMargin: '300px' },
    );
    observer.observe(root.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (!visible || encrypted) return;
    let current = true;
    const refresh = async () => {
      const { data, error } = await supabase.rpc('get_chat_poll', { p_message_id: messageId });
      if (current && !error && data) setPoll(data);
    };
    void refresh();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15000);
    return () => {
      current = false;
      clearInterval(interval);
    };
  }, [messageId, visible]);
  if (!poll)
    return (
      <div ref={root} className="text-xs opacity-70 min-h-8">
        Загрузка опроса…
      </div>
    );
  const total = poll.counts.reduce((sum, count) => sum + Number(count), 0);
  const vote = async (choice: number) => {
    setBusy(true);
    setError('');
    if (encrypted) {
      try {
        await sendEncrypted(chatId, useAuthStore.getState().user!.id, {
          text: '',
          vote: { target: messageId, choice },
        });
      } catch {
        setError('Не удалось проголосовать.');
      } finally {
        setBusy(false);
      }
      return;
    }
    const { data, error } = await supabase.rpc('vote_chat_poll', {
      p_message_id: messageId,
      p_choice: choice,
    });
    if (error) setError('Не удалось проголосовать.');
    else if (data) setPoll(data);
    setBusy(false);
  };
  return (
    <div ref={root} className="min-w-[200px] space-y-1.5 my-2" onClick={(e) => e.stopPropagation()}>
      <p className="text-xs opacity-75">
        {encrypted ? 'Открытый опрос' : 'Анонимный опрос'} · {total} голосов
      </p>
      {poll.options.map((option, index) => {
        const percent = total ? Math.round((Number(poll.counts[index]) / total) * 100) : 0;
        return (
          <button
            key={index}
            type="button"
            disabled={busy}
            aria-pressed={poll.mine === index + 1}
            onClick={() => void vote(index + 1)}
            className="poll-option relative w-full flex items-center justify-between gap-2 text-left text-sm p-2 rounded-lg border border-current/15 overflow-hidden"
          >
            <span
              className="absolute inset-y-0 left-0 bg-orange-500/20 transition-all"
              style={{ width: percent + '%' }}
            />
            <span className="relative break-words">
              {poll.mine === index + 1 ? '✓ ' : ''}
              {option}
            </span>
            <span className="relative text-xs">{percent}%</span>
          </button>
        );
      })}
      {error && (
        <p role="alert" className="text-xs">
          {error}
        </p>
      )}
    </div>
  );
}

export function CreatePoll({
  topic,
  chatId,
  onClose,
  onCreated,
}: {
  topic?: string;
  chatId: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['', '']);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div
      className="fixed inset-0 z-[95] bg-black/50 flex items-center justify-center p-3"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <form
        className="bg-surface text-ink rounded-2xl p-5 w-full max-w-md space-y-3 overflow-y-auto max-h-[90dvh]"
        role="dialog"
        aria-label="Создать опрос"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try {
            const choices = options.map((o) => o.trim());
            if (!question.trim() || choices.includes('') || new Set(choices).size !== choices.length)
              throw Error('Заполните вопрос и укажите разные варианты.');
            await sendEncrypted(chatId, useAuthStore.getState().user!.id, {
              topic,
              text: question.trim(),
              options: choices,
            });
            onCreated();
            onClose();
          } catch (e) {
            setError(e instanceof Error ? e.message : 'Не удалось создать опрос.');
            setBusy(false);
          }
        }}
      >
        <h2 className="font-semibold text-lg">Новый опрос</h2>
        <p className="text-xs text-secondary">
          Голоса зашифрованы, но участники могут определить автора голоса.
        </p>
        <input
          className="w-full bg-field rounded-lg p-3"
          placeholder="Вопрос"
          aria-label="Вопрос"
          value={question}
          maxLength={300}
          required
          onChange={(e) => setQuestion(e.target.value)}
        />
        {options.map((option, index) => (
          <div key={index} className="flex gap-2">
            <input
              className="flex-1 min-w-0 bg-field rounded-lg p-3"
              value={option}
              maxLength={100}
              required
              placeholder={'Вариант ' + (index + 1)}
              aria-label={'Вариант ' + (index + 1)}
              onChange={(e) =>
                setOptions((old) => old.map((value, i) => (i === index ? e.target.value : value)))
              }
            />
            {options.length > 2 && (
              <button
                type="button"
                aria-label="Удалить вариант"
                onClick={() => setOptions((old) => old.filter((_, i) => i !== index))}
              >
                ×
              </button>
            )}
          </div>
        ))}
        {options.length < 10 && (
          <button
            className="text-accent text-sm"
            type="button"
            onClick={() => setOptions((old) => [...old, ''])}
          >
            + Добавить вариант
          </button>
        )}
        {error && (
          <p role="alert" className="text-sm text-rose-500">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-3">
          <button type="button" disabled={busy} onClick={onClose}>
            Отмена
          </button>
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-orange-500 text-black px-4 py-2 font-semibold"
          >
            Создать
          </button>
        </div>
      </form>
    </div>
  );
}
