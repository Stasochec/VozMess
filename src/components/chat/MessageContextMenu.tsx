import React, { useEffect, useRef, useState, lazy, Suspense } from 'react';
import { motion } from 'framer-motion';
import {
  CornerUpLeft,
  Pencil,
  Pin,
  Download,
  Copy,
  CornerUpRight,
  Trash2,
  CheckCircle2,
  Check,
  CheckCheck,
} from 'lucide-react';
import { Message } from '@/types';
import { formatMessageDay, formatMessageTime } from '@/lib/dateUtils';
import { resolveMediaUrl, downloadMedia } from '@/lib/storage';
import { validGif } from '@/lib/gifMedia';

const EmojiPicker = lazy(() => import('./EmojiPicker'));

interface MessageContextMenuProps {
  message: Message;
  position: { x: number; y: number };
  isOutgoing: boolean;
  isOwnerOrMod: boolean;
  onClose: () => void;
  onReply?: (message: Message) => void;
  selectedQuote?: string;
  onQuote?: (message: Message, quote: string) => void;
  onEdit?: (message: Message) => void;
  isPinned?: boolean;
  onPin?: (message: Message) => void;
  onDelete?: (messageId: string) => void;
  onCopy?: (text: string) => void;
  onReact?: (message: Message, emoji: string) => void;
  onSaveMedia?: (mediaUrl: string) => void;
  onSelect?: (message: Message) => void;
  onForward?: (message: Message) => void;
}

