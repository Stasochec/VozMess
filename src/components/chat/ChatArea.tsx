import {PendingBar} from './Delivery'
import {look,burst,PlusStatus,useExtras} from '@/lib/plus'
import {HistoryRow} from './HistoryRow'
import React, { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import {
  ArrowLeft,
  ArrowDown,
  Search,
  ChevronUp,
  ChevronDown,
  Paperclip,
  Smile,
  Send,
  Clock,
  X,
  FileImage,
  Images,
  FileText,
  UploadCloud,
  AlertCircle,
  Pin,
  Pencil,
  CornerUpLeft,
  CornerUpRight,
  Check,
  Copy,
  Trash2,
  CheckSquare,
  Megaphone,
  Type, Bold, Italic, Strikethrough, Code, EyeOff, Lock, CalendarClock,
} from 'lucide-react';
import { messagePreview } from '@/lib/messagePreview';
import { useChatStore, canPostInChat } from '@/store/useChatStore';
import { useAuthStore } from '@/store/useAuthStore';
import { Avatar } from '@/components/ui/Avatar';
import {MoreVertical} from 'lucide-react';
import { UserBadges,RoleBadge,VerifiedBadge,VozduxPlusBadge } from '@/components/ui/Badges';
import { MessageBubble } from './MessageBubble';
import { MediaViewerModal } from './MediaViewerModal';
import { MessageContextMenu } from './MessageContextMenu';
import { ForwardMessageModal } from './ForwardMessageModal';
import { MessageSearchModal } from './MessageSearchModal';
import { Logo } from '@/components/ui/Logo';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { compressImage, CompressResult } from '@/utils/imageCompressor';
import { RealtimeChannel } from '@supabase/supabase-js';
import { Message, Chat, Profile } from '@/types';
import { useSettingsStore } from '@/store/useSettingsStore';
import { usePresenceStore } from '@/store/usePresenceStore';
import { soundEffects } from '@/lib/soundUtils';
import { formatLastSeen, formatMessageDay } from '@/lib/dateUtils';
import { CHAT_MEDIA_BUCKET, buildMediaPath, MAX_ATTACHMENT_BYTES, mediaExtension, formatFileSize, resolveMediaUrl } from '@/lib/storage';
import { AnimatePresence, useReducedMotion } from 'framer-motion';
import { CreatePoll } from './PollCard';
import { ChannelComments } from './ChannelComments';
import { ChartNoAxesColumn, MessageCircle } from 'lucide-react';
import { canUseCustomEmoji, customEmojiPattern, getCustomEmoji } from '@/lib/customEmoji';
import { EmojiInput, type EmojiInputHandle } from './EmojiInput';

const EmojiPicker = lazy(() => import('./EmojiPicker'));
import {useEncryptedChat} from './useEncryptedChat';
const SecureChat = lazy(() => import('./SecureChat'));
const ScheduledMessages = lazy(() => import('./ScheduledMessages'));
const typingChannelRemovals = new Map<string, Promise<unknown>>();

interface ChatAreaProps {
  onBack: () => void;
  onOpenUserProfile?: (user: Profile) => void;
  onOpenGroupProfile?: (chat: Chat) => void;
}

export const ChatArea: React.FC<ChatAreaProps> = ({
  onBack,
  onOpenUserProfile,
  onOpenGroupProfile,
}) => {
  const {
    chats,
    activeChatId,
    messages: rawMessages,
    deleteMessage,
    deleteMessages,
    setPinnedMessage: setPinnedMessageDb,
    retryMessage,
    setDraft,
    drafts,
    draftConflicts,
    resolveDraftConflict,
    error: chatError,
    clearError,
    connection,
    othersReadAt,
    isLoadingMessages,
    messageTarget,
    clearMessageTarget,
    fetchMessages,
    openMessage,
    loadingOlder,
    hasOlder,
  } = useChatStore();
  const { user, profile } = useAuthStore();
  const { oneHand,sendOnEnter, sendSoundEnabled } = useSettingsStore();
  const { isUserOnline, getLastSeen } = usePresenceStore();

  const [showSearch, setShowSearch] = useState(false);
  const extra=useExtras()
  const premium=canUseCustomEmoji(profile)
  const maxMB=premium?45:25
  const secure=useEncryptedChat(user?.id||'',activeChatId,rawMessages);
  const [topic,chooseTopic]=useState('')
  const [topicForm,showTopics]=useState(false)
  const [transfer,setTransfer]=useState('')
  const controller=useRef<AbortController>()
  const topics=React.useMemo(()=>Array.from(new Set(secure.messages.map(m=>m.topic).filter((v):v is string=>!!v))),[secure.messages])
  const messages=React.useMemo(()=>topic?secure.messages.filter(m=>m.topic===topic):secure.messages,[secure.messages,topic]);
  const groups=React.useMemo(()=>{
    const list:{items:Message[];start:number}[]=[]
    messages.forEach((m,index)=>{
      const prev=list[list.length-1]
      const first=prev?.items[0]
      if(m.album_id&&first?.album_id===m.album_id&&m.sender_id===first.sender_id&&m.topic===first.topic&&prev.items.length<10&&new Date(first.created_at).toDateString()===new Date(m.created_at).toDateString())prev.items.push(m)
      else list.push({items:[m],start:index})
    })
    return list
  },[messages])
  async function toggleReaction(id:string,emoji:string){
    const active=!messages.find(m=>m.id===id)?.reactions?.some(r=>r.emoji===emoji&&r.reacted_by_me);
    if(active&&premium)burst(document.querySelector('#message-'+CSS.escape(id)+' .bubble'),emoji==='🔥'?'fire':emoji==='❤️'?'heart':'party')
    try {await secure.send({text:'',reaction:{target:id,emoji,active}})}
    catch(error){setUploadErrorMsg(error instanceof Error?error.message:'Не удалось отправить реакцию.')}
  }
  const handlers=useRef({toggleReaction,onOpenUserProfile})
  React.useLayoutEffect(()=>{handlers.current={toggleReaction,onOpenUserProfile}})
  const stableReaction=useCallback((id:string,emoji:string)=>handlers.current.toggleReaction(id,emoji),[])
  const stableProfile=useCallback((p:Profile)=>handlers.current.onOpenUserProfile?.(p),[])
  const [toolsOpen,setToolsOpen]=useState(false);
  const [showSecure, setShowSecure] = useState(false);
  const [showScheduled, setShowScheduled] = useState(false);
  const [showAttachments, setShowAttachments] = useState(false);
  const [awayFromLatest, setAwayFromLatest] = useState(false);
  const [editContent, setEditContent] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [extraFiles, setExtraFiles] = useState<File[]>([]);
  const [pollOpen, setPollOpen] = useState(false);
  const [commentsMessage, setCommentsMessage] = useState<string | null>(null);
  const [forwardingMessages, setForwardingMessages] = useState<Message[] | null>(null);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [uploadErrorMsg, setUploadErrorMsg] = useState<string | null>(null);
  const [compressionInfo, setCompressionInfo] = useState<{
    originalKb: number;
    compressedKb: number;
    reduction: number;
  } | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Selection Mode State (Telegram Multi-select)
  const [isSelectMode, setIsSelectMode] = useState(false);
  const [selectedMessageIds, setSelectedMessageIds] = useState<Set<string>>(new Set());
  const forwardableSelection = messages.filter(m => selectedMessageIds.has(m.id) && !m.is_system && (!m.is_secure||m.decrypted) && !m.delivery_status);
  const [selectNotification, setSelectNotification] = useState<string | null>(null);
  const [groupMemberCount, setGroupMemberCount] = useState<number | null>(null);

  // Lightbox Media Viewer State
  const [viewingMedia, setViewingMedia] = useState<{
    url: string;
    type?: string | null;
    caption?: string | null;
    senderName?: string;
    createdAt?: string;
    fileName?: string | null;
    messageId?: string;
  } | null>(null);

  // Context Menu State (Telegram PKM / Mobile Tap)
  const [contextMenu, setContextMenu] = useState<{
    message: Message;
    position: { x: number; y: number };
    quote?: string;
  } | null>(null);

  // Message Action States (Reply, Edit, Pin)
  const [editingMessage, setEditingMessage] = useState<Message | null>(null);
  const inputContent = editingMessage ? editContent : drafts[activeChatId || ''] || '';
  const [replyingMessage, setReplyingMessage] = useState<Message | null>(null);
  const [replyQuote, setReplyQuote] = useState<string | undefined>();
  const [pinRecords, setPinRecords] = useState<Message[]>([]);
  const [pinIndex, setPinIndex] = useState(0);
  const [showPins, setShowPins] = useState(false);
  const [showFormatting, setShowFormatting] = useState(false);
  const [mentionMembers, setMentionMembers] = useState<Profile[]>([]);
  const [cursorPosition, setCursorPosition] = useState(0);
  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const reduceMotion = useReducedMotion();
  const scrollBehavior = reduceMotion ? 'instant' : 'smooth';
  const typingTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const backGesture = useRef<{ x: number; y: number } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const atBottomRef = useRef(!messageTarget);
  const lastReadRef = useRef<string | null>(null);
  const readInProgressRef = useRef(false);
  const uploadingRef = useRef(false);
  const mountedRef = useRef(true);
  const attachmentRequest = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const richRef = useRef<EmojiInputHandle>(null);
  const hasEmoji = Array.from(inputContent.matchAll(customEmojiPattern)).some(match => getCustomEmoji(match[0]));
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const editor = () => richRef.current || textareaRef.current;
  const channelRef = useRef<RealtimeChannel | null>(null);
  const lastTypingSentRef = useRef(0);

  const activeChat = chats.find((c) => c.id === activeChatId);
  const canPost = canPostInChat(activeChat);
  const pinIds = activeChat?.pinned_message_ids ?? (activeChat?.pinned_message_id ? [activeChat.pinned_message_id] : []);
  const pinKey = pinIds.join(',');
  const pinnedMessages = pinIds.map(id => messages.find(m => m.id === id) || pinRecords.find(m => m.id === id)).filter((m): m is Message => Boolean(m && Date.parse(m.expires_at) > Date.now()));
  const pinnedMessage = pinnedMessages[pinIndex % Math.max(1, pinnedMessages.length)];
  const mentionMatch = inputContent.slice(0, cursorPosition).match(/(?:^|\s)@([a-zA-Z0-9_]{0,24})$/);
  const mentionSuggestions = mentionMatch ? (activeChat?.type === 'direct' && activeChat.other_user ? [activeChat.other_user] : mentionMembers).filter(p => !p.is_hidden && p.id !== user?.id && p.username.toLowerCase().startsWith(mentionMatch[1].toLowerCase())).slice(0, 6) : [];
  const canPin = activeChat?.type === 'direct' || activeChat?.my_role === 'owner' || (activeChat?.my_role === 'admin' && activeChat.can_pin !== false);

  const openSecure = useCallback(() => setShowSecure(true), []);
  const jumpToMessage = useCallback((id: string) => {
    if(topic)chooseTopic('')
    const target = document.getElementById('message-' + id);
    if (!target) { if (activeChatId) openMessage(activeChatId, id); return; }
    atBottomRef.current = false;
    setHighlightedMessageId(id);
    target.scrollIntoView({ block: 'center', behavior: scrollBehavior });
  }, [activeChatId, openMessage, scrollBehavior,topic]);

  useEffect(() => {
    if(messageTarget&&topic){chooseTopic('');return}
    if (!messageTarget || messageTarget.chatId !== activeChatId) return;
    atBottomRef.current = false;
    if (isLoadingMessages || !messages.some(m => m.id === messageTarget.messageId)) return;
    jumpToMessage(messageTarget.messageId);
    clearMessageTarget(messageTarget.messageId);
  }, [messageTarget, activeChatId, isLoadingMessages, messages]);

  useEffect(() => {
    if (!highlightedMessageId) return;
    const timer = setTimeout(() => setHighlightedMessageId(null), 2200);
    return () => clearTimeout(timer);
  }, [highlightedMessageId]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; attachmentRequest.current++; };
  }, []);
  useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);

  const updateInput = (content: string) => {
    if (editingMessage) setEditContent(content);
    else if (activeChatId) setDraft(activeChatId, content);
  };

  // Exit selection mode when active chat changes
  useEffect(() => {
    setIsSelectMode(false);
    setSelectedMessageIds(new Set());
    setShowEmojiPicker(false);
    setPollOpen(false);
    setCommentsMessage(null);
    setExtraFiles([]);
  }, [activeChatId]);

  useEffect(() => {
    if (!showEmojiPicker) return;
    const close = (event: KeyboardEvent) => { if (event.key === 'Escape') setShowEmojiPicker(false); };
    window.addEventListener('keydown', close, true);
    return () => window.removeEventListener('keydown', close, true);
  }, [showEmojiPicker]);

  // Escape key exits selection mode
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isSelectMode) {
        setIsSelectMode(false);
        setSelectedMessageIds(new Set());
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSelectMode]);

  // Load group visible member count
  useEffect(() => {
    if (!activeChat || activeChat.type === 'direct' || !isSupabaseConfigured()) {
      setGroupMemberCount(null);
      return;
    }

    const fetchMemberCount = async () => {
      try {
        const { data, error } = await supabase
          .from('chat_members')
          .select('user_id, profiles!chat_members_user_id_fkey(*)')
          .eq('chat_id', activeChat.id);

        if (!error && data) {
          const visible = data.filter((item) => {
            const prof = (item as unknown as { profiles: Profile }).profiles;
            if (!prof) return false;
            if (prof.is_hidden) {
              return prof.id === user?.id;
            }
            return true;
          });
          setGroupMemberCount(visible.length);
          setMentionMembers(visible.map(item => (item as unknown as { profiles: Profile }).profiles));
        }
      } catch (e) {
        console.warn('Failed to load group member count:', e);
      }
    };

    fetchMemberCount();
  }, [activeChat?.id, user?.id, profile?.role]);

  // The topic is shared by all participants. Wait for a previous instance to leave
  // before rejoining the same topic after a fast chat switch.
  useEffect(() => {
    if (!activeChatId || !isSupabaseConfigured()) return;
    const topic = `chat_typing_${activeChatId}`;
    let cancelled = false;
    let channel: RealtimeChannel | null = null;

    const join = async () => {
      await typingChannelRemovals.get(topic);
      if (cancelled) return;
      channel = supabase.channel(topic, { config: { private: true } });
      channel.on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (cancelled || !payload || payload.user_id === user?.id || payload.chat_id !== activeChatId ||
          typeof payload.user_id !== 'string' || typeof payload.display_name !== 'string') return;
        setTypingUsers(prev => ({ ...prev, [payload.user_id]: payload.display_name }));
        clearTimeout(typingTimersRef.current[payload.user_id]);
        typingTimersRef.current[payload.user_id] = setTimeout(() => {
          setTypingUsers(prev => {
            const next = { ...prev };
            delete next[payload.user_id];
            return next;
          });
        }, 4000);
      });
      channel.subscribe(status => {
        if (!cancelled) channelRef.current = status === 'SUBSCRIBED' ? channel : null;
      });
    };
    void join().catch(error => console.warn('Could not subscribe to typing events:', error));

    return () => {
      cancelled = true;
      if (channel) {
        const removal = supabase.removeChannel(channel).catch(error => console.warn('Typing channel cleanup failed:', error));
        typingChannelRemovals.set(topic, removal);
        void removal.finally(() => {
          if (typingChannelRemovals.get(topic) === removal) typingChannelRemovals.delete(topic);
        });
      }
      channelRef.current = null;
      Object.values(typingTimersRef.current).forEach(clearTimeout);
      typingTimersRef.current = {};
    };
  }, [activeChatId, user?.id]);

  const markVisibleRead = async () => {
    if (!activeChatId || !atBottomRef.current || isLoadingMessages || readInProgressRef.current ||
      document.visibilityState !== 'visible' || !document.hasFocus()) return;
    const latest = [...useChatStore.getState().messages].reverse().find(m =>
      !m.delivery_status && m.sender_id !== user?.id && !m.is_system);
    if (!latest || latest.id === lastReadRef.current) return;
    readInProgressRef.current = true;
    try {
      if (await useChatStore.getState().markChatRead(activeChatId, latest.id)) lastReadRef.current = latest.id;
    } finally {
      readInProgressRef.current = false;
      if (mountedRef.current && useChatStore.getState().activeChatId === activeChatId &&
        lastReadRef.current === latest.id) {
        const next = [...useChatStore.getState().messages].reverse().find(m =>
          !m.delivery_status && m.sender_id !== user?.id && !m.is_system);
        if (next && next.id !== latest.id) void markVisibleRead();
      }
    }
  };

  const latestMessage = messages[messages.length - 1];
  // Only animate an append at the live edge, never a history load or edit.
  const previousTail = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const previous = previousTail.current;
    previousTail.current = isLoadingMessages ? undefined : latestMessage?.id ?? null;
    if (previous === undefined || !latestMessage || reduceMotion || !atBottomRef.current) return;
    if (previous !== (messages[messages.length - 2]?.id ?? null)) return;
    const bubble = document.getElementById('message-' + latestMessage.id)?.querySelector('.bubble');
    if(latestMessage.effect&&previous&&Date.now()-Date.parse(latestMessage.created_at)<10000)burst(bubble as HTMLElement,latestMessage.effect)
    bubble?.animate([
      { opacity: 0.3, transform: 'translateY(9px) scale(.98)' },
      { opacity: 1, transform: 'none' },
    ], { duration: 230, easing: 'cubic-bezier(.2,.8,.3,1)' });
  }, [latestMessage?.id, isLoadingMessages]);

  const latestIncoming = [...messages].reverse().find(m => !m.delivery_status && m.sender_id !== user?.id && !m.is_system);
  useEffect(() => {
    if (atBottomRef.current) messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
    void markVisibleRead();
  }, [latestMessage?.id, latestIncoming?.id, isLoadingMessages, connection]);

  useEffect(() => {
    const read = () => { void markVisibleRead(); };
    window.addEventListener('focus', read);
    document.addEventListener('visibilitychange', read);
    const timer = setInterval(read, 15000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', read);
      document.removeEventListener('visibilitychange', read);
    };
  }, [activeChatId, isLoadingMessages, user?.id]);

  useEffect(() => {
    const list = messageListRef.current;
    if (!list) return;
    const resize = new ResizeObserver(() => {
      if (atBottomRef.current && !showSearch && !messageTarget) list.scrollTop = list.scrollHeight;
    });
    resize.observe(list);
    return () => resize.disconnect();
  }, [activeChat?.id, showSearch, messageTarget, showSecure]);

  const loadPrevious = async () => {
    const list = messageListRef.current;
    if (!list || !activeChatId || !hasOlder[activeChatId] || useChatStore.getState().loadingOlder) return;
    const first = list.querySelector<HTMLElement>('[id^="message-"]');
    const oldTop = first?.getBoundingClientRect().top;
    atBottomRef.current = false;
    list.style.overflowAnchor = 'none';
    await fetchMessages(activeChatId, true);
    requestAnimationFrame(() => {
      if (!list.isConnected) return;
      if (first?.isConnected && oldTop !== undefined) list.scrollTop += first.getBoundingClientRect().top - oldTop;
      list.style.overflowAnchor = '';
    });
  };

  const handleMessageScroll = () => {
    const list = messageListRef.current;
    if (!list) return;
    atBottomRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    setAwayFromLatest(!atBottomRef.current);
    if (atBottomRef.current) void markVisibleRead();
    else if (list.scrollTop < 80 && !loadingOlder && !messageTarget && !showSearch) void loadPrevious();
  };

  const jumpToLatest = () => {
    atBottomRef.current = true;
    setAwayFromLatest(false);
    messagesEndRef.current?.scrollIntoView({ behavior: scrollBehavior });
  };

  // Pins outside the loaded history only need their own preview rows.
  useEffect(() => {
    setPinIndex(0);
    if (!activeChatId || !pinKey) { setPinRecords([]); return; }
    let current = true;
    void supabase.from('messages').select('*').eq('chat_id', activeChatId)
      .in('id', pinKey.split(',')).gt('expires_at', new Date().toISOString())
      .then(({ data, error }) => { if (current && !error) setPinRecords((data || []) as Message[]); });
    return () => { current = false; };
  }, [activeChatId, pinKey]);

  const selectMention = (username: string) => {
    const pos = cursorPosition;
    const start = mentionMatch ? pos - mentionMatch[1].length - 1 : pos;
    const value = inputContent.slice(0, start) + '@' + username + ' ' + inputContent.slice(pos);
    if (value.length > 100000) return;
    updateInput(value);
    const caret = start + username.length + 2;
    setCursorPosition(caret);
    requestAnimationFrame(() => { editor()?.focus(); editor()?.setSelectionRange(caret, caret); });
  };

  const openMention = useCallback(async (username: string) => {
    const member = mentionMembers.find(p => p.username.toLowerCase() === username) ||
      (activeChat?.other_user?.username.toLowerCase() === username ? activeChat.other_user : undefined);
    if (member && !member.is_hidden) { onOpenUserProfile?.(member); return; }
    if (!isSupabaseConfigured()) return;
    const { data, error } = await supabase.from('profiles').select('*').eq('username', username).maybeSingle();
    if (mountedRef.current && !error && data && !data.is_hidden) onOpenUserProfile?.(data);
  }, [mentionMembers, activeChat?.other_user, onOpenUserProfile]);

  const formatSelection = (marker: string) => {
    const input = editor();
    if (!input) return;
    const start = input.selectionStart, end = input.selectionEnd;
    const selected = inputContent.slice(start, end);
    const value = inputContent.slice(0, start) + marker + selected + marker + inputContent.slice(end);
    if (value.length > 100000) return;
    updateInput(value);
    requestAnimationFrame(() => {
      input.focus();
      input.setSelectionRange(start + marker.length, end + marker.length);
    });
  };

  // Process and compress chosen file (from input, paste, or drag & drop)
  const processSelectedFile = async (file: File) => {
    if (uploadingRef.current || !canPost) return;
    if (file.size > maxMB*1048576) {
      setUploadErrorMsg(`Максимальный размер вложения — ${maxMB} МБ.`);
      return;
    }
    const request = ++attachmentRequest.current;
    setUploadErrorMsg(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(null);
    setPreviewUrl(null);
    setCompressionInfo(null);

    if (['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setIsCompressing(true);
      try {
        const res: CompressResult = await compressImage(file, 1280, 0.8);
        if (!mountedRef.current || request !== attachmentRequest.current) {
          URL.revokeObjectURL(res.previewUrl);
          return;
        }
        setSelectedFile(res.file);
        setPreviewUrl(res.previewUrl);
        setCompressionInfo({
          originalKb: Math.round(res.originalSize / 1024),
          compressedKb: Math.round(res.compressedSize / 1024),
          reduction: res.reductionPercentage,
        });
      } catch {
        if (mountedRef.current && request === attachmentRequest.current) setUploadErrorMsg("Не удалось обработать изображение.");
      } finally {
        if (request === attachmentRequest.current) setIsCompressing(false);
      }
    } else {
      setIsCompressing(false);
      setSelectedFile(file);
      setPreviewUrl(URL.createObjectURL(file));
      setCompressionInfo(null);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    selectFiles(files);
  };

  const selectFiles = (files: File[]) => {
    if (!files.length || uploadingRef.current || !canPost) return;
    if (files.length > 10 || files.some(file => file.size > maxMB*1048576)) {
      setUploadErrorMsg(`Можно выбрать до 10 файлов по ${maxMB} МБ.`); return;
    }
    setExtraFiles(files.slice(1));
    void processSelectedFile(files[0]);
  };

  const handleClearAttachment = () => {
    attachmentRequest.current++;
    setIsCompressing(false);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setExtraFiles([]);
    setPreviewUrl(null);
    setCompressionInfo(null);
    setUploadErrorMsg(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Clipboard Paste support (Ctrl+V / Mobile Paste)
  const handlePaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;

    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          setExtraFiles([]);
          processSelectedFile(file);
          break;
        }
      }
    }
  };

  // Drag and Drop support
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (canPost && e.dataTransfer.types.includes('Files')) setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDraggingOver(false);
    selectFiles(Array.from(e.dataTransfer.files || []));
  };

  // Textarea auto-resize
  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    updateInput(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;

    // Throttled typing broadcast: at most once every 2.5s per user
    const now = Date.now();
    if (e.target.value && activeChatId && channelRef.current) {
      const lastSent = lastTypingSentRef.current;
      if (now - lastSent > 2500) {
        lastTypingSentRef.current = now;
        channelRef.current.send({
          type: 'broadcast',
          event: 'typing',
          payload: {
            chat_id: activeChatId,
            user_id: user?.id,
            display_name: profile?.display_name || profile?.username,
          },
        });
      }
    }
  };

  // Context Menu Actions
  const handleStartReply = useCallback((msg: Message, quote?: string) => {
    setReplyingMessage(msg);
    setReplyQuote(quote);
    setEditingMessage(null);
    editor()?.focus();
  }, []);

  const handleStartEdit = (msg: Message) => {
    setEditingMessage(msg);
    setReplyingMessage(null);
    setEditContent(msg.content || '');
    editor()?.focus();
  };

  // Selection Mode Actions
  const handleStartSelect = (msg: Message) => {
    setIsSelectMode(true);
    setSelectedMessageIds(new Set([msg.id]));
  };

  const handleToggleSelect = useCallback((messageId: string) => {
    setSelectedMessageIds((prev) => {
      const next = new Set(prev);
      if (next.has(messageId)) {
        next.delete(messageId);
      } else {
        next.add(messageId);
      }
      return next;
    });
  }, []);

  const openMedia = useCallback((url: string, type?: string | null, caption?: string | null, senderName?: string, createdAt?: string, fileName?: string | null, messageId?: string) => {
    setViewingMedia({ url, type, caption, senderName, createdAt, fileName, messageId });
  }, []);
  const openContextMenu = useCallback((position: { x: number; y: number }, message: Message) => {
    const selection = window.getSelection();
    const container = document.getElementById(`message-${message.id}`);
    const selected = selection?.toString().trim().slice(0, 500);
    const quote = selected && container?.contains(selection?.anchorNode || null) && container.contains(selection?.focusNode || null) && message.content?.includes(selected) ? selected : undefined;
    setContextMenu({ message, position, quote });
  }, []);

  const handleExitSelectMode = () => {
    setIsSelectMode(false);
    setSelectedMessageIds(new Set());
  };

  const handleSelectAll = () => {
    setSelectedMessageIds(new Set(messages.map((m) => m.id)));
  };

  const handleCopySelected = async () => {
    if (selectedMessageIds.size === 0) return;
    const selectedMsgs = messages
      .filter((m) => selectedMessageIds.has(m.id))
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

    const text = selectedMsgs
      .map((m) => {
        const sender = m.sender?.display_name || 'Пользователь';
        return `${sender}: ${m.content || (m.media_url ? '[Медиафайл]' : '')}`;
      })
      .join('\n\n');

    try {
      await navigator.clipboard.writeText(text);
      setSelectNotification('Скопировано!');
      setTimeout(() => setSelectNotification(null), 2500);
    } catch {
      // fallback
    }
  };

  const handleDeleteSelected = async () => {
    if (selectedMessageIds.size === 0) return;

    const deletableMsgs = messages.filter(
      (m) => selectedMessageIds.has(m.id) && (m.sender_id === user?.id || isOwnerOrMod)
    );

    if (deletableMsgs.length === 0) {
      alert(
        'У вас нет прав для удаления выбранных сообщений (можно удалять только свои сообщения, если вы не создатель/модератор).'
      );
      return;
    }

    const confirmText =
      deletableMsgs.length < selectedMessageIds.size
        ? `Вы можете удалить только ${deletableMsgs.length} из ${selectedMessageIds.size} выбранных сообщений (ваши сообщения). Удалить их?`
        : `Удалить выбранные сообщения (${deletableMsgs.length})?`;

    if (window.confirm(confirmText)) {
      const idsToDelete = deletableMsgs.map((m) => m.id);
      if (await deleteMessages(idsToDelete)) handleExitSelectMode();
    }
  };

  const handleSend = async (e?: React.FormEvent, silent = false) => {
    e?.preventDefault();
    if ((!inputContent.trim() && !selectedFile) || !activeChat || !canPost || !user ||
      uploadingRef.current || isCompressing) return;
    const chatId = activeChat.id;
    const content = inputContent.trim();
    if (!editingMessage && !canUseCustomEmoji(profile) && Array.from(content.matchAll(customEmojiPattern)).some(match => getCustomEmoji(match[0]))) {
      setUploadErrorMsg('Кастомные эмодзи доступны подписчикам V++.');
      return;
    }
    const draft = useChatStore.getState().drafts[chatId];
    uploadingRef.current = true;
    setIsUploading(true);
    setUploadErrorMsg(null);
    try {
      if (editingMessage) {
        if (!content) return;
        await secure.send({text:content,edit:editingMessage.id});
        if (mountedRef.current) {
          setEditingMessage(null);
          setEditContent('');
        }
        return;
      }
      const files = selectedFile ? [selectedFile,...extraFiles] : [undefined];
      const album=files.length>1?crypto.randomUUID():undefined
      const abort=new AbortController()
      controller.current=abort
      for (let index=0;index<files.length;index++){
        const label=(index+1)+' / '+files.length+' · '
        if(selectedFile)setTransfer(label+'Шифрование…')
        abort.signal.throwIfAborted()
        await secure.send({text:index===0?content:'',file:files[index],silent,album,topic:topic||undefined,
          transfer:selectedFile?{signal:abort.signal,progress:n=>setTransfer(label+n+'%')}:undefined,
          reply:index===0?replyingMessage?.id:undefined,quote:index===0&&replyingMessage?replyQuote:undefined});
        if(index===0&&files.length>1&&mountedRef.current){
          if(useChatStore.getState().drafts[chatId]===draft)setDraft(chatId,'')
          setReplyingMessage(null)
        }
        if(files[index+1]&&mountedRef.current){
          setSelectedFile(files[index+1]!)
          setExtraFiles(files.slice(index+2) as File[])
          setPreviewUrl(URL.createObjectURL(files[index+1]!))
          setCompressionInfo(null)
        }
      }
      if (sendSoundEnabled&&navigator.onLine) soundEffects.playSent();
      if (useChatStore.getState().drafts[chatId] === draft) setDraft(chatId, '');
      if (mountedRef.current) {
        setReplyingMessage(null);
        handleClearAttachment();
        if (textareaRef.current) textareaRef.current.style.height = 'auto';
        atBottomRef.current = true;
        messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
      }
    } catch (error) {
      if (mountedRef.current) setUploadErrorMsg(controller.current?.signal.aborted?'Загрузка отменена':error instanceof Error?error.message:'Не удалось отправить сообщение.');
    } finally {
      uploadingRef.current = false;
      controller.current=undefined
      if (mountedRef.current){setTransfer('');setIsUploading(false)}
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && showEmojiPicker) { setShowEmojiPicker(false); return; }
    if (sendOnEnter) {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        handleSend();
      }
    } else {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
        e.preventDefault();
        handleSend();
      }
    }
  };

  // 2. EMPTY STATE WHEN NO CHAT IS SELECTED
  if (!activeChat) {
    return (
      <div className="chat-wallpaper flex-1 grid place-items-center text-center p-6 relative">
        <button onClick={onBack} className="chat-back md:hidden absolute top-4 left-4 p-2" title="Вернуться к чатам">
          <ArrowLeft />
        </button>
        <div>
          <Logo size={42} />
          <p className="mt-4 text-[var(--secondary)]">Выберите чат или начните новый</p>
        </div>
      </div>
    );
  }

  const chatTitle =
    activeChat.type === 'direct' && activeChat.other_user
      ? activeChat.other_user.display_name
      : activeChat.title || 'Чат';

  const chatAvatar =
    activeChat.type === 'direct' && activeChat.other_user
      ? activeChat.other_user.avatar_url
      : activeChat.avatar_url;

  if (showSecure) return <Suspense fallback={<div className="flex-1 grid place-items-center text-secondary">Загрузка защищённой переписки…</div>}><SecureChat user={user!.id} own={secure.key} members={secure.members} onClose={() => {setShowSecure(false);secure.refresh()}} /></Suspense>;

  const isOwnerOrMod =
    profile?.role === 'owner' ||
    profile?.role === 'moderator' || (activeChat.type === 'channel' && canPost);

  const plural = new Intl.PluralRules('ru').select(groupMemberCount ?? 0);
  const memberLabel = activeChat.type === 'channel'
    ? (plural === 'one' ? 'подписчик' : plural === 'few' ? 'подписчика' : 'подписчиков')
    : (plural === 'one' ? 'участник' : plural === 'few' ? 'участника' : 'участников');

  const selectedMedia=viewingMedia?messages.find(m=>m.id===viewingMedia.messageId):undefined
  const album=selectedMedia?.album_id?messages.filter(m=>m.album_id===selectedMedia.album_id&&m.sender_id===selectedMedia.sender_id):undefined
  const photos = viewingMedia ? (album??messages).filter(message => message.media_type === 'image' && (message.media_url || message.gif) && Date.parse(message.expires_at) > Date.now()) : [];
  const photoIndex = photos.findIndex(message => message.id === viewingMedia?.messageId);
  const openPhoto = async (index: number) => {
    const message = photos[index];
    if (!message || !viewingMedia) return;
    const sourceId = viewingMedia.messageId;
    const url = await resolveMediaUrl(message.media_url || message.gif?.url, message.expires_at);
    if (!url || !mountedRef.current) return;
    setViewingMedia(current => current?.messageId === sourceId ? {
      url, type: message.media_type, caption: message.content, senderName: message.sender?.display_name,
      createdAt: message.created_at, fileName: message.gif ? `${message.gif.title}.gif` : message.media_name, messageId: message.id,
    } : current);
  };

  return (
    <main
      onTouchStart={e => {
        const point = e.touches[0];
        backGesture.current = e.touches.length === 1 && point.clientX < 22 &&
          window.matchMedia('(max-width: 767px), (max-width: 1024px) and (max-height: 520px)').matches
          ? { x: point.clientX, y: point.clientY } : null;
      }}
      onTouchEnd={e => {
        const start = backGesture.current;
        backGesture.current = null;
        const point = e.changedTouches[0];
        if (start && point.clientX - start.x > 85 && Math.abs(point.clientY - start.y) < 55 && !contextMenu && !isSelectMode) onBack();
      }}
      onTouchCancel={() => { backGesture.current = null; }}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      data-bubbles={premium?extra.bubble:'round'}
      style={premium&&extra.wall?{backgroundImage:'url("'+extra.wall+'")',backgroundSize:'cover',backgroundPosition:'center'}:undefined}
      className="conversation flex-1 min-w-0 flex flex-col h-full chat-wallpaper overflow-hidden relative"
    >
      {/* DRAG & DROP OVERLAY */}
      {isDraggingOver && (
        <div className="absolute inset-0 z-40 bg-[#FF7A00]/20 backdrop-blur-xs border-3 border-dashed border-[#FF7A00] flex flex-col items-center justify-center p-6 text-center select-none pointer-events-none">
          <div className="w-16 h-16 rounded-3xl bg-[#FF7A00] text-white flex items-center justify-center shadow-xl animate-bounce mb-3">
            <UploadCloud className="w-8 h-8" />
          </div>
          <h3 className="font-extrabold text-base text-white drop-shadow">
            Отпустите файл для отправки
          </h3>
          <p className="text-xs text-zinc-200 mt-1">
            Максимальный размер {maxMB} МБ
          </p>
        </div>
      )}

      {/* 1. CHAT HEADER (MOBILE ADAPTED) */}
      <header className="conversation-header">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
          {/* Mobile Back Button (Touch target min 42px) */}
          <button
            onClick={onBack}
            className="chat-back md:hidden w-11 h-11 -ml-1 flex items-center justify-center rounded-xl text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#25252E] active:scale-95 transition-all"
            title="Назад к чатам"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>

          {/* Clickable Header Info (Opens Profile or Group Modal) */}
          <div className={`relative isolate flex items-center text-left gap-2.5 sm:gap-3 min-w-0 p-1 rounded-xl flex-1 ${activeChat.is_saved ? '' : 'hover:bg-[var(--hover)]'}`}>
          <button type="button" disabled={activeChat.is_saved}
            onClick={() => {
              if (activeChat.type === 'direct' && activeChat.other_user) {
                onOpenUserProfile?.(activeChat.other_user);
              } else if (activeChat.type === 'group' || activeChat.type === 'channel') {
                onOpenGroupProfile?.(activeChat);
              }
            }}
            className="absolute inset-0 z-10 rounded-xl"
            aria-label={`Открыть информацию о чате ${chatTitle}`}
            title={activeChat.is_saved ? undefined : "Открыть информацию"}
          />
            <Avatar
              profile={activeChat.other_user} name={chatTitle}
              src={chatAvatar}
              size="md"
              isOnline={
                activeChat.type === 'direct' && activeChat.other_user
                  ? isUserOnline(activeChat.other_user, profile)
                  : false
              }
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 overflow-hidden">
                <h3 data-tone={look(activeChat.other_user).tone} className="font-semibold text-[16px] text-zinc-900 dark:text-zinc-100 truncate">
                  {chatTitle}
                </h3>
                {activeChat.type === 'direct' && activeChat.other_user && (
                  <><PlusStatus profile={activeChat.other_user}/><span className="hidden md:flex min-w-0"><UserBadges variant={look(activeChat.other_user).badge}
                    role={activeChat.other_user.role}
                    username={activeChat.other_user.username}
                    isVerified={activeChat.other_user.is_verified}
                    hasVozduxPlus={activeChat.other_user.has_vozdux_plus}
                    isHidden={activeChat.other_user.is_hidden}
                    customTitle={activeChat.other_user.custom_title}
                  /></span>
                  {(activeChat.other_user.is_verified||activeChat.other_user.role==='owner')&&<span className="md:hidden shrink-0"><VerifiedBadge size={14}/></span>}</>
                )}
              </div>
              <div className="flex items-center gap-1 min-w-0">
              <p className="text-[13px] text-[var(--secondary)] truncate">
                {activeChat.is_saved ? "Личные заметки · 14 дней" : activeChat.type === 'direct' && activeChat.other_user ? (
                  isUserOnline(activeChat.other_user, profile) ? (
                    <span className="text-emerald-500 font-semibold">в сети</span>
                  ) : (
                    formatLastSeen(getLastSeen(activeChat.other_user))
                  )
                ) : (
                  groupMemberCount === null ? (activeChat.type === 'channel' ? 'Канал' : 'Группа') : `${groupMemberCount} ${memberLabel}`
                )}
              </p>
              {activeChat.type==='direct'&&activeChat.other_user&&<div className="flex md:hidden items-center gap-1 shrink-0">
                <RoleBadge role={activeChat.other_user.role} className="!bg-transparent !p-0 !gap-0"/>
                {(activeChat.other_user.has_vozdux_plus||activeChat.other_user.role==='owner')&&<VozduxPlusBadge variant={look(activeChat.other_user).badge} size={15}/>}
              </div>}
              </div>
            </div>
          </div>
        </div>
        <button type="button" title="Защищённая переписка" aria-label="Защищённая переписка" onClick={() => setShowSecure(true)} className="w-10 h-11 shrink-0 rounded-xl hidden md:grid place-items-center text-accent hover:bg-hover"><Lock className="w-5 h-5" /></button>
        <button type="button" title="Фото, файлы и ссылки" aria-label="Фото, файлы и ссылки" onClick={() => setShowAttachments(true)} className="w-11 h-11 shrink-0 rounded-xl hidden md:grid place-items-center text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5">
          <Images className="w-5 h-5" />
        </button>
        <button type="button" title="Поиск в этом чате" aria-label="Поиск в этом чате" aria-expanded={showSearch}
          onClick={() => setShowSearch(true)}
          className={"w-11 h-11 shrink-0 rounded-xl grid place-items-center transition-colors " + (showSearch ? "bg-orange-500/10 text-orange-500" : "text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-white/5")}>
          <Search className="w-5 h-5" />
        </button>
        <button className="md:hidden w-11 h-11 grid place-items-center shrink-0" type="button" aria-label="Действия чата" aria-expanded={toolsOpen} onClick={()=>setToolsOpen(v=>!v)}><MoreVertical size={20}/></button>
      </header>
      {toolsOpen&&<div className="fixed inset-0 z-[85] md:hidden" onClick={()=>setToolsOpen(false)}>
        <div className="absolute right-3 top-[calc(env(safe-area-inset-top)+58px)] rounded-xl border border-line shadow-xl p-1 bg-surface text-ink text-sm">
          <button type="button" className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-hover" onClick={openSecure}><Lock size={18}/>Сквозное шифрование</button>
          <button type="button" className="w-full flex items-center gap-3 p-3 rounded-lg hover:bg-hover" onClick={()=>setShowAttachments(true)}><Images size={18}/>Фото, файлы и ссылки</button>
        </div>
      </div>}
      {showSearch && <MessageSearchModal chatId={activeChat.id} attachments={false} onClose={() => setShowSearch(false)} />}
      {showScheduled && <Suspense fallback={null}><ScheduledMessages topic={topic||undefined} restore={activeChat.type==='channel'&&!editingMessage?text=>setDraft(activeChat.id,text):undefined} chatId={activeChat.id} content={inputContent} canSchedule={canPost && Boolean(inputContent.trim()) && !selectedFile && !editingMessage && !replyingMessage} canSendSilent={canPost && Boolean(inputContent.trim() || selectedFile) && !editingMessage} onClose={() => setShowScheduled(false)} onScheduled={() => { if (useChatStore.getState().drafts[activeChat.id] === inputContent) setDraft(activeChat.id, ''); }} onSilent={() => { setShowScheduled(false); void handleSend(undefined, true); }} /></Suspense>}

      {connection !== "online" && (
        <div className="px-3 py-1 text-center text-[13px] bg-orange-500/10 text-orange-500">
          {connection === "offline" ? "Нет подключения · текстовые сообщения в очереди" : "Подключение…"}
        </div>
      )}

      {/* PINNED MESSAGE BANNER */}
      {pinnedMessage && (
        <div className="pinned-banner px-4 py-2 bg-[#FF7A00]/10 border-b border-[#FF7A00]/20 flex items-center justify-between text-xs text-zinc-700 dark:text-zinc-200 z-10">
          <button type="button" onClick={() => jumpToMessage(pinnedMessage.id)} title="Перейти к закреплённому сообщению" className="flex items-center gap-2 min-w-0 text-left">
            <Pin className="w-3.5 h-3.5 text-[#FF7A00] flex-shrink-0" />
            <div className="min-w-0 truncate">
              <span className="font-semibold text-accent mr-1.5">Закреплено {pinnedMessages.length > 1 ? `${pinIndex % pinnedMessages.length + 1}/${pinnedMessages.length}` : ''}</span>
              <span className="text-zinc-700 dark:text-zinc-300">
                {messagePreview(pinnedMessage.content) || (pinnedMessage.gif ? `GIF · ${pinnedMessage.gif.title}` : pinnedMessage.media_url ? 'Фото' : 'Сообщение')}
              </span>
            </div>
          </button>
          {pinnedMessages.length > 1 && <button type="button" className="tool" aria-label="Все закреплённые сообщения" title="Все закреплённые сообщения" onClick={() => setShowPins(true)}><ChevronDown size={17} /></button>}
          {canPin && <button
            type="button" onClick={() => void setPinnedMessageDb(activeChat.id, pinnedMessage.id, false)}
            className="p-1 rounded text-zinc-400 hover:text-white transition-colors"
            title="Открепить"
          >
            <X className="w-3.5 h-3.5" />
          </button>}
        </div>
      )}

      {showPins && <div className="mobile-sheet fixed inset-0 z-50 bg-black/50 grid place-items-center p-3" onClick={() => setShowPins(false)}>
        <section role="dialog" aria-label="Закреплённые сообщения" className="pin-list bg-surface rounded-2xl w-full max-w-md p-3 max-h-[80dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
          <header className="flex items-center justify-between px-2"><h2 className="font-semibold">Закреплённые сообщения</h2><button type="button" className="tool" aria-label="Закрыть" onClick={() => setShowPins(false)}><X /></button></header>
          {pinnedMessages.map((message, index) => <div className="flex items-center border-b border-line" key={message.id}>
            <button type="button" className="flex-1 min-w-0 p-3 text-left truncate text-sm" onClick={() => { setPinIndex(index); setShowPins(false); jumpToMessage(message.id); }}>
              {messagePreview(message.content) || message.media_name || 'Вложение'}
            </button>
            {canPin && <button type="button" className="tool" aria-label="Открепить сообщение" onClick={() => void setPinnedMessageDb(activeChat.id, message.id, false)}><X size={17} /></button>}
          </div>)}
        </section>
      </div>}
      {activeChat.type==='group'&&<div className="vx-strip">
<button aria-pressed={!topic} onClick={()=>chooseTopic('')}>Все</button>
{Array.from(new Set([...topics,...(topic?[topic]:[])])).map(t=><button key={t} aria-pressed={topic===t} onClick={()=>chooseTopic(t)}>#{t}</button>)}
{topicForm?<form className="flex gap-2" onSubmit={e=>{e.preventDefault();const v=String(new FormData(e.currentTarget).get('topic')).trim();if(v)chooseTopic(v);showTopics(false)}}><input autoFocus className="bg-field rounded-lg px-2 w-36" name="topic" placeholder="Название темы" maxLength={48}/><button>Выбрать</button><button type="button" onClick={()=>showTopics(false)}>Отмена</button></form>:<button onClick={()=>showTopics(true)}>+ Тема</button>}
</div>}
      {/* 2. MESSAGES STREAM */}
      <div className="relative flex-1 min-h-0">
      <div ref={messageListRef} onScroll={handleMessageScroll} className="h-full overflow-y-auto p-2 sm:p-4 overscroll-contain scrollbar-gutter-stable">
        <div className="thread mx-auto min-h-full flex flex-col">
        {hasOlder[activeChat.id] && !isLoadingMessages && <button type="button" className="history-more" onClick={() => void loadPrevious()} disabled={loadingOlder}>{loadingOlder ? "Загрузка…" : "Загрузить предыдущие сообщения"}</button>}
        {isLoadingMessages || (secure.decrypting&&!messages.length) ? (
          <div className="flex-1 flex items-center justify-center text-sm text-zinc-500 dark:text-zinc-400">
            <span className="w-5 h-5 border-2 border-[#FF7A00] border-t-transparent rounded-full animate-spin mr-2" />
            Загрузка сообщений...
          </div>
        ) : messages.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center text-zinc-500 dark:text-zinc-400 text-sm text-center p-6 select-none">
            <Logo size={40} variant="icon-only" className="mb-3" />
            <p className="font-semibold text-zinc-700 dark:text-zinc-300">Сообщений пока нет</p>
            <p className="text-[13px] text-zinc-500 mt-1 max-w-xs">
              Напишите сообщение или прикрепите файл. История хранится 14 дней.
            </p>
          </div>
        ) : (
          groups.map(({items,start}) => {
            const msg=items[0],previous=messages[start-1]
            const grid=items.length>1&&!isSelectMode&&items.every(m=>m.media_type==='image')
            const sameDay = (a: Message, b: Message) => new Date(a.created_at).toDateString() === new Date(b.created_at).toDateString();
            const sameGroup = (a: Message, b: Message) => !a.is_system && !b.is_system && a.sender_id === b.sender_id && sameDay(a,b) && Math.abs(Date.parse(a.created_at)-Date.parse(b.created_at)) < 300000;
            return (
              <React.Fragment key={msg.id}>
                {(!previous || !sameDay(previous,msg)) && <div className="flex justify-center py-3"><span className="day-label">{formatMessageDay(msg.created_at)}</span></div>}
                {items.length>1&&<p className={'text-xs text-secondary px-4 mt-2 mb-1 '+(msg.sender_id===user?.id?'text-right':'')}>Альбом · {items.length}</p>}
                <div className={grid?'photo-grid '+(msg.sender_id===user?.id?'ml-auto':'mr-auto'):'contents'}>
                {items.map((msg,i)=>{
                  const previous=messages[start+i-1],next=messages[start+i+1]
                  return <HistoryRow key={msg.id} windowed={messages.length>90&&highlightedMessageId!==msg.id} id={"message-" + msg.id} className={(previous && sameGroup(previous,msg) ? "my-0.5" : "mt-2") + (highlightedMessageId === msg.id ? " bg-orange-500/15 ring-1 ring-orange-500/40 rounded-xl" : "")}>
            {!topic&&msg.topic&&msg.topic!==previous?.topic&&<button className="text-accent text-xs p-2" onClick={()=>chooseTopic(msg.topic!)}>#{msg.topic}</button>}
            <MessageBubble
              showSender={activeChat.type !== "direct" && (!previous || !sameGroup(previous,msg))}
              groupedWithNext={Boolean(next && sameGroup(msg,next))}
              message={msg}
              currentUserId={user?.id}
              isSelectMode={isSelectMode}
              isSelected={selectedMessageIds.has(msg.id)}
              ownUsername={profile?.username}
              onMention={openMention}
              onToggleSelect={handleToggleSelect}
              onDelete={deleteMessage}
              onRetry={retryMessage}
              isRead={activeChat.is_saved || Boolean(othersReadAt && new Date(msg.created_at) <= new Date(othersReadAt))}
              onToggleReaction={stableReaction}
              onJumpToMessage={jumpToMessage}
              onOpenUserProfile={stableProfile}
              onOpenMedia={openMedia}
              onSwipeReply={canPost ? handleStartReply : undefined}
              onOpenContextMenu={openContextMenu}
              onOpenSecure={openSecure}
            />
            {activeChat.type==='channel'&&!msg.is_system&&(!msg.is_secure||msg.decrypted)&&<button className="text-xs text-accent flex items-center gap-1 px-4 py-2" onClick={()=>setCommentsMessage(msg.id)}><MessageCircle size={15}/>Комментарии · {msg.comments?.length||0}</button>}
                </HistoryRow>
                })}
                </div>
              </React.Fragment>
            );
          })
        )}

        {/* Typing indicator */}
        {Object.keys(typingUsers).length > 0 && (
          <div className="flex items-center gap-2 px-3 sm:px-4 py-1 text-[13px] text-zinc-500 dark:text-zinc-400">
            <span className="flex gap-0.5">
              <span className="w-1 h-1 rounded-full bg-zinc-400 animate-bounce [animation-delay:0ms]" />
              <span className="w-1 h-1 rounded-full bg-zinc-400 animate-bounce [animation-delay:150ms]" />
              <span className="w-1 h-1 rounded-full bg-zinc-400 animate-bounce [animation-delay:300ms]" />
            </span>
            <span className="truncate">
              {Object.values(typingUsers).slice(0, 2).join(', ')}
              {Object.keys(typingUsers).length > 2 ? ' и другие' : ''} печатает…
            </span>
          </div>
        )}

        <div ref={messagesEndRef} />
        </div>
      </div>
      {awayFromLatest && <button type="button" onClick={jumpToLatest} title="К последнему сообщению" aria-label="К последнему сообщению" className="absolute bottom-4 right-4 z-20 w-12 h-12 grid place-items-center rounded-full bg-white dark:bg-[#25252E] border border-orange-200 dark:border-orange-500/30 shadow-lg text-[#FF7A00] hover:bg-orange-50 dark:hover:bg-orange-500/10 active:scale-95 transition-all"><ArrowDown className="w-5 h-5" /></button>}
      </div>

      {/* 3. ATTACHMENT UPLOAD ERROR BANNER */}
      {canPost && activeChatId && draftConflicts[activeChatId] && (
        <div className="px-4 py-3 border-t border-orange-500/25 bg-orange-500/10 text-xs text-zinc-700 dark:text-zinc-200">
          <p className="font-semibold">Черновик изменён на другом устройстве</p>
          <p className="mt-1 truncate text-zinc-500 dark:text-zinc-400">{draftConflicts[activeChatId].content || 'Черновик очищен на другом устройстве'}</p>
          <div className="flex flex-wrap gap-2 mt-2">
            <button type="button" onClick={() => resolveDraftConflict(activeChatId, true)} className="px-3 py-1.5 rounded-lg bg-orange-500 text-white font-semibold">Оставить мой</button>
            <button type="button" onClick={() => resolveDraftConflict(activeChatId, false)} className="px-3 py-1.5 rounded-lg border border-orange-500/40 text-orange-500 font-semibold">Взять новый</button>
          </div>
        </div>
      )}
      <PendingBar user={user?.id||''} chat={activeChat.id}/>
      {transfer&&<div className="vx-strip" role="status"><span>{transfer}</span><button onClick={()=>controller.current?.abort()}>Отменить</button></div>}
      {oneHand&&<div className="vx-strip md:!hidden justify-around"><button onClick={onBack}>Чаты</button><button onClick={()=>setShowSearch(true)}>Поиск</button><button onClick={()=>setShowAttachments(true)}>Медиа</button><button onClick={openSecure}>Ключи</button></div>}
      {secure.issue && <button className="bg-field text-accent text-sm px-3 py-2" onClick={openSecure}>{secure.issue}</button>}
      {(uploadErrorMsg || chatError) && (
        <div className="px-4 py-2.5 bg-rose-500/15 border-t border-rose-500/30 flex items-center justify-between text-xs text-rose-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0" />
            <span>{uploadErrorMsg || chatError}</span>
          </div>
          <button
            onClick={() => { setUploadErrorMsg(null); clearError(); }}
            className="p-1 rounded text-rose-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 4. ATTACHMENT PREVIEW DRAWER */}
      {canPost && (previewUrl || isCompressing) && (
        <div className="px-3 sm:px-4 py-2.5 bg-white/95 dark:bg-[#18181C]/95 border-t border-[#E4E4E7] dark:border-[#26262F] flex items-center justify-between backdrop-blur-xs">
          {isCompressing ? (
            <div className="flex items-center gap-2.5 text-xs text-orange-500 font-semibold py-1">
              <span className="w-4 h-4 border-2 border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
              <span>Сжатие через Canvas WebP (до 1280px)...</span>
            </div>
          ) : (
            <div className="flex items-center gap-3 min-w-0">
              {selectedFile && /^image\/(jpeg|png|webp|gif|avif|bmp)$/.test(selectedFile.type) ? <img
                src={previewUrl!}
                alt="Preview"
                className="w-12 h-12 object-cover rounded-xl border border-orange-400 shadow-xs flex-shrink-0"
              /> : <FileText className="w-12 h-12 text-orange-500 shrink-0 p-2 bg-orange-500/10 rounded-xl" />}
              <div className="min-w-0">
                <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 block truncate">
                  {extraFiles.length ? `${extraFiles.length + 1} вложений` : selectedFile?.name || 'Фото готово к отправке'}
                </span>
                {!compressionInfo && selectedFile && <span className="text-[13px] text-zinc-400">{formatFileSize(selectedFile.size)}</span>}
                {compressionInfo && (
                  <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                    <span className="text-[10px] font-bold text-emerald-500 bg-emerald-500/10 px-1.5 py-0.5 rounded border border-emerald-500/20">
                      ⚡ {compressionInfo.compressedKb} КБ (-{compressionInfo.reduction}%)
                    </span>
                    <span className="text-[10px] text-zinc-400">
                      было {compressionInfo.originalKb} КБ
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
          <button
            onClick={()=>isUploading?controller.current?.abort():handleClearAttachment()}
            className="p-1.5 rounded-full text-zinc-400 hover:text-rose-500 transition-colors ml-2"
            title="Отменить вложение"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 5. REPLY BAR (TELEGRAM QUOTE BANNER) */}
      {canPost && replyingMessage && (
        <div className="slide-in px-4 py-2 bg-zinc-100 dark:bg-[#1E1E26] border-t border-[#E4E4E7] dark:border-[#26262F] flex items-center justify-between text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <CornerUpLeft className="w-4 h-4 text-[#FF7A00] flex-shrink-0" />
            <div className="min-w-0 truncate">
              <span className="font-bold text-[#FF8A1C] block truncate">
                Ответ {replyingMessage.sender?.display_name || 'пользователю'}:
              </span>
              <span className="text-zinc-400 truncate block text-[13px]">
                {messagePreview(replyQuote || replyingMessage.content) || (replyingMessage.gif ? `GIF · ${replyingMessage.gif.title}` : 'Медиафайл')}
              </span>
            </div>
          </div>
          <button
            onClick={() => setReplyingMessage(null)}
            type="button"
            title="Отменить ответ"
            aria-label="Отменить ответ"
            className="p-1 rounded text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 6. EDITING BAR */}
      {canPost && editingMessage && (
        <div className="slide-in px-4 py-2 bg-field border-t border-line flex items-center justify-between text-sm text-accent">
          <div className="flex items-center gap-2.5 min-w-0">
            <Pencil className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <div className="min-w-0 truncate">
              <span className="font-bold block">Редактирование сообщения</span>
              <span className="text-[13px] text-secondary truncate block">
                {editingMessage.content}
              </span>
            </div>
          </div>
          <button
            onClick={() => {
              setEditingMessage(null);
              setEditContent('');
            }}
            className="p-1 rounded text-amber-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* 7. EMOJI PICKER POPUP (MOBILE ADAPTED) */}
      {showEmojiPicker && canPost && !isSelectMode && (
        <div className="emoji-panel pop-in absolute bottom-16 left-3 right-3 sm:left-auto sm:right-20 bg-surface rounded-2xl shadow-xl z-30 w-auto sm:w-[350px]">
          <Suspense fallback={<div className="p-4 text-sm text-secondary">Загрузка эмодзи…</div>}>
            <EmojiPicker onGifSelect={!editingMessage && !isUploading && !isCompressing ? async gif => {
              try {await secure.send({text:'',gif,topic:topic||undefined,reply:replyingMessage?.id,quote:replyingMessage?replyQuote:undefined})}
              catch(error){setUploadErrorMsg(error instanceof Error?error.message:'Не удалось отправить GIF.');return}
              setShowEmojiPicker(false);
              setReplyingMessage(null);
              if (sendSoundEnabled) soundEffects.playSent();
              atBottomRef.current = true;
              messagesEndRef.current?.scrollIntoView({ behavior: 'instant' });
            } : undefined} onSelect={emoji => {
              const start = editor()?.selectionStart ?? cursorPosition;
              const end = editor()?.selectionEnd ?? start;
              const text = inputContent.slice(0, start) + emoji + inputContent.slice(end);
              if (text.length > 100000) return;
              updateInput(text);
              const caret = start + emoji.length;
              setCursorPosition(caret);
              requestAnimationFrame(() => { editor()?.focus(); editor()?.setSelectionRange(caret, caret); });
            }} />
          </Suspense>
        </div>
      )}

      {/* 8. BOTTOM ACTION BAR: SELECTION BAR (TELEGRAM STYLE) OR NORMAL INPUT BAR */}
      {isSelectMode ? (
        <footer className="selection-bar p-2.5 sm:p-3 bg-white dark:bg-[#18181C] border-t border-[#E4E4E7] dark:border-[#26262F] pb-[calc(0.5rem+env(safe-area-inset-bottom,0px))] shadow-xl select-none">
          <div className="max-w-4xl mx-auto flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
              <button
                onClick={handleExitSelectMode}
                className="p-2 rounded-xl text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-100 hover:bg-zinc-100 dark:hover:bg-[#25252E] active:scale-95 transition-all cursor-pointer"
                title="Отменить выбор (Esc)"
              >
                <X className="w-5 h-5" />
              </button>
              <div className="selection-count flex items-center gap-2 min-w-0">
                <span className="font-bold text-sm text-zinc-900 dark:text-zinc-100 truncate">
                  Выбрано: {selectedMessageIds.size}
                </span>
                <button
                  onClick={
                    selectedMessageIds.size === messages.length
                      ? () => setSelectedMessageIds(new Set())
                      : handleSelectAll
                  }
                  className="text-xs text-[#FF7A00] hover:underline font-semibold ml-1 cursor-pointer whitespace-nowrap"
                >
                  {selectedMessageIds.size === messages.length ? 'Снять всё' : 'Выбрать все'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-shrink-0">
              {selectNotification && (
                <span className="text-[13px] font-bold text-emerald-500 bg-emerald-500/10 px-2 py-1 rounded-lg border border-emerald-500/20">
                  {selectNotification}
                </span>
              )}
              <button
                onClick={handleCopySelected}
                disabled={selectedMessageIds.size === 0}
                className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-zinc-100 dark:bg-[#25252E] text-zinc-700 dark:text-zinc-200 hover:bg-zinc-200 dark:hover:bg-[#30303B] active:scale-95 disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
                title="Копировать текст выбранных сообщений"
              >
                <Copy className="w-4 h-4 text-[#FF7A00]" />
                <span className="hidden sm:inline">Копировать</span>
              </button>

              <button type="button"
                onClick={() => setForwardingMessages(forwardableSelection)}
                disabled={!forwardableSelection.length || forwardableSelection.length !== selectedMessageIds.size || forwardableSelection.length > 50}
                title={forwardableSelection.length > 50 ? 'Можно переслать до 50 сообщений за раз' : 'Переслать выбранные сообщения'}
                aria-label="Переслать выбранные сообщения"
                className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-orange-500/10 text-orange-500 hover:bg-orange-500/20 disabled:opacity-40">
                <CornerUpRight className="w-4 h-4" /><span className="hidden sm:inline">Переслать</span>
              </button>

              <button
                onClick={handleDeleteSelected}
                disabled={selectedMessageIds.size === 0}
                className="px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-rose-500/15 text-rose-500 dark:text-rose-400 hover:bg-rose-500/25 active:scale-95 disabled:opacity-40 disabled:pointer-events-none transition-all cursor-pointer"
                title="Удалить выбранные сообщения"
              >
                <Trash2 className="w-4 h-4" />
                <span className="hidden sm:inline">
                  Удалить{selectedMessageIds.size > 0 ? ` (${selectedMessageIds.size})` : ''}
                </span>
              </button>
            </div>
          </div>
        </footer>
      ) : !canPost ? (
        <footer className="p-4 text-center bg-white dark:bg-[#18181C] border-t border-zinc-500/15 text-zinc-500 dark:text-zinc-400 text-xs flex items-center justify-center gap-2">
          <Megaphone className="w-4 h-4 text-orange-500" /> Писать могут только администраторы
        </footer>
      ) : (
        <footer className="composer">

          {mentionSuggestions.length > 0 && <div className="composer-options slide-in">
            {mentionSuggestions.map(member => <button type="button" className="mention-option" key={member.id}
              onMouseDown={e => e.preventDefault()} onClick={() => selectMention(member.username)}>
              <Avatar name={member.display_name} src={member.avatar_url} size="sm" />
              <span className="truncate">{member.display_name}</span><span className="text-secondary truncate">@{member.username}</span>
            </button>)}
          </div>}
          {showFormatting && <div className="format-toolbar slide-in">
            <button type="button" className="tool" title="Создать опрос" aria-label="Создать опрос" onClick={() => setPollOpen(true)}><ChartNoAxesColumn size={20} /></button>
            <button type="button" className="tool" title="Отложенные сообщения" aria-label="Отложенные сообщения" onClick={() => setShowScheduled(true)}><CalendarClock size={19} /></button>
            {[[Bold, '**', 'Жирный'], [Italic, '__', 'Курсив'], [Strikethrough, '~~', 'Зачёркнутый'], [Code, '`', 'Код'], [EyeOff, '||', 'Спойлер']].map(([Icon, marker, label]) => {
              const Glyph = Icon as typeof Bold;
              return <button type="button" key={String(marker)} className="tool" title={String(label)} aria-label={String(label)}
                onMouseDown={e => e.preventDefault()} onClick={() => formatSelection(String(marker))}><Glyph size={19} /></button>;
            })}
          </div>}
          <div className="composer-line">
            <input
              type="file"
              multiple
              ref={fileInputRef}
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="tool"
              title="Прикрепить файл"
            >
              <Paperclip className="w-5 h-5" />
            </button>

            {/* Text input with Paste support and Auto-resize */}
            <div className="flex-1 min-w-0 flex items-end gap-1">
              {hasEmoji ? <EmojiInput ref={richRef} value={inputContent} disabled={isUploading}
                onPaste={handlePaste} onKeyDown={handleKeyDown} onChange={(value, cursor) => {
                  setCursorPosition(cursor);
                  updateInput(value);
                  if (!Array.from(value.matchAll(customEmojiPattern)).some(match => getCustomEmoji(match[0]))) {
                    requestAnimationFrame(() => { editor()?.focus(); editor()?.setSelectionRange(cursor, cursor); });
                  }
                }} /> : <textarea
                ref={textareaRef}
                rows={1}
                maxLength={100000}
                value={inputContent}
                disabled={isUploading}
                onChange={e => { setCursorPosition(e.target.selectionStart); handleTextareaChange(e); }}
                onSelect={e => setCursorPosition(e.currentTarget.selectionStart)}
                onPaste={handlePaste}
                onKeyDown={handleKeyDown}
                placeholder={
                  editingMessage
                    ? 'Измените текст сообщения...'
                    : selectedFile
                    ? 'Добавьте подпись к файлу...'
                    : 'Сообщение…'
                }
                aria-label="Сообщение"
                className="flex-1 min-w-0 bg-transparent focus:outline-none resize-none max-h-28"
              />}

              <button type="button" className="tool formatting-toggle" title="Форматирование" aria-label="Форматирование" aria-expanded={showFormatting}
                onMouseDown={e => e.preventDefault()} onClick={() => setShowFormatting(value => !value)}><Type size={20} /></button>
              <button
                type="button"
                onMouseDown={event => event.preventDefault()}
                onClick={() => setShowEmojiPicker((prev) => !prev)}
                className="tool" aria-expanded={showEmojiPicker}
                title="Эмодзи"
              >
                <Smile className="w-5 h-5" />
              </button>
            </div>

            {/* Send or Save Edit button */}
            <button
              onClick={() => handleSend()}
              onContextMenu={event => { event.preventDefault(); setShowScheduled(true); }}
              disabled={(!inputContent.trim() && !selectedFile) || isUploading || isCompressing}
              className="tool send"
              onPointerDown={event => {
                if (document.activeElement === textareaRef.current) event.preventDefault();
              }}
              title={editingMessage ? 'Сохранить изменения' : sendOnEnter ? 'Отправить (Enter)' : 'Отправить (Ctrl+Enter)'}
            >
              {isUploading ? (
                <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
              ) : editingMessage ? (
                <Check className="w-5 h-5" />
              ) : (
                <Send size={20} />
              )}
            </button>
          </div>
        </footer>
      )}

      {/* FULLSCREEN LIGHTBOX MEDIA VIEWER */}
      {viewingMedia && (
        <MediaViewerModal
          isOpen={Boolean(viewingMedia)}
          mediaUrl={viewingMedia.url}
          mediaType={viewingMedia.type}
          caption={messagePreview(viewingMedia.caption||album?.find(m=>m.content)?.content)}
          senderName={viewingMedia.senderName}
          createdAt={viewingMedia.createdAt}
          fileName={viewingMedia.fileName}
          onPrevious={photoIndex > 0 ? () => void openPhoto(photoIndex - 1) : undefined}
          onNext={photoIndex >= 0 && photoIndex < photos.length - 1 ? () => void openPhoto(photoIndex + 1) : undefined}
          positionLabel={photoIndex >= 0 ? `${photoIndex + 1} / ${photos.length}` : undefined}
          onClose={() => setViewingMedia(null)}
        />
      )}

      {/* TELEGRAM-STYLE MESSAGE CONTEXT MENU (PKM / MOBILE TAP) */}
      <AnimatePresence>
        {contextMenu && (
          <MessageContextMenu
            key="telegram-message-context-menu"
            message={contextMenu.message}
            position={contextMenu.position}
            isOutgoing={contextMenu.message.sender_id === user?.id}
            isOwnerOrMod={isOwnerOrMod}
            onClose={() => setContextMenu(null)}
            onReply={canPost ? handleStartReply : undefined}
            selectedQuote={contextMenu.quote}
            onQuote={canPost ? handleStartReply : undefined}
            onEdit={canPost && contextMenu.message.decrypted ? handleStartEdit : undefined}
            isPinned={pinIds.includes(contextMenu.message.id)}
            onPin={canPin ? async (msg) => {
              if (!activeChat) return;
              await setPinnedMessageDb(activeChat.id, msg.id, !pinIds.includes(msg.id));
            } : undefined}
            onDelete={(id) => deleteMessage(id)}
            onSelect={handleStartSelect}
            onForward={message => setForwardingMessages([message])}
            onReact={async (msg, emoji) => {
              if (sendSoundEnabled) soundEffects.playSent();
              await toggleReaction(msg.id, emoji);
            }}
          />
        )}
      </AnimatePresence>
      {forwardingMessages && <ForwardMessageModal messages={forwardingMessages} onClose={() => setForwardingMessages(null)} onSuccess={handleExitSelectMode} />}
      {showAttachments && <MessageSearchModal chatId={activeChat.id} onClose={() => setShowAttachments(false)} />}
      {pollOpen && <CreatePoll topic={topic||undefined} chatId={activeChat.id} onClose={() => setPollOpen(false)} onCreated={() => void fetchMessages(activeChat.id)} />}
      {commentsMessage && <ChannelComments chatId={activeChat.id} onSend={text=>secure.send({text,comment:commentsMessage})} refreshChat={secure.refresh} encrypted={messages.find(m=>m.id===commentsMessage)?.comments||[]} messageId={commentsMessage} isAdmin={activeChat.my_role === 'owner' || activeChat.my_role === 'admin'} onClose={() => setCommentsMessage(null)} />}
    </main>
  );
};
