import React, { useEffect, useState } from 'react';
import { Check, CheckCheck, Clock, Trash2, ZoomIn, FileText, Reply } from 'lucide-react';
import { Message, Profile } from '@/types';
import { formatMessageTime, getRemainingTTL } from '@/lib/dateUtils';
import { resolveMediaUrl, formatFileSize } from '@/lib/storage';
import { UserBadges } from '@/components/ui/Badges';
import { useSettingsStore } from '@/store/useSettingsStore';

interface MessageBubbleProps {
  message: Message;
  currentUserId?: string;
  showSender?: boolean;
  groupedWithNext?: boolean;
  isOwnerOrMod?: boolean;
  isSelectMode?: boolean;
  isSelected?: boolean;
  isRead?: boolean;
  onToggleSelect?: (id: string) => void;
  onDelete?: (id: string) => void;
  onRetry?: (id: string) => void;
  onOpenUserProfile?: (user: Profile) => void;
  onOpenMedia?: (
    mediaUrl: string,
    mediaType?: string | null,
    caption?: string | null,
    senderName?: string,
    createdAt?: string,
    fileName?: string | null
  ) => void;
  onOpenContextMenu?: (e: React.MouseEvent, message: Message) => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
  onJumpToMessage?: (id: string) => void;
  allMessages?: Message[];
}

