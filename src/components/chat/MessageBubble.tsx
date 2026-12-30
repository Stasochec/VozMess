import {look,PlusStatus} from '@/lib/plus'
import React, { useEffect, useState, useRef } from 'react';
import { Check, CheckCheck, Clock, Trash2, ZoomIn, FileText, Reply, MoreHorizontal, Lock } from 'lucide-react';
import { Message, Profile } from '@/types';
import { formatMessageTime, getRemainingTTL } from '@/lib/dateUtils';
import { resolveMediaUrl, formatFileSize } from '@/lib/storage';
import { UserBadges } from '@/components/ui/Badges';
import { RichMessageText } from './RichMessageText';
import { messagePreview } from '@/lib/messagePreview';
import { useMessageGesture } from '@/hooks/useMessageGesture';
import { useSettingsStore } from '@/store/useSettingsStore';
import { PollCard } from './PollCard';
import { EmojiGlyph } from './CustomEmoji';
import { canUseCustomEmoji, getCustomEmoji } from '@/lib/customEmoji';
import { useAuthStore } from '@/store/useAuthStore';
import { validGif } from '@/lib/gifMedia';

interface MessageBubbleProps {
  message: Message;
  currentUserId?: string;
  showSender?: boolean;
  groupedWithNext?: boolean;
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
    fileName?: string | null,
    messageId?: string
  ) => void;
  onOpenContextMenu?: (position: { x: number; y: number }, message: Message) => void;
  ownUsername?: string;
  onMention?: (username: string) => void;
  onSwipeReply?: (message: Message) => void;
  onToggleReaction?: (messageId: string, emoji: string) => void;
  onJumpToMessage?: (id: string) => void;
  onOpenSecure?: () => void;
}