export const MessageContextMenu: React.FC<MessageContextMenuProps> = ({
  message,
  position,
  isOutgoing,
  isOwnerOrMod,
  onClose,
  onReply,
  selectedQuote,
  onQuote,
  onEdit,
  onPin,
  isPinned,
  onDelete,
  onCopy,
  onReact,
  onSaveMedia,
  onSelect,
  onForward,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);

  const [expanded, setExpanded] = useState(false);
  const [quoteMode, setQuoteMode] = useState(false);
  const [quoteFragment, setQuoteFragment] = useState('');
  const gif = message.gif && validGif(message.gif) ? message.gif : null;
  const mediaSource = message.media_url || gif?.url;
  const reactions = ['👍', '❤️', '🔥', '😂', '😮', '😢'];

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [onClose]);

  const handleCopyText = () => {
    if (message.content) {
      if (onCopy) onCopy(message.content);
      else navigator.clipboard.writeText(message.content);
    }
    onClose();
  };

  const handleDownload = async () => {
    if (mediaSource) {
      if (onSaveMedia) {
        onSaveMedia(mediaSource);
      } else {
        const url = await resolveMediaUrl(mediaSource, message.expires_at);
        if (url) {
          try { await downloadMedia(url, gif ? `${gif.title}.gif` : message.media_name || 'attachment'); }
          catch { window.alert('Не удалось скачать файл.'); }
        }
      }
    }
    onClose();
  };

  const canEdit = Boolean(onEdit) && isOutgoing && Boolean(message.content);
  const canDelete = Boolean(onDelete) && (isOutgoing || isOwnerOrMod);

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.15 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] bg-black/40 backdrop-blur-[2px] select-none"
    >
      <motion.div
        ref={menuRef}
        initial={{ opacity: 0, scale: 0.97, y: -8 }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          transition: { type: 'spring', damping: 25, stiffness: 420 },
        }}
        exit={{ opacity: 0, scale: 0.97, y: -8, transition: { duration: 0.12 } }}
        style={{
          position: 'fixed',
          left: `clamp(12px, ${position.x}px, 100vw - 276px)`,
          top: `clamp(12px, ${position.y}px, 100dvh - 465px)`,
          width: expanded ? 'min(350px, 100vw - 24px)' : 'min(264px, 100vw - 24px)',
          ...(expanded ? { left: `clamp(12px, ${position.x}px, 100vw - 362px)` } : {}),
          maxHeight: 'min(453px, 100dvh - 24px)',
        }}
        className="message-actions overflow-y-auto overscroll-contain z-[91] rounded-2xl shadow-lg bg-surface text-ink"
      >
        <div className="grid grid-cols-7 items-center p-1 border-b border-line">
          {reactions.map((emoji) => (
            <button
              key={emoji}
              type="button"
              onClick={() => {
                onReact?.(message, emoji);
                onClose();
              }}
              aria-pressed={message.reactions?.some(r => r.emoji === emoji && r.reacted_by_me) || false} className="text-xl h-11 hover:scale-110 active:scale-90 transition-transform"
              title={`Реакция ${emoji}`}
            >
              {emoji}
            </button>
          ))}
          <button type="button" aria-label="Больше реакций" aria-expanded={expanded} className="text-secondary h-11 text-xl"
            onClick={() => setExpanded(value => !value)}>{expanded ? '−' : '+'}</button>
        </div>
        {expanded && <Suspense fallback={<div className="p-4 text-sm text-secondary">Загрузка реакций…</div>}>
          <EmojiPicker onSelect={emoji => { onReact?.(message, emoji); onClose(); }} />
        </Suspense>}
        {!expanded && <div className="py-1.5">
          {/* Ответить */}
          {onReply && <button
            type="button"
            onClick={() => {
              onReply?.(message);
              onClose();
            }}
            className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
          >
            <CornerUpLeft className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
            <span>Ответить</span>
          </button>}
          {onQuote && message.content && <button type="button" className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover" onClick={() => { if (selectedQuote) { onQuote(message, selectedQuote); onClose(); } else setQuoteMode(value => !value); }}><CornerUpLeft size={16} className="text-accent" />{selectedQuote ? 'Ответить цитатой' : 'Выделить цитату'}</button>}
          {onQuote && quoteMode && <div className="px-3 py-2 space-y-2"><p className="text-xs text-secondary">Выделите нужный фрагмент текста</p><textarea autoFocus readOnly value={message.content || ''} rows={4} className="w-full resize-none rounded-lg bg-field border border-line p-2 text-sm select-text" onSelect={event => { const field = event.currentTarget; setQuoteFragment(field.value.slice(field.selectionStart, field.selectionEnd).trim().slice(0, 500)); }} /><button type="button" disabled={!quoteFragment} className="w-full rounded-lg p-2 text-sm bg-brand-500 text-black font-semibold disabled:opacity-50" onClick={() => { onQuote(message, quoteFragment); onClose(); }}>Ответить цитатой</button></div>}

          {/* Изменить (для своих сообщений) */}
          {canEdit && (
            <button
              type="button"
              onClick={() => {
                onEdit?.(message);
                onClose();
              }}
              className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
            >
              <Pencil className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
              <span>Изменить</span>
            </button>
          )}

          {/* Закрепить */}
          {onPin && <button
            type="button"
            onClick={() => {
              onPin?.(message);
              onClose();
            }}
            className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
          >
            <Pin className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
            <span>{isPinned ? 'Открепить' : 'Закрепить'}</span>
          </button>}

          {/* Сохранить как... / Копировать */}
          {mediaSource ? (
            <button
              type="button"
              onClick={handleDownload}
              className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
              <span>Сохранить как...</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleCopyText}
              className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
            >
              <Copy className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
              <span>Копировать</span>
            </button>
          )}

          {/* Переслать */}
          {onForward && !message.is_system && !message.delivery_status && <button
            type="button"
            onClick={() => {
              onForward(message);
              onClose();
            }}
            className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
          >
            <CornerUpRight className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
            <span>Переслать</span>
          </button>}

          {/* Удалить */}
          {canDelete && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Удалить это сообщение?')) {
                  onDelete?.(message.id);
                  onClose();
                }
              }}
              className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <Trash2 className="w-4 h-4 text-rose-500 stroke-[2.2]" />
              <span>Удалить</span>
            </button>
          )}

          {/* Выделить (Telegram Select Mode) */}
          <button
            type="button"
            onClick={() => {
              onSelect?.(message);
              onClose();
            }}
            className="w-full px-4 py-2.5 flex items-center gap-3 text-sm font-medium hover:bg-hover transition-colors cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4 text-zinc-500 dark:text-zinc-400 stroke-[2.2]" />
            <span>Выделить</span>
          </button>

          {/* 3. BOTTOM DELIVERY TIMESTAMP */}
          <div className="pt-2 mt-1 border-t border-zinc-200/60 dark:border-zinc-800 px-4 pb-0.5 flex items-center gap-1.5 text-xs text-secondary">
            {message.is_read ? (
              <CheckCheck className="w-3.5 h-3.5 text-[#FF7A00]" />
            ) : (
              <Check className="w-3.5 h-3.5 text-zinc-400" />
            )}
            <span>
              {formatMessageDay(message.created_at)} в {formatMessageTime(message.created_at)}
            </span>
          </div>
        </div>}
      </motion.div>
    </motion.div>
  );
};