export const MessageBubble: React.FC<MessageBubbleProps> = ({
  message,
  currentUserId,
  showSender = true,
  groupedWithNext = false,
  isOwnerOrMod = false,
  isSelectMode = false,
  isSelected = false,
  isRead = false,
  onToggleSelect,
  onToggleReaction,
  onJumpToMessage,
  onDelete,
  onRetry,
  onOpenUserProfile,
  onOpenMedia,
  onOpenContextMenu,
  allMessages,
}) => {
  const repliedTo = message.reply_to || null;
  const contentWithLinks = (message.content || '').split(/(https?:\/\/[^\s<>"']+)/gi).map((part, index) => {
    if (index % 2 === 0) return part;
    const url = part.replace(/[.,!?;:)\]}]+$/, '');
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return part;
      return <React.Fragment key={index}>
        <a href={parsed.href} target="_blank" rel="noopener noreferrer" onClick={e => {
          e.stopPropagation();
          if (isSelectMode) { e.preventDefault(); onToggleSelect?.(message.id); }
        }} className="underline break-all hover:text-orange-500">{url}</a>{part.slice(url.length)}
      </React.Fragment>;
    } catch { return part; }
  });
  const [showDelete, setShowDelete] = useState(false);
  const [resolvedMediaUrl, setResolvedMediaUrl] = useState<string | null>(null);
  const { fontSize } = useSettingsStore();

  useEffect(() => {
    if (!message.media_url) return;
    let cancelled = false;
    const refresh = () => {
      void resolveMediaUrl(message.media_url, message.expires_at).then(url => {
        if (!cancelled) setResolvedMediaUrl(url);
      });
    };
    refresh();
    const timer = setInterval(refresh, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [message.media_url, message.expires_at]);

  const isOutgoing = message.sender_id === currentUserId;
  const ttl = getRemainingTTL(message.expires_at, message.created_at);

  const textSizeClass =
    fontSize === 'sm'
      ? 'text-[14px]'
      : fontSize === 'lg'
      ? 'text-[18px]'
      : 'text-[16px]';

  // 1. SYSTEM MESSAGES / GOD ANNOUNCEMENTS
  if (message.is_system) {
    return (
      <div
        onClick={() => {
          if (isSelectMode) onToggleSelect?.(message.id);
        }}
        className={`flex justify-center my-3 px-4 ${isSelectMode ? 'cursor-pointer' : ''}`}
      >
        <div
          className={`max-w-lg rounded-xl px-3.5 py-2.5 bg-[#FF7A00]/10 border text-center transition-all ${
            isSelected
              ? 'border-[#FF7A00] ring-2 ring-[#FF7A00]'
              : 'border-[#FF7A00]/30'
          }`}
        >
          <div className="text-[11px] font-semibold text-[#FF7A00] mb-1">Объявление</div>
          <p className="text-xs sm:text-sm text-zinc-100 whitespace-pre-wrap leading-relaxed">
            {contentWithLinks}
          </p>
          <div className="mt-1.5 flex items-center justify-center gap-2 text-[10px] text-zinc-400">
            <span>{formatMessageTime(message.created_at)}</span>
            <span>•</span>
            <span className="inline-flex items-center gap-0.5 text-orange-400 font-mono">
              <Clock className="w-2.5 h-2.5" />
              <span>TTL: {ttl.label}</span>
            </span>
          </div>
        </div>
      </div>
    );
  }

  // 2. NORMAL CHAT MESSAGES
  return (
    <div
      onClick={() => {
        if (isSelectMode) onToggleSelect?.(message.id);
      }}
      className={`group flex items-center gap-2 px-1 sm:px-4 rounded-xl transition-colors ${
        isSelectMode ? 'cursor-pointer hover:bg-orange-500/5 select-none' : ''
      } ${
        isSelectMode && isSelected ? 'bg-[#FF7A00]/10 dark:bg-[#FF7A00]/15' : ''
      }`}
      onMouseEnter={() => setShowDelete(true)}
      onMouseLeave={() => setShowDelete(false)}
    >
      {/* Checkbox for Select Mode (Telegram style on far left) */}
      {isSelectMode && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect?.(message.id);
          }}
          className="self-center p-1 cursor-pointer flex-shrink-0 transition-transform active:scale-90"
          title={isSelected ? 'Снять выделение' : 'Выделить сообщение'}
        >
          <div
            className={`w-5 h-5 rounded-full flex items-center justify-center transition-all ${
              isSelected
                ? 'bg-[#FF7A00] text-white shadow-[0_0_8px_rgba(255,122,0,0.5)] scale-110'
                : 'border-2 border-zinc-400 dark:border-zinc-500 hover:border-[#FF7A00] bg-transparent'
            }`}
          >
            {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
          </div>
        </button>
      )}

      {/* Bubble alignment wrapper */}
      <div className={`flex-1 flex items-end gap-1.5 min-w-0 ${isOutgoing ? 'justify-end' : 'justify-start'}`}>
        {/* Delete quick action (desktop hover when not in select mode) */}
        {!isSelectMode && isOutgoing && (showDelete || isOwnerOrMod) && onDelete && (
          <button
            onClick={(e) => {
              e.stopPropagation();
              onDelete(message.id);
            }}
            className="opacity-0 group-hover:opacity-100 transition-opacity p-1 text-zinc-400 hover:text-rose-500 rounded"
            title="Удалить сообщение"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Bubble Container */}
        <div
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isSelectMode) {
            onToggleSelect?.(message.id);
          } else if (!message.delivery_status) {
            onOpenContextMenu?.(e, message);
          }
        }}
        onClick={(e) => {
          if (isSelectMode) {
            e.stopPropagation();
            onToggleSelect?.(message.id);
            return;
          }
          // On mobile or on double click, open Telegram context menu
          if (!message.delivery_status && typeof window !== 'undefined' && window.innerWidth < 768) {
            onOpenContextMenu?.(e, message);
          }
        }}
        className={`relative max-w-[88%] sm:max-w-[74%] rounded-2xl px-3.5 py-2 text-sm shadow-sm min-w-0 transition-all ${
          isSelectMode ? 'cursor-pointer select-none' : 'cursor-pointer sm:cursor-default'
        } ${
          isSelected
            ? 'ring-2 ring-[#FF7A00] shadow-[0_0_14px_rgba(255,122,0,0.35)] ' +
              (isOutgoing
                ? 'bg-amber-100 dark:bg-[#b85200] border-orange-400'
                : 'bg-zinc-100 dark:bg-[#2b2b36] border-orange-400')
            : isOutgoing
            ? 'bg-[#FFEADC] dark:bg-[#994200] text-zinc-900 dark:text-zinc-50 border border-orange-200/50 dark:border-orange-600/30'
            : 'bg-white dark:bg-[#212127] text-zinc-900 dark:text-zinc-100 border border-zinc-200/60 dark:border-[#2C2C35]'
        }`}
      >
        {/* Sender info for group chats */}
        {showSender && !isOutgoing && message.sender && (
          <div
            onClick={(e) => {
              if (isSelectMode) {
                e.stopPropagation();
                onToggleSelect?.(message.id);
                return;
              }
              onOpenUserProfile?.(message.sender!);
            }}
            className="flex items-center gap-1.5 mb-1 text-[11px] font-bold text-[#FF7A00] dark:text-[#FFA033] cursor-pointer hover:underline"
            title="Открыть профиль"
          >
            <span>{message.sender.display_name}</span>
            <UserBadges
              role={message.sender.role}
              username={message.sender.username}
              isVerified={message.sender.is_verified}
              hasVozduxPlus={message.sender.has_vozdux_plus}
            />
          </div>
        )}

        {message.forwarded_from_name && <p className="text-[11px] text-orange-600 dark:text-orange-300 font-semibold mb-2 break-words">Переслано от {message.forwarded_from_name}</p>}

        {/* Reply quote (if this message is a reply) */}
        {message.reply_to && (
          <button type="button" onClick={e => {
            e.stopPropagation();
            if (isSelectMode) onToggleSelect?.(message.id);
            else onJumpToMessage?.(message.reply_to!.id);
          }} className="block w-full text-left mb-2 pl-2 border-l-2 border-[#FF7A00] bg-black/5 dark:bg-black/10 rounded py-1 px-2 text-xs hover:bg-orange-500/10" title="Перейти к исходному сообщению">
            <div className="flex items-center gap-1 text-[#FF7A00] font-semibold mb-0.5">
              <Reply className="w-3 h-3" />
              <span>{message.reply_to.sender?.display_name || 'Пользователь'}</span>
            </div>
            <p className="text-zinc-600 dark:text-zinc-400 truncate">
              {message.reply_to.content || (message.reply_to.media_type ? 'Медиафайл' : '...')}
            </p>
          </button>
        )}
        {message.reply_to_id && !message.reply_to && <p className="mb-2 border-l-2 border-orange-500 pl-2 text-xs text-zinc-500 dark:text-zinc-400">Исходное сообщение недоступно</p>}

        {/* Media attachment */}
        {message.media_url && (
          <div
            onClick={(e) => {
              e.stopPropagation();
              if (isSelectMode) {
                onToggleSelect?.(message.id);
                return;
              }
              if (!resolvedMediaUrl) return;
              onOpenMedia?.(
                resolvedMediaUrl,
                message.media_type,
                message.content,
                message.sender?.display_name,
                message.created_at,
                message.media_name
              );
            }}
            className="mb-2 rounded-xl overflow-hidden cursor-pointer relative group/img bg-black/5 dark:bg-black/25 max-w-full"
            title="Открыть вложение"
          >
            {message.media_type === 'file' ? (
              <div className="p-3 flex items-center gap-2.5 bg-black/10 dark:bg-black/30 rounded-xl hover:bg-black/20 transition-colors">
                <FileText className="w-6 h-6 text-[#FF7A00]" />
                <div className="min-w-0">
                  <span className="text-xs font-semibold block truncate">{message.media_name || 'Файл во вложении'}</span>
                  <span className="text-[10px] text-zinc-400">{resolvedMediaUrl ? `${message.media_size != null ? formatFileSize(message.media_size) + ' · ' : ''}Открыть` : 'Вложение недоступно'}</span>
                </div>
              </div>
            ) : resolvedMediaUrl ? (
              <>
                <img
                  src={resolvedMediaUrl}
                  alt="Вложение"
                  className="w-full max-h-80 sm:max-h-96 object-contain rounded-xl transition-transform duration-200 group-hover/img:scale-[1.01]"
                  loading="lazy"
                />
                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover/img:opacity-100 transition-opacity rounded-xl flex items-center justify-center pointer-events-none">
                  <div className="p-2 rounded-full bg-black/60 text-white shadow-lg">
                    <ZoomIn className="w-5 h-5" />
                  </div>
                </div>
              </>
            ) : (
              <div className="p-3 flex items-center gap-2.5 bg-black/10 dark:bg-black/30 rounded-xl">
                <FileText className="w-6 h-6 text-zinc-500" />
                <span className="text-xs text-zinc-400">Вложение недоступно</span>
              </div>
            )}
          </div>
        )}

        {/* Content */}
        {message.content && (
          <p className={`whitespace-pre-wrap leading-[1.45] break-words select-text ${textSizeClass}`}>
            {contentWithLinks}
          </p>
        )}

        {/* Footer info: TTL 14 Days + Time + Delivery ticks */}
        <div
          className={`flex items-center justify-end gap-1.5 mt-1 text-[11px] select-none ${
            isOutgoing
              ? 'text-zinc-600 dark:text-orange-200/75'
              : 'text-zinc-400 dark:text-zinc-400'
          }`}
        >
          {ttl.isUrgent && !ttl.expired && (
            <span
              title={`Сообщение удалится через ${ttl.label}`}
              className="inline-flex items-center gap-0.5 px-1 rounded bg-rose-500/15 text-rose-500"
            >
              <Clock className="w-2.5 h-2.5" />
              <span className="tabular-nums">{ttl.label}</span>
            </span>
          )}

          {message.edited_at && <span title={new Date(message.edited_at).toLocaleString('ru-RU')}>изм.</span>}
          <span className="tabular-nums">{formatMessageTime(message.created_at)}</span>

          {isOutgoing && message.delivery_status && (
            message.delivery_status === 'sending' ? (
              <Clock className="w-3.5 h-3.5" aria-label="Отправляется" />
            ) : (
              <>
                <button type="button" className="text-rose-400 font-semibold underline" onClick={e => {
                  e.stopPropagation();
                  onRetry?.(message.id);
                }}>
                  {message.delivery_status === 'queued' ? 'В очереди · повторить' : 'Ошибка · повторить'}
                </button>
                <button type="button" title="Отменить отправку" aria-label="Отменить отправку"
                  className="p-1 text-rose-400" onClick={e => { e.stopPropagation(); onDelete?.(message.id); }}>
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )
          )}
          {isOutgoing && !message.delivery_status && (
            <span className={isRead ? 'text-[#FF7A00] dark:text-orange-200' : 'opacity-60'}>
              {isRead ? (
                <CheckCheck className="w-3.5 h-3.5" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
            </span>
          )}
        </div>

        {/* Reactions */}
        {message.reactions && message.reactions.length > 0 && (
          <div className="flex flex-wrap gap-1 mt-1.5">
            {message.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleReaction?.(message.id, r.emoji);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs transition-colors ${
                  r.reacted_by_me
                    ? 'bg-[#FF7A00] text-white'
                    : 'bg-black/10 dark:bg-white/10 text-zinc-700 dark:text-zinc-200 hover:bg-black/15 dark:hover:bg-white/15'
                }`}
              >
                <span>{r.emoji}</span>
                <span className="tabular-nums font-medium">{r.count}</span>
              </button>
            ))}
          </div>
        )}

        {/* Message Bubble Tails SVG */}
        {groupedWithNext ? null : isOutgoing ? (
          <div className="absolute right-[-7px] bottom-0 w-2 h-3 overflow-hidden pointer-events-none">
            <svg viewBox="0 0 8 12" className="w-2 h-3 fill-[#FFEADC] dark:fill-[#994200]">
              <path d="M0 0 L8 12 L0 12 Z" />
            </svg>
          </div>
        ) : (
          <div className="absolute left-[-7px] bottom-0 w-2 h-3 overflow-hidden pointer-events-none">
            <svg viewBox="0 0 8 12" className="w-2 h-3 fill-white dark:fill-[#212127]">
              <path d="M8 0 L0 12 L8 12 Z" />
            </svg>
          </div>
        )}
      </div>

      {!isSelectMode && !isOutgoing && (showDelete || isOwnerOrMod) && isOwnerOrMod && onDelete && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onDelete(message.id);
          }}
          className="opacity-0 group-hover:opacity-100 transition-opacity p-1 text-zinc-400 hover:text-rose-500 rounded"
          title="Удалить сообщение как модератор/Бог"
        >
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      )}
      </div>
    </div>
  );
};