export const MessageBubble = React.memo(function MessageBubble({
  message,
  currentUserId,
  showSender = true,
  groupedWithNext = false,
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
  onSwipeReply,
  ownUsername,
  onMention,
  onOpenSecure,
}: MessageBubbleProps) {
  const openMenu = (e: React.MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    onOpenContextMenu?.(e.detail === 0 && !e.clientX && !e.clientY
      ? { x: rect.left, y: rect.bottom } : { x: e.clientX, y: e.clientY }, message);
  };
  const gesture = useMessageGesture(!isSelectMode && !message.delivery_status && !message.is_system,
    onSwipeReply ? () => onSwipeReply(message) : undefined,
    position => onOpenContextMenu?.(position, message));
  const tapTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(tapTimer.current), []);
  const contentWithLinks = <RichMessageText text={message.content || ''} ownUsername={ownUsername}
    onMention={onMention} onSelect={isSelectMode ? () => onToggleSelect?.(message.id) : undefined} />;
  const [resolvedMediaUrl, setResolvedMediaUrl] = useState<string | null>(null);
  const [mediaFailed, setMediaFailed] = useState(false);
  const fontSize = useSettingsStore(state => state.fontSize);
  const mediaRef = useRef<HTMLDivElement>(null);
  const saver=useSettingsStore(s=>s.saveData)
  const [manual,load]=useState(false)
  const paused=saver&&!manual
  const [nearMedia, setNearMedia] = useState(false);
  const premium = useAuthStore(state => canUseCustomEmoji(state.profile));
  const gif = message.gif && validGif(message.gif) ? message.gif : null;
  const mediaSource = message.is_secure && !message.decrypted ? undefined : message.media_url || gif?.url;
  useEffect(() => {
    if (!mediaSource) return;
    const element = mediaRef.current;
    if (!element || typeof IntersectionObserver === 'undefined') { setNearMedia(true); return; }
    const observer = new IntersectionObserver(entries => { setNearMedia(entries.some(entry => entry.isIntersecting)); }, { rootMargin: '600px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [mediaSource]);

  useEffect(() => {
    if (paused || !mediaSource || !nearMedia) return;
    let cancelled = false;
    const refresh = () => {
      void resolveMediaUrl(mediaSource, message.expires_at).then(url => {
        if (!cancelled) { setResolvedMediaUrl(url); setMediaFailed(!url); }
      }).catch(() => { if (!cancelled) setMediaFailed(true); });
    };
    refresh();
    const timer = gif ? undefined : setInterval(refresh, 5 * 60 * 1000);
    return () => { cancelled = true; clearInterval(timer); };
  }, [mediaSource, message.expires_at, nearMedia, gif,paused]);

  const isOutgoing = message.sender_id === currentUserId;
  const ttl = getRemainingTTL(message.expires_at, message.created_at);

  const textSizeClass =
    fontSize === 'sm'
      ? 'text-[14px]'
      : fontSize === 'lg'
      ? 'text-[18px]'
      : 'text-[16px]';

  if (message.is_secure && !message.decrypted) return <div className={`flex px-4 ${isOutgoing ? 'justify-end' : 'justify-start'}`}>
    <button type="button" onClick={onOpenSecure} className="flex gap-2 items-center p-3 rounded-xl bg-field border border-line text-sm text-accent"><Lock size={16} />Открыть с помощью ключа <span className="text-xs text-secondary">{formatMessageTime(message.created_at)}</span></button>
  </div>;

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
          <div className="text-[13px] font-semibold text-[#FF7A00] mb-1">Объявление</div>
          <p className="text-sm text-ink whitespace-pre-wrap leading-relaxed">
            {contentWithLinks}
          </p>
          <div className="mt-1.5 flex items-center justify-center gap-2 text-xs text-secondary">
            <span>{formatMessageTime(message.created_at)}</span>
            <span>•</span>
            <span className="inline-flex items-center gap-0.5 text-accent">
              <Clock className="w-2.5 h-2.5" />
              <span>Осталось {ttl.label}</span>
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
                ? 'bg-[#FF7A00] text-white'
                : 'border-2 border-zinc-400 dark:border-zinc-500 hover:border-[#FF7A00] bg-transparent'
            }`}
          >
            {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
          </div>
        </button>
      )}

      {/* Bubble alignment wrapper */}
      <div className={`flex-1 flex items-end gap-1.5 min-w-0 ${isOutgoing ? 'justify-end' : 'justify-start'}`}>
        {/* Bubble Container */}
        <div {...gesture.bind}
        style={{ transform: gesture.offset ? `translateX(${gesture.offset}px)` : undefined }}
        data-swiping={gesture.offset > 0}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (isSelectMode) {
            onToggleSelect?.(message.id);
          } else if (!message.delivery_status) {
            openMenu(e);
          }
        }}
        onClick={(e) => {
          if (isSelectMode) {
            e.stopPropagation();
            onToggleSelect?.(message.id);
            return;
          }
          // A tap opens the same menu as a desktop right click.
          if (!message.delivery_status && window.matchMedia('(max-width: 767px), (pointer: coarse)').matches) {
            if (tapTimer.current) { clearTimeout(tapTimer.current); tapTimer.current = undefined; onToggleReaction?.(message.id, '👍'); return; }
            const rect = e.currentTarget.getBoundingClientRect();
            const position = e.detail === 0 && !e.clientX && !e.clientY ? { x: rect.left, y: rect.bottom } : { x: e.clientX, y: e.clientY };
            tapTimer.current = setTimeout(() => { tapTimer.current = undefined; onOpenContextMenu?.(position, message); }, 280);
          }
        }}
        onDoubleClick={e => { if (!isSelectMode && !message.delivery_status && !window.matchMedia('(max-width: 767px), (pointer: coarse)').matches && !(e.target as HTMLElement).closest('button,a,input,textarea')) onToggleReaction?.(message.id, '👍'); }}
        className={`bubble ${isOutgoing ? 'outgoing' : 'incoming'} ${groupedWithNext ? 'joined' : ''} ${isSelected ? 'ring-2 ring-orange-500' : ''}`}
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
            className="flex items-center gap-1.5 mb-1 text-[13px] font-bold text-[#FF7A00] dark:text-[#FFA033] cursor-pointer hover:underline"
            title="Открыть профиль"
          >
            <span data-tone={look(message.sender).tone}>{message.sender.display_name}</span><PlusStatus profile={message.sender}/>
            <UserBadges variant={look(message.sender).badge}
              role={message.sender.role}
              username={message.sender.username}
              isVerified={message.sender.is_verified}
              hasVozduxPlus={message.sender.has_vozdux_plus}
              interactive={!isSelectMode}
            />
          </div>
        )}

        {message.forwarded_from_name && <p className="text-[13px] text-orange-600 dark:text-orange-300 font-semibold mb-2 break-words">Переслано от {message.forwarded_from_name}</p>}

        {/* Reply quote (if this message is a reply) */}
        {message.reply_to && (
          <button type="button" onClick={e => {
            e.stopPropagation();
            if (isSelectMode) onToggleSelect?.(message.id);
            else onJumpToMessage?.(message.reply_to!.id);
          }} className="block w-full text-left mb-2 pl-2 border-l-2 border-[#FF7A00] bg-black/5 dark:bg-black/10 rounded py-1 px-2 text-xs hover:bg-orange-500/10" title="Перейти к исходному сообщению">
            <div className="flex items-center gap-1 text-[var(--accent)] font-semibold mb-0.5">
              <Reply className="w-3 h-3" />
              <span>{message.reply_to.sender?.display_name || 'Пользователь'}</span>
            </div>
            <p className="opacity-90 truncate">
              {messagePreview(message.reply_quote || message.reply_to.content) || (message.reply_to.media_type ? 'Медиафайл' : '...')}
            </p>
          </button>
        )}
        {message.reply_to_id && !message.reply_to && <p className="mb-2 border-l-2 border-orange-500 pl-2 text-xs text-zinc-500 dark:text-zinc-400">Исходное сообщение недоступно</p>}

        {/* Media attachment */}
        {mediaSource && (
          <div
            ref={mediaRef}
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
                gif ? `${gif.title}.gif` : message.media_name,
                message.id
              );
            }}
            className="mb-2 rounded-xl overflow-hidden cursor-pointer relative group/img bg-black/5 dark:bg-black/25 max-w-full"
            title="Открыть вложение"
          >
            {paused?<button type="button" className="p-4 text-sm" onClick={e=>{e.stopPropagation();load(true)}}>Загрузить {message.media_name|| (gif?'GIF':'фото')} {message.media_size?formatFileSize(message.media_size):''}</button>:message.media_type === 'file' ? (
              <div className="p-3 flex items-center gap-2.5 bg-black/10 dark:bg-black/30 rounded-xl hover:bg-black/20 transition-colors">
                <FileText className="w-6 h-6 text-[#FF7A00]" />
                <div className="min-w-0">
                  <span className="text-xs font-semibold block truncate">{message.media_name || 'Файл во вложении'}</span>
                  <span className="text-[10px] text-zinc-400">{resolvedMediaUrl ? `${message.media_size != null ? formatFileSize(message.media_size) + ' · ' : ''}Открыть` : mediaFailed ? 'Вложение недоступно' : 'Загрузка вложения…'}</span>
                </div>
              </div>
            ) : resolvedMediaUrl ? (
              <>
                <img
                  src={resolvedMediaUrl}
                  alt={gif?.title || 'Вложение'}
                  referrerPolicy="no-referrer"
                  onError={() => { setMediaFailed(true); setResolvedMediaUrl(null); }}
                  className="w-full max-h-80 sm:max-h-96 object-contain rounded-xl transition-transform duration-200 group-hover/img:scale-[1.01]"
                  loading="lazy"
                />
                {gif && <span className="absolute top-2 left-2 rounded-md bg-black/55 text-white text-[10px] px-1.5 py-0.5 font-semibold">GIF</span>}
                <div className="absolute inset-0 bg-black/30 opacity-0 group-hover/img:opacity-100 transition-opacity rounded-xl flex items-center justify-center pointer-events-none">
                  <div className="p-2 rounded-full bg-black/60 text-white shadow-lg">
                    <ZoomIn className="w-5 h-5" />
                  </div>
                </div>
              </>
            ) : (
              <div className="p-3 flex items-center gap-2.5 bg-black/10 dark:bg-black/30 rounded-xl">
                <FileText className="w-6 h-6 text-zinc-500" />
                <span className="text-xs text-zinc-400">{mediaFailed ? 'Вложение недоступно' : 'Загрузка вложения…'}</span>
              </div>
            )}
          </div>
        )}
        {gif && <div className="text-[10px] leading-snug max-w-[300px] break-words text-secondary mb-1">{gif.sourceUrl ? <a href={gif.sourceUrl} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()} className="underline" title={gif.title}>{gif.attribution}</a> : <span>Vozduxan GIF</span>}</div>}

        {/* Content */}
        {message.content && (
          <span className={`whitespace-pre-wrap leading-[1.4] select-text ${textSizeClass}`}>
            {contentWithLinks}
          </span>
        )}
        {message.is_poll && !isSelectMode && <PollCard messageId={message.id} encrypted={message.poll} chatId={message.chat_id} />}
        <div className="bubble-meta">
          {message.decrypted ? <Lock size={11} aria-label="Сквозное шифрование" /> : <span className="legacy-mark" title="Сообщение до включения шифрования" aria-label="Без сквозного шифрования">◇</span>}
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
            <span title={isRead ? 'Прочитано' : 'Доставлено на сервер'} aria-label={isRead ? 'Прочитано' : 'Доставлено на сервер'} className={isRead ? 'text-[#FF7A00] dark:text-orange-200' : 'opacity-60'}>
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
          <div className="flex flex-wrap gap-1 mt-1.5 clear-both">
            {message.reactions.map((r) => (
              <button
                key={r.emoji}
                type="button"
                disabled={Boolean(getCustomEmoji(r.emoji)) && !premium && !r.reacted_by_me}
                aria-pressed={r.reacted_by_me}
                title={getCustomEmoji(r.emoji)?.name || r.emoji}
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleReaction?.(message.id, r.emoji);
                }}
                className={`reaction inline-flex items-center gap-1 px-2 py-1 rounded-full text-sm transition-colors ${
                  r.reacted_by_me
                    ? 'bg-[#FF7A00] text-white'
                    : 'bg-black/10 dark:bg-white/10 text-zinc-700 dark:text-zinc-200 hover:bg-black/15 dark:hover:bg-white/15'
                }`}
              >
                <EmojiGlyph token={r.emoji} />
                <span className="tabular-nums font-medium">{r.count}</span>
              </button>
            ))}
          </div>
        )}

        {!isSelectMode && !message.delivery_status && onOpenContextMenu && (
          <button type="button" aria-label="Действия с сообщением" className="bubble-more"
            onClick={e => { e.stopPropagation(); openMenu(e); }}>
            <MoreHorizontal size={19} />
          </button>
        )}
        </div>
      </div>
    </div>
  );
});
