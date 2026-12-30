import { messagePreview } from '@/lib/messagePreview';
import { create } from 'zustand';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Chat, ChatFilter, ChatPreference, Message, Profile, GifMedia } from '@/types';
import { useAuthStore } from './useAuthStore';
import { useSettingsStore } from './useSettingsStore';
import { soundEffects } from '@/lib/soundUtils';
import { RealtimeChannel } from '@supabase/supabase-js';

const messageWithSenderSelect = '*, sender:profiles!messages_sender_id_fkey(*)';
const messageSelect = messageWithSenderSelect + ', reply_to:reply_to_id(id, content, media_type, sender:profiles!messages_sender_id_fkey(*))';
const HISTORY_PAGE_SIZE = 60;
const lifetime = 14 * 24 * 60 * 60 * 1000;

const sortMessages = (messages: Message[]) => messages.sort((a, b) =>
  Date.parse(a.created_at) - Date.parse(b.created_at) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
const sortChats = (chats: Chat[]) => chats.sort((a, b) =>
  Date.parse(b.last_message?.created_at || b.updated_at) - Date.parse(a.last_message?.created_at || a.updated_at));
const live = (message: Message) => Date.parse(message.expires_at) > Date.now();
const errorText = (error: unknown) =>
  typeof error === 'object' && error && 'message' in error ? String(error.message) : String(error);

export const canPostInChat = (chat: Chat | undefined) => Boolean(chat &&
  ((chat.type !== 'channel' && !chat.admins_only) || chat.my_role === 'owner' || chat.my_role === 'admin'));

interface DraftRow {
  chat_id: string;
  content: string;
  revision: number;
  updated_at: string;
}

interface PendingDraft {
  content: string;
  expectedRevision: number;
  changedAt: number;
}

const preferenceSelect = 'chat_id,pinned_at,archived_at,muted,marked_unread,sound';

function restoreDraftCache(accountId: string): { server: Record<string, DraftRow>; pending: Record<string, PendingDraft> } {
  try {
    const cache = JSON.parse(sessionStorage.getItem('vozduxan_drafts_' + accountId) || '{}');
    const server = Object.fromEntries(Object.entries(cache.server || {}).filter(([id, value]) => {
      const row = value as DraftRow;
      return row && id === row.chat_id && typeof row.content === 'string' && Number.isSafeInteger(row.revision) && Number.isFinite(Date.parse(row.updated_at));
    }).map(([id, value]) => {
      const row = value as DraftRow;
      return [id, Date.now() - Date.parse(row.updated_at) >= lifetime ? { ...row, content: '' } : row];
    }));
    const pending = Object.fromEntries(Object.entries(cache.pending || {}).filter(([, value]) => {
      const row = value as PendingDraft;
      return row && typeof row.content === 'string' && Number.isSafeInteger(row.expectedRevision) && row.expectedRevision >= 0 && Date.now() - row.changedAt < lifetime;
    })) as Record<string, PendingDraft>;
    return { server, pending };
  } catch { return { server: {}, pending: {} }; }
}

interface ChatState {
  accountId: string | null;
  chats: Chat[];
  chatPreferences: Record<string, ChatPreference>;
  activeChatId: string | null;
  messageTarget: { chatId: string; messageId: string } | null;
  messages: Message[];
  history: Record<string, Message[]>;
  outbox: Message[];
  drafts: Record<string, string>;
  draftConflicts: Record<string, DraftRow>;
  isLoadingChats: boolean;
  isLoadingMessages: boolean;
  loadingOlder: boolean;
  hasOlder: Record<string, boolean>;
  searchQuery: string;
  activeFilter: ChatFilter;
  realtimeSubscription: RealtimeChannel | null;
  othersReadAt: string | null;
  error: string | null;
  connection: 'connecting' | 'online' | 'offline';

  startSession: (userId: string, encrypted?: boolean) => void;
  stopSession: () => void;
  setActiveChatId: (id: string | null) => void;
  openMessage: (chatId: string, messageId: string) => void;
  clearMessageTarget: (messageId: string) => void;
  setSearchQuery: (query: string) => void;
  setActiveFilter: (filter: ChatFilter) => void;
  setChatPreference: (chatId: string, patch: Partial<Omit<ChatPreference, 'chat_id'>>) => Promise<boolean>;
  setDraft: (chatId: string, content: string) => void;
  loadDrafts: () => Promise<void>;
  syncDrafts: () => Promise<void>;
  resolveDraftConflict: (chatId: string, keepLocal: boolean) => void;
  clearError: () => void;
  fetchChats: () => Promise<void>;
  fetchMessages: (chatId: string, older?: boolean) => Promise<void>;
  markChatRead: (chatId: string, messageId?: string) => Promise<boolean>;
  sendMessage: (chatId: string, content: string, mediaUrl?: string, mediaType?: string, replyToId?: string | null, attachment?: { name: string; size: number; albumId?: string }, gif?: GifMedia, silent?: boolean, quote?: string) => boolean;
  retryMessage: (messageId: string) => Promise<void>;
  editMessage: (messageId: string, newContent: string) => Promise<boolean>;
  deleteMessage: (messageId: string) => Promise<boolean>;
  deleteMessages: (messageIds: string[]) => Promise<boolean>;
  setPinnedMessage: (chatId: string, messageId: string | null, pin?: boolean) => Promise<boolean>;
  toggleReaction: (messageId: string, emoji: string) => Promise<void>;
  loadReactions: (chatId: string) => Promise<void>;
  loadReadState: (chatId: string) => Promise<void>;
  createDirectChat: (targetUser: Profile) => Promise<string | null>;
  openSavedChat: () => Promise<string | null>;
  createGroupChat: (title: string, memberIds: string[], kind?: 'group' | 'channel', requestId?: string) => Promise<string | null>;
  broadcastAnnouncement: (text: string) => Promise<{ success: boolean; error?: string }>;
  subscribeToRealtime: () => void;
}

function visibleMessages(state: ChatState, chatId = state.activeChatId): Message[] {
  if (!chatId) return [];
  const byId = new Map<string, Message>();
  for (const message of state.outbox) {
    if (message.chat_id === chatId && live(message)) byId.set(message.id, message);
  }
  for (const message of state.history[chatId] || []) {
    if (live(message)) byId.set(message.id, message);
  }
  return sortMessages([...byId.values()]);
}

function restoreOutbox(accountId: string): Message[] {
  try {
    const saved = JSON.parse(sessionStorage.getItem('vozduxan_outbox_' + accountId) || '[]') as Message[];
    return saved.filter(m => m.sender_id === accountId && live(m)).map(m => ({
      ...m, delivery_status: m.delivery_status === 'failed' ? 'failed' : 'queued',
    }));
  } catch {
    return [];
  }
}

export const useChatStore = create<ChatState>((set, get) => {
  let chatRequest = 0;
  let sessionVersion = 0;
  let channelSignature = '';
  const recentlyOpened: string[] = [];
  let historyRequests: Record<string, number> = {};
  let reactionRequests: Record<string, number> = {};
  let readRequest = 0;
  let refreshTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshHistory = false;
  let refreshInterval: ReturnType<typeof setInterval> | undefined;
  let inFlight = new Set<string>();
  let serverDrafts: Record<string, DraftRow> = {};
  let pendingDrafts: Record<string, PendingDraft> = {};
  let draftInFlight = new Set<string>();
  let draftLoadRequest = 0;
  let encryptedSession = false;
  let draftTimer: ReturnType<typeof setTimeout> | undefined;
  const seenIncoming = new Set<string>();
  const belongsToSession = (accountId: string | null, version = sessionVersion) =>
    accountId !== null && get().accountId === accountId &&
    useAuthStore.getState().user?.id === accountId && version === sessionVersion;

  function project() {
    set(state => ({ messages: visibleMessages(state) }));
  }

  function saveOutbox(outbox: Message[]) {
    const accountId = get().accountId;
    if (!accountId) return;
    try {
      sessionStorage.setItem('vozduxan_outbox_' + accountId, JSON.stringify(outbox.filter(live)));
    } catch {
      // In private browsing or when storage is full, keep the queue in memory.
    }
    set({ outbox: outbox.filter(live) });
    project();
  }

  function persistDrafts() {
    const accountId = get().accountId;
    if (!accountId) return;
    try {
      sessionStorage.setItem('vozduxan_drafts_' + accountId, JSON.stringify({ server: serverDrafts, pending: pendingDrafts }));
    } catch { /* Keep unsynced content in memory if storage is unavailable. */ }
  }

  function scheduleDraftSync() {
    if (encryptedSession) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => { draftTimer = undefined; void get().syncDrafts(); }, 700);
  }

  function updateDraftContent(chatId: string, content: string) {
    set(state => ({ drafts: { ...state.drafts, [chatId]: content } }));
  }

  function updateHistory(chatId: string, update: (messages: Message[]) => Message[]) {
    set(state => ({ history: { ...state.history, [chatId]: update(state.history[chatId] || []) } }));
    if (get().activeChatId === chatId) project();
  }

  function confirmMessage(message: Message) {
    const existing = get().history[message.chat_id]?.find(m => m.id === message.id);
    const pending = get().outbox.find(m => m.id === message.id);
    const saved = { ...pending, ...existing, ...message, sender: message.sender || existing?.sender || pending?.sender, delivery_status: undefined };
    updateHistory(message.chat_id, messages => sortMessages([
      ...messages.filter(m => m.id !== message.id),
      saved,
    ]));
    if (get().outbox.some(m => m.id === message.id)) {
      saveOutbox(get().outbox.filter(m => m.id !== message.id));
    }
    set(state => ({ chats: sortChats(state.chats.map(chat => {
      if (chat.id !== message.chat_id) return chat;
      if (chat.last_message && Date.parse(chat.last_message.created_at) > Date.parse(message.created_at)) return chat;
      return { ...chat, last_message: saved };
    })) }));
  }

  function scheduleRefresh(includeHistory = true) {
    refreshHistory ||= includeHistory;
    if (refreshTimer) return;
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined;
      const include = refreshHistory;
      refreshHistory = false;
      void get().fetchChats();
      const chatId = get().activeChatId;
      if (include && chatId) void get().fetchMessages(chatId);
    }, 150);
  }

  function resume() {
    if (!get().accountId) return;
    if (!navigator.onLine) {
      set({ connection: 'offline' });
      return;
    }
    scheduleRefresh();
    void get().loadDrafts();
    void get().syncDrafts();
    if (get().outbox.some(m => !live(m))) saveOutbox(get().outbox.filter(live));
    for (const pending of get().outbox) {
      if (pending.delivery_status === 'queued') void get().retryMessage(pending.id);
    }
  }

  async function notify(message: Message) {
    if (message.sender_id === get().accountId || message.is_silent || seenIncoming.has(message.id)) return;
    seenIncoming.add(message.id);
    if (seenIncoming.size > 500) seenIncoming.delete(seenIncoming.values().next().value!);
    if (get().chatPreferences[message.chat_id]?.muted) return;
    const settings = useSettingsStore.getState();
    const sound = get().chatPreferences[message.chat_id]?.sound;
    if (settings.soundEnabled && sound !== 'none') {
      const fallback=()=>soundEffects.playIncoming(sound==='soft')
      if(encryptedSession)void import('@/lib/plus').then(({useExtras})=>{
        const custom=useExtras.getState()
        if(!custom.sound||custom.owner!==get().accountId)return fallback()
        const clip=new Audio(custom.sound)
        void clip.play().catch(fallback)
        setTimeout(()=>clip.pause(),4000)
      }).catch(fallback)
      else fallback()
    }
    if (!settings.desktopNotifications || (document.visibilityState === 'visible' && document.hasFocus() &&
      message.chat_id === get().activeChatId)) return;
    if ('Notification' in window && Notification.permission === 'granted') {
      const chat = get().chats.find(c => c.id === message.chat_id);
      try {
        const preview = settings.notificationPreview !== false;
        const notificationAccount = get().accountId;
        let decrypted='';
        if(preview&&message.is_secure&&notificationAccount){
          decrypted=await import('@/lib/securePreview').then(mod=>mod.securePreview(message,notificationAccount)).catch(()=>'Новое сообщение');
          if(get().accountId!==notificationAccount||!useSettingsStore.getState().notificationPreview)return;
        }
        const notification = new Notification(preview ? chat?.other_user?.display_name || chat?.title || 'Vozduxan' : 'Vozduxan', {
          body: preview ? decrypted || messagePreview(message.content) || (message.gif ? `GIF · ${message.gif.title}` : message.media_name) || 'Новое вложение' : 'Новое сообщение',
          icon: preview ? chat?.other_user?.avatar_url || chat?.avatar_url || undefined : undefined,
          tag: 'vozduxan-' + message.chat_id,
        });
        notification.onclick = () => {
          if (notificationAccount && get().accountId === notificationAccount && get().chats.some(c => c.id === message.chat_id)) {
            get().setActiveFilter(get().chatPreferences[message.chat_id]?.archived_at ? 'archived' : 'all');
            get().setActiveChatId(message.chat_id);
            window.focus();
          }
          notification.close();
        };
      } catch {
        // Some mobile browsers only support notifications through a service worker.
      }
    }
  }

  return {
    accountId: null, chats: [], chatPreferences: {}, activeChatId: null, messageTarget: null, messages: [], history: {}, outbox: [], drafts: {}, draftConflicts: {},
    isLoadingChats: false, isLoadingMessages: false, loadingOlder: false, hasOlder: {}, searchQuery: '', activeFilter: 'all',
    realtimeSubscription: null, othersReadAt: null, error: null, connection: 'connecting',

    startSession: (userId, encrypted = true) => {
      encryptedSession = encrypted;
      if (get().accountId === userId) return;
      get().stopSession();
      const cache = restoreDraftCache(userId);
      serverDrafts = cache.server;
      pendingDrafts = cache.pending;
      const drafts = Object.fromEntries([
        ...Object.entries(serverDrafts).map(([id, row]) => [id, row.content]),
        ...Object.entries(pendingDrafts).map(([id, row]) => [id, row.content]),
      ]);
      set({ accountId: userId, drafts, outbox: encryptedSession ? [] : restoreOutbox(userId), connection: navigator.onLine ? 'connecting' : 'offline' });
      window.addEventListener('online', resume);
      window.addEventListener('offline', resume);
      window.addEventListener('focus', resume);
      document.addEventListener('visibilitychange', resume);
      refreshInterval = setInterval(() => {
        if (document.visibilityState === 'visible') resume();
      }, 60_000);
      get().subscribeToRealtime();
      void get().fetchChats();
      resume();
    },

    stopSession: () => {
      const accountId = get().accountId;
      if (accountId && accountId !== useAuthStore.getState().user?.id) {
        try {
          sessionStorage.removeItem('vozduxan_outbox_' + accountId);
          sessionStorage.removeItem('vozduxan_drafts_' + accountId);
        } catch { /* Storage unavailable. */ }
      }
      sessionVersion++;
      chatRequest++;
      recentlyOpened.length = 0;
      historyRequests = {};
      reactionRequests = {};
      readRequest++;
      inFlight = new Set();
      serverDrafts = {};
      pendingDrafts = {};
      draftInFlight = new Set();
      draftLoadRequest++;
      clearTimeout(draftTimer);
      draftTimer = undefined;
      seenIncoming.clear();
      channelSignature = '';
      clearTimeout(refreshTimer);
      refreshTimer = undefined;
      refreshHistory = false;
      clearInterval(refreshInterval);
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', resume);
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
      const channel = get().realtimeSubscription;
      if (channel) void supabase.removeChannel(channel);
      set({
        accountId: null, chats: [], chatPreferences: {}, activeChatId: null, messageTarget: null, messages: [], history: {}, outbox: [], drafts: {}, draftConflicts: {},
        realtimeSubscription: null, othersReadAt: null, error: null, isLoadingChats: false,
        isLoadingMessages: false, loadingOlder: false, hasOlder: {}, searchQuery: '', activeFilter: 'all', connection: 'connecting',
      });
    },

    setActiveChatId: id => {
      if (id && get().chatPreferences[id]?.marked_unread) void get().setChatPreference(id, { marked_unread: false });
      if (id === get().activeChatId) return;
      void get().syncDrafts();
      readRequest++;
      set(state => ({
        activeChatId: id, messages: visibleMessages(state, id),
        messageTarget: state.messageTarget?.chatId === id ? state.messageTarget : null,
        othersReadAt: null, error: null, loadingOlder: false, isLoadingMessages: Boolean(id && !state.history[id]),
      }));
      if (id) {
        const existing = recentlyOpened.indexOf(id);
        if (existing >= 0) recentlyOpened.splice(existing, 1);
        recentlyOpened.push(id);
        if (recentlyOpened.length > 6) {
          const evicted = recentlyOpened.shift()!;
          historyRequests[evicted] = (historyRequests[evicted] || 0) + 1;
          set(state => {
            const history = { ...state.history };
            const hasOlder = { ...state.hasOlder };
            delete history[evicted];
            delete hasOlder[evicted];
            return { history, hasOlder };
          });
        }
        void get().fetchMessages(id);
      }
    },
    openMessage: (chatId, messageId) => {
      const state = get();
      if (!belongsToSession(state.accountId) || !state.chats.some(c => c.id === chatId)) return;
      set({
        messageTarget: { chatId, messageId },
        activeFilter: state.chatPreferences[chatId]?.archived_at ? 'archived' : 'all',
        searchQuery: '',
      });
      if (state.activeChatId !== chatId) get().setActiveChatId(chatId);
      else if (!state.messages.some(m => m.id === messageId && live(m))) void get().fetchMessages(chatId);
    },
    clearMessageTarget: messageId => {
      if (get().messageTarget?.messageId === messageId) set({ messageTarget: null });
    },
    setSearchQuery: searchQuery => set({ searchQuery }),
    setActiveFilter: activeFilter => set({ activeFilter }),
    setChatPreference: async (chatId, patch) => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version) || !get().chats.some(chat => chat.id === chatId)) return false;
      const { data, error } = await supabase.from('chat_preferences')
        .upsert({ chat_id: chatId, user_id: accountId, ...patch }, { onConflict: 'user_id,chat_id', defaultToNull: false })
        .select(preferenceSelect).single();
      if (!belongsToSession(accountId, version)) return false;
      if (error || !data) return false;
      // A list request started before the update may otherwise overwrite the new value.
      chatRequest++;
      set(state => ({ chatPreferences: { ...state.chatPreferences, [chatId]: data as ChatPreference } }));
      scheduleRefresh(false);
      return true;
    },
    setDraft: (chatId, content) => {
      const state = get();
      if (!belongsToSession(state.accountId) || !canPostInChat(state.chats.find(chat => chat.id === chatId)) || (state.drafts[chatId] || '') === content) return;
      const previous = pendingDrafts[chatId];
      pendingDrafts[chatId] = {
        content, expectedRevision: previous?.expectedRevision ?? serverDrafts[chatId]?.revision ?? 0,
        changedAt: Date.now(),
      };
      updateDraftContent(chatId, content);
      persistDrafts();
      scheduleDraftSync();
    },

    loadDrafts: async () => {
      if (encryptedSession) return;
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version) || !navigator.onLine) return;
      const request = ++draftLoadRequest;
      try {
        const { data, error } = await supabase.from('chat_drafts').select('chat_id,content,revision,updated_at').eq('user_id', accountId!);
        if (error || request !== draftLoadRequest || !belongsToSession(accountId, version)) return;
        const changed: Record<string, string> = {};
        const conflicts = { ...get().draftConflicts };
        for (const row of (data || []) as DraftRow[]) {
          if (pendingDrafts[row.chat_id]) {
            if (conflicts[row.chat_id] && row.revision >= conflicts[row.chat_id].revision) conflicts[row.chat_id] = row;
            continue;
          }
          if (row.revision < (serverDrafts[row.chat_id]?.revision ?? 0)) continue;
          serverDrafts[row.chat_id] = row;
          changed[row.chat_id] = Date.now() - Date.parse(row.updated_at) >= lifetime ? '' : row.content;
        }
        set(state => ({ drafts: { ...state.drafts, ...changed }, draftConflicts: conflicts }));
        persistDrafts();
      } catch { /* The local draft remains available during a network failure. */ }
    },

    syncDrafts: async () => {
      if (encryptedSession) return;
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version) || !navigator.onLine) return;
      const requests = draftInFlight;
      await Promise.all(Object.entries(pendingDrafts).map(async ([chatId, draft]) => {
        if (requests.has(chatId) || get().draftConflicts[chatId]) return;
        requests.add(chatId);
        let followUp = false;
        try {
          const { data, error } = await supabase.rpc('save_chat_draft', {
            p_chat_id: chatId, p_content: draft.content, p_expected_revision: draft.expectedRevision,
          });
          if (!belongsToSession(accountId, version) || error || !data || data.chat_id !== chatId) return;
          const latest = pendingDrafts[chatId];
          if (!latest) return;
          const row: DraftRow = { chat_id: chatId, content: data.content, revision: Number(data.revision), updated_at: data.updated_at };
          if (data.saved || latest.content === row.content) {
            serverDrafts[chatId] = row;
            if (latest.content === row.content) {
              delete pendingDrafts[chatId];
              void get().loadDrafts();
            } else {
              pendingDrafts[chatId] = { ...latest, expectedRevision: row.revision };
              followUp = true;
            }
          } else {
            set(state => ({ draftConflicts: { ...state.draftConflicts, [chatId]: row } }));
          }
          persistDrafts();
        } catch { /* The next reconnect or refresh retries the pending draft. */ }
        finally {
          requests.delete(chatId);
          if (followUp && belongsToSession(accountId, version)) scheduleDraftSync();
        }
      }));
    },

    resolveDraftConflict: (chatId, keepLocal) => {
      const conflict = get().draftConflicts[chatId];
      const pending = pendingDrafts[chatId];
      if (!conflict || !pending || !belongsToSession(get().accountId)) return;
      serverDrafts[chatId] = conflict;
      if (keepLocal) pendingDrafts[chatId] = { ...pending, expectedRevision: conflict.revision, changedAt: Date.now() };
      else {
        delete pendingDrafts[chatId];
        updateDraftContent(chatId, conflict.content);
      }
      set(state => {
        const draftConflicts = { ...state.draftConflicts };
        delete draftConflicts[chatId];
        return { draftConflicts };
      });
      persistDrafts();
      if (keepLocal) void get().syncDrafts();
    },
    clearError: () => set({ error: null }),

    fetchChats: async () => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!isSupabaseConfigured() || !belongsToSession(accountId, version)) return;
      const request = ++chatRequest;
      if (!get().chats.length) set({ isLoadingChats: true });
      try {
        const [members, unread, preferences] = await Promise.all([
          supabase.from('chat_members').select('chat_id, role, can_pin, can_edit_info, chats!chat_members_chat_id_fkey(*)').eq('user_id', accountId!),
          supabase.rpc('get_unread_counts'),
          supabase.from('chat_preferences').select(preferenceSelect).eq('user_id', accountId!),
        ]);
        if (members.error) throw members.error;
        if (unread.error) console.warn("Unread counts unavailable:", unread.error.message);
        const counts = new Map<string, number>((unread.data || []).map(
          (row: { chat_id: string; unread_count: number }) => [row.chat_id, Number(row.unread_count)]));
        const chatIds = (members.data || []).map(item => item.chat_id);
        const details = chatIds.length ? await supabase.rpc('get_chat_list_details', { p_chat_ids: chatIds }) : { data: [], error: null };
        const previews = new Map<string, { last_message: Message | null; other_user: Profile | null }>(
          (details.data || []).map((row: { chat_id: string; last_message: Message | null; other_user: Profile | null }) => [row.chat_id, row]));
        const chats = await Promise.all((members.data || []).map(async item => {
          const chat = (item as unknown as { chats: Chat }).chats;
          if (!chat) return null;
          const preview = previews.get(chat.id);
          if (preview) return {
            ...chat, my_role: item.role, can_pin: item.can_pin, can_edit_info: item.can_edit_info, last_message: preview.last_message, other_user: preview.other_user || undefined,
            unread_count: counts.get(chat.id) ?? get().chats.find(c => c.id === chat.id)?.unread_count ?? 0,
          } as Chat;
          const [last, other] = await Promise.all([
            supabase.from('messages').select(messageWithSenderSelect).eq('chat_id', chat.id)
              .gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1),
            chat.type === 'direct' && !chat.is_saved ? supabase.from('chat_members').select('user_id, profiles!chat_members_user_id_fkey(*)')
              .eq('chat_id', chat.id).neq('user_id', accountId!).maybeSingle() : Promise.resolve({ data: null, error: null }),
          ]);
          if (last.error) throw last.error;
          if (other.error) console.warn("Could not resolve direct chat profile:", other.error.message);
          return {
            ...chat, my_role: item.role, can_pin: item.can_pin, can_edit_info: item.can_edit_info, last_message: last.data?.[0] || null,
            other_user: (other.data as unknown as { profiles: Profile } | null)?.profiles || undefined,
            unread_count: counts.get(chat.id) ?? get().chats.find(c => c.id === chat.id)?.unread_count ?? 0,
          } as Chat;
        }));
        if (!belongsToSession(accountId, version) || request !== chatRequest) return;
        const loaded = sortChats(chats.filter((chat): chat is Chat => chat !== null));
        const previous = get().chats;
        set(state => ({
          chats: loaded,
          chatPreferences: preferences.error ? state.chatPreferences : Object.fromEntries((preferences.data || []).map(row => [row.chat_id, row])),
          error: state.error?.startsWith('Не удалось обновить чаты.') ? null : state.error,
        }));
        const active = get().activeChatId;
        if (active && !loaded.some(c => c.id === active)) get().setActiveChatId(null);
        const allowed = new Set(loaded.map(c => c.id));
        for (const id of Object.keys(serverDrafts)) if (!allowed.has(id)) delete serverDrafts[id];
        for (const id of Object.keys(pendingDrafts)) if (!allowed.has(id)) delete pendingDrafts[id];
        set(state => ({
          drafts: Object.fromEntries(Object.entries(state.drafts).filter(([id]) => allowed.has(id))),
          draftConflicts: Object.fromEntries(Object.entries(state.draftConflicts).filter(([id]) => allowed.has(id))),
        }));
        persistDrafts();
        set(state => ({ history: Object.fromEntries(Object.entries(state.history).filter(([chatId]) => allowed.has(chatId))) }));
        if (!get().activeChatId && !previous.length && window.innerWidth >= 768 && !(window.innerWidth <= 1024 && window.innerHeight <= 520)) {
          const firstVisible = loaded.find(chat => !get().chatPreferences[chat.id]?.archived_at && !get().chatPreferences[chat.id]?.marked_unread);
          if (firstVisible) get().setActiveChatId(firstVisible.id);
        }
        get().subscribeToRealtime();
      } catch (error) {
        if (belongsToSession(accountId, version) && request === chatRequest) {
          set({ error: 'Не удалось обновить чаты. ' + errorText(error) });
        }
      } finally {
        if (belongsToSession(accountId, version) && request === chatRequest) set({ isLoadingChats: false });
      }
    },

    fetchMessages: async (chatId, older = false) => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return;
      const before = get().history[chatId] || [];
      if (encryptedSession && !navigator.onLine) {
        if(get().activeChatId===chatId)set({isLoadingMessages:false,loadingOlder:false,error:before.length&&!older?null:'История загрузится после подключения к сети.'});
        return;
      }
      if (older && (get().activeChatId !== chatId || !get().hasOlder[chatId] || get().loadingOlder || get().isLoadingMessages)) return;
      if (older) set({ loadingOlder: true });
      const request = (historyRequests[chatId] || 0) + 1;
      historyRequests[chatId] = request;
      const current = () => belongsToSession(accountId, version) && historyRequests[chatId] === request;
      try {
        const now = new Date().toISOString();
        const byId = new Map<string, Message>();
        const oldest = before[0];
        const target = get().messageTarget;
        let cursor = older ? oldest : undefined;
        let columns = messageSelect;
        let more = false;
        // Refresh the previously visible window. Load further only for a requested message.
        do {
          const query = (select: string) => {
            let builder = supabase.from('messages').select(select).eq('chat_id', chatId)
              .gt('expires_at', now).order('created_at', { ascending: false }).order('id', { ascending: false });
            if (cursor) builder = builder.or(`created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`);
            return builder.range(0, HISTORY_PAGE_SIZE - 1);
          };
          let { data, error } = await query(columns);
          if (error?.code === 'PGRST200') {
            columns = messageWithSenderSelect;
            ({ data, error } = await query(columns));
          }
          if (error) throw error;
          if (!current()) return;
          const page = (data || []) as unknown as Message[];
          for (const message of page) byId.set(message.id, message);
          more = page.length === HISTORY_PAGE_SIZE;
          const next = page[page.length - 1];
          if (!next || next.id === cursor?.id) { more = false; break; }
          cursor = next;
          if (older) break;
        } while (more && (
          (oldest && (Date.parse(oldest.created_at) < Date.parse(cursor.created_at) || (oldest.created_at === cursor.created_at && oldest.id < cursor.id))) ||
          (target?.chatId === chatId && !byId.has(target.messageId))
        ));
        if (!current() || !get().chats.some(c => c.id === chatId)) return;
        const previous = new Map((get().history[chatId] || []).map(m => [m.id, m]));
        const rows = sortMessages([...byId.values()]);
        updateHistory(chatId, () => {
          const loaded = rows.map(m => ({ ...m, reactions: previous.get(m.id)?.reactions }));
          return older ? sortMessages([...previous.values()].filter(m => !byId.has(m.id)).concat(loaded)) : loaded;
        });
        set(state => ({ hasOlder: { ...state.hasOlder, [chatId]: more } }));
        if (target?.chatId === chatId && get().messageTarget?.messageId === target.messageId && !older && !byId.has(target.messageId)) {
          set({ messageTarget: null, error: 'Сообщение удалено или срок его хранения истёк.' });
        }
        const confirmed = new Set(rows.map(m => m.id));
        if (get().outbox.some(m => confirmed.has(m.id))) saveOutbox(get().outbox.filter(m => !confirmed.has(m.id)));
        if (get().activeChatId === chatId) {
          if (get().error?.startsWith('Не удалось загрузить сообщения.')) set({ error: null });
          void get().loadReactions(chatId);
          void get().loadReadState(chatId);
        }
      } catch (error) {
        if (current() && get().activeChatId === chatId) set({ error: 'Не удалось загрузить сообщения. ' + errorText(error) });
      } finally {
        if (current() && get().activeChatId === chatId) set({ isLoadingMessages: false, loadingOlder: false });
      }
    },

    markChatRead: async (chatId, messageId) => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!navigator.onLine || !belongsToSession(accountId, version) || get().activeChatId !== chatId ||
        document.visibilityState !== 'visible' || !document.hasFocus()) return false;
      let result = messageId
        ? await supabase.rpc('mark_chat_read_through', { p_chat_id: chatId, p_message_id: messageId })
        : await supabase.rpc('mark_chat_read', { p_chat_id: chatId });
      // Existing deployments can still use the old RPC until reliability_patch.sql is applied.
      if (result.error?.code === 'PGRST202' && messageId) {
        if (!belongsToSession(accountId, version) || get().activeChatId !== chatId ||
          document.visibilityState !== 'visible' || !document.hasFocus()) return false;
        result = await supabase.rpc('mark_chat_read', { p_chat_id: chatId });
      }
      if (result.error || result.data === false || !belongsToSession(accountId, version)) return false;
      // Reconcile the authoritative count, including messages that arrived during the RPC.
      scheduleRefresh(false);
      return true;
    },

    sendMessage: (chatId, content, mediaUrl, mediaType, replyToId, attachment, gif, silent, quote) => {
      if (encryptedSession) return false;
      const accountId = get().accountId;
      if (!belongsToSession(accountId) || !canPostInChat(get().chats.find(c => c.id === chatId)) || (!content.trim() && !mediaUrl && !gif)) return false;
      const reply = (get().history[chatId] || []).find(m => m.id === replyToId);
      const message: Message = {
        id: crypto.randomUUID(), chat_id: chatId, sender_id: accountId!,
        content: content.trim() || null, media_url: mediaUrl || null, media_type: mediaType || null,
        media_name: attachment?.name || null, media_size: attachment?.size ?? null,
        album_id: attachment?.albumId || null,
        gif: gif || null,
        ...(silent ? { is_silent: true } : {}),
        ...(quote && replyToId ? { reply_quote: quote } : {}),
        is_system: false, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + lifetime).toISOString(),
        is_read: false, sender: useAuthStore.getState().profile || undefined, reply_to_id: replyToId || null,
        reply_to: reply ? { id: reply.id, content: reply.content, media_type: reply.media_type, sender: reply.sender } : null,
        delivery_status: 'queued',
      };
      saveOutbox([...get().outbox, message]);
      if (navigator.onLine) void get().retryMessage(message.id);
      return true;
    },

    retryMessage: async messageId => {
      if (encryptedSession) return;
      const accountId = get().accountId;
      const version = sessionVersion;
      const message = get().outbox.find(m => m.id === messageId);
      if (!message || !belongsToSession(accountId, version) || inFlight.has(messageId)) return;
      if (!navigator.onLine) {
        saveOutbox(get().outbox.map(m => m.id === messageId ? { ...m, delivery_status: 'queued' } : m));
        return;
      }
      if (!live(message)) {
        saveOutbox(get().outbox.filter(m => m.id !== messageId));
        return;
      }
      const requests = inFlight;
      requests.add(messageId);
      saveOutbox(get().outbox.map(m => m.id === messageId ? { ...m, delivery_status: 'sending' } : m));
      try {
        const select = message.reply_to_id ? messageSelect : messageWithSenderSelect;
        const payload = {
          id: message.id, chat_id: message.chat_id, sender_id: message.sender_id, content: message.content,
          media_url: message.media_url || null, media_type: message.media_type || null,
          ...(message.media_name ? { media_name: message.media_name, media_size: message.media_size } : {}),
          ...(message.album_id ? { album_id: message.album_id } : {}),
          ...(message.gif ? { gif: message.gif } : {}),
          ...(message.is_silent ? { is_silent: true } : {}),
          ...(message.reply_quote ? { reply_quote: message.reply_quote } : {}),
          expires_at: message.expires_at, ...(message.reply_to_id ? { reply_to_id: message.reply_to_id } : {}),
        };
        let { data, error } = await supabase.from('messages').insert(payload).select(select).single();
        if (error) {
          // A response can be lost after the insert commits. The original UUID makes retry idempotent.
          const existing = await supabase.from('messages').select(select).eq('id', messageId)
            .eq('sender_id', accountId!).maybeSingle();
          if (!existing.data) throw error;
          data = existing.data;
        }
        if (!belongsToSession(accountId, version)) return;
        if (!data) throw new Error('Сервер не подтвердил сообщение');
        historyRequests[message.chat_id] = (historyRequests[message.chat_id] || 0) + 1;
        confirmMessage(data as unknown as Message);
        scheduleRefresh(get().isLoadingMessages || get().loadingOlder || Boolean(get().messageTarget));
      } catch (error) {
        if (!belongsToSession(accountId, version)) return;
        const queued = !navigator.onLine || /fetch|network|timeout|failed to fetch/i.test(errorText(error));
        saveOutbox(get().outbox.map(m => m.id === messageId ? { ...m, delivery_status: queued ? 'queued' : 'failed' } : m));
        console.warn('Message delivery failed:', errorText(error));
      } finally {
        requests.delete(messageId);
      }
    },

    editMessage: async (messageId, newContent) => {
      if (encryptedSession) return false;
      const accountId = get().accountId;
      const version = sessionVersion;
      const message = get().messages.find(m => m.id === messageId && !m.delivery_status);
      if (!message || !belongsToSession(accountId, version)) return false;
      const { data, error } = await supabase.from('messages').update({ content: newContent }).eq('id', messageId)
        .select(message.reply_to_id ? messageSelect : messageWithSenderSelect).maybeSingle();
      if (!belongsToSession(accountId, version)) return false;
      if (error || !data) {
        if (get().activeChatId === message.chat_id) set({ error: 'Не удалось изменить сообщение.' });
        return false;
      }
      historyRequests[message.chat_id] = (historyRequests[message.chat_id] || 0) + 1;
      confirmMessage(data as unknown as Message);
      scheduleRefresh();
      return true;
    },

    deleteMessage: messageId => get().deleteMessages([messageId]),

    deleteMessages: async ids => {
      const accountId = get().accountId;
      const version = sessionVersion;
      const chatId = get().activeChatId;
      if (!chatId || !belongsToSession(accountId, version)) return false;
      const selected = get().messages.filter(m => ids.includes(m.id));
      if (selected.some(m => m.delivery_status === 'sending')) {
        set({ error: 'Дождитесь завершения отправки сообщения.' });
        return false;
      }
      const pendingIds = new Set(selected.filter(m => m.delivery_status).map(m => m.id));
      const confirmedIds = selected.filter(m => !m.delivery_status).map(m => m.id);
      if (confirmedIds.length) {
        const { data, error } = await supabase.from('messages').delete().in('id', confirmedIds).select('id');
        if (!belongsToSession(accountId, version)) return false;
        const removed = new Set((data || []).map(row => row.id));
        historyRequests[chatId] = (historyRequests[chatId] || 0) + 1;
        updateHistory(chatId, messages => messages.filter(m => !removed.has(m.id)));
        scheduleRefresh();
        if (error || removed.size !== confirmedIds.length) {
          if (get().activeChatId === chatId) set({ error: 'Не удалось удалить все выбранные сообщения.' });
          return false;
        }
      }
      saveOutbox(get().outbox.filter(m => !pendingIds.has(m.id)));
      return true;
    },

    loadReadState: async chatId => {
      const request = ++readRequest;
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return;
      const { data, error } = await supabase.from('chat_members').select('last_read_at')
        .eq('chat_id', chatId).neq('user_id', accountId || '');
      if (error || request !== readRequest || !belongsToSession(accountId, version) || get().activeChatId !== chatId) return;
      const dates = (data || []).map(row => Date.parse(row.last_read_at)).filter(Number.isFinite);
      set({ othersReadAt: dates.length ? new Date(Math.min(...dates)).toISOString() : null });
    },

    loadReactions: async chatId => {
      const request = (reactionRequests[chatId] || 0) + 1;
      reactionRequests[chatId] = request;
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return;
      const ids = (get().history[chatId] || []).filter(m=>live(m)&&!m.is_secure).map(message => message.id);
      if (!ids.length) return;
      // Bound each request even after a long history has been opened.
      const pages = [];
      for (let i = 0; i < ids.length; i += 200) {
        pages.push(await supabase.rpc('get_message_page_reactions', { p_chat_id: chatId, p_message_ids: ids.slice(i, i + 200) }));
      }
      const fallback = pages.some(page => page.error?.code === 'PGRST202');
      const result = fallback ? await supabase.rpc('get_chat_reactions', { p_chat_id: chatId }) :
        { data: pages.flatMap(page => page.data || []), error: pages.find(page => page.error)?.error };
      const { data, error } = result;
      if (error || !data || reactionRequests[chatId] !== request || !belongsToSession(accountId, version)) return;
      const byMessage = new Map<string, NonNullable<Message['reactions']>>();
      for (const row of data as { message_id: string; emoji: string; count: number; reacted_by_me: boolean }[]) {
        const reactions = byMessage.get(row.message_id) || [];
        reactions.push({ emoji: row.emoji, count: Number(row.count), reacted_by_me: row.reacted_by_me });
        byMessage.set(row.message_id, reactions);
      }
      updateHistory(chatId, messages => messages.map(message => {
        const reactions = byMessage.get(message.id) || [];
        const previous = message.reactions || [];
        if (previous.length === reactions.length && reactions.every((reaction, index) => {
          const old = previous[index];
          return old.emoji === reaction.emoji && old.count === reaction.count && old.reacted_by_me === reaction.reacted_by_me;
        })) return message;
        return { ...message, reactions };
      }));
    },

    toggleReaction: async (messageId, emoji) => {
      if (encryptedSession) return;
      const message = get().messages.find(m => m.id === messageId && !m.delivery_status);
      if (!message) return;
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return;
      const { data, error } = await supabase.rpc('toggle_reaction', { p_message_id: messageId, p_emoji: emoji });
      if (!belongsToSession(accountId, version)) return;
      if (error || !data?.success) {
        if (get().activeChatId === message.chat_id) set({ error: data?.error?.includes('Vozdux++') ? 'Эта реакция доступна подписчикам V++.' : 'Не удалось изменить реакцию.' });
      }
      void get().loadReactions(message.chat_id);
    },

    setPinnedMessage: async (chatId, messageId, pin = Boolean(messageId)) => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return false;
      const result = await supabase.rpc('set_chat_message_pin', { p_chat_id: chatId, p_message_id: messageId, p_pin: pin });
      const { data, error } = result.error?.code === 'PGRST202'
        ? await supabase.rpc('set_pinned_message', { p_chat_id: chatId, p_message_id: pin ? messageId : null })
        : result;
      if (!belongsToSession(accountId, version)) return false;
      if (error || !data?.success) {
        if (get().activeChatId === chatId) set({ error: data?.error === 'Pin limit' ? 'Достигнут лимит закрепов (20 или 50 с V++).' : 'Не удалось изменить закреплённое сообщение.' });
        return false;
      }
      chatRequest++;
      set(state => ({ chats: state.chats.map(c => c.id === chatId ? { ...c, pinned_message_id: data.pinned_message_id ?? null, pinned_message_ids: data.pinned_message_ids ?? (pin && messageId ? [messageId] : []) } : c) }));
      scheduleRefresh(false);
      return true;
    },

    createDirectChat: async targetUser => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return null;
      const { data: chatId, error } = await supabase.rpc('create_or_get_direct_chat', { p_target_user_id: targetUser.id });
      if (error || !chatId) throw new Error(error?.message || 'Не удалось создать диалог');
      if (!belongsToSession(accountId, version)) return null;
      const now = new Date().toISOString();
      chatRequest++;
      set(state => ({ activeFilter: state.chatPreferences[chatId]?.archived_at ? 'archived' : 'all', chats: state.chats.some(c => c.id === chatId) ? state.chats : [
        { id: chatId, type: 'direct', created_by: accountId, other_user: targetUser, created_at: now, updated_at: now }, ...state.chats,
      ] }));
      get().setActiveChatId(chatId);
      get().subscribeToRealtime();
      scheduleRefresh();
      return chatId;
    },

    openSavedChat: async () => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return null;
      const { data: chatId, error } = await supabase.rpc('get_or_create_saved_chat');
      if (!belongsToSession(accountId, version)) return null;
      if (error || !chatId) {
        set({ error: 'Не удалось открыть избранное.' });
        return null;
      }
      chatRequest++;
      const now = new Date().toISOString();
      set(state => ({
        activeFilter: state.chatPreferences[chatId]?.archived_at ? 'archived' : 'all',
        chats: state.chats.some(chat => chat.id === chatId) ? state.chats : [
          { id: chatId, type: 'direct', title: 'Избранное', created_by: accountId, is_saved: true,
            my_role: 'owner', created_at: now, updated_at: now }, ...state.chats,
        ],
      }));
      get().setActiveChatId(chatId);
      get().subscribeToRealtime();
      scheduleRefresh();
      return chatId;
    },

    createGroupChat: async (title, memberIds, kind = 'group', requestId = crypto.randomUUID()) => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return null;
      const { data: chatId, error } = await supabase.rpc('create_group_or_channel', {
        p_chat_id: requestId, p_title: title.trim(), p_kind: kind, p_member_ids: memberIds,
      });
      if (!belongsToSession(accountId, version)) return null;
      if (error || !chatId) throw new Error(error?.message || 'Не удалось создать чат');
      const now = new Date().toISOString();
      const chat: Chat = { id: chatId, title: title.trim(), type: kind, created_by: accountId,
        is_private: true, my_role: 'owner', created_at: now, updated_at: now };
      chatRequest++;
      set(state => ({ activeFilter: 'all', chats: state.chats.some(c => c.id === chatId) ? state.chats : [chat, ...state.chats] }));
      get().setActiveChatId(chatId);
      get().subscribeToRealtime();
      scheduleRefresh();
      return chatId;
    },

    broadcastAnnouncement: async text => {
      const { error } = await supabase.rpc('broadcast_god_announcement', { announcement_text: text });
      if (error) return { success: false, error: error.message };
      scheduleRefresh();
      return { success: true };
    },

    subscribeToRealtime: () => {
      const accountId = get().accountId;
      const version = sessionVersion;
      if (!belongsToSession(accountId, version)) return;
      const ids = get().chats.map(c => c.id).sort();
      const signature = accountId + ':' + ids.join(',');
      if (channelSignature === signature) return;
      const previous = get().realtimeSubscription;
      channelSignature = signature;
      const channel = supabase.channel('vozduxan_sync_' + crypto.randomUUID());
      const current = () => belongsToSession(accountId, version) && get().realtimeSubscription === channel;
      channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_members', filter: 'user_id=eq.' + accountId }, () => {
        if (current()) scheduleRefresh();
      });
      channel.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_members', filter: 'user_id=eq.' + accountId }, () => {
        if (current()) scheduleRefresh(false);
      });
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_preferences', filter: 'user_id=eq.' + accountId }, () => {
        if (current()) scheduleRefresh(false);
      });
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'chat_drafts', filter: 'user_id=eq.' + accountId }, () => {
        if (current()) void get().loadDrafts();
      });
      channel.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chats' }, () => {
        if (current()) scheduleRefresh(false);
      });
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'chat_members' }, () => {
        if (current()) scheduleRefresh();
      });
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'chats' }, () => {
        if (current()) scheduleRefresh();
      });
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, () => {
        const chatId = get().activeChatId;
        if (current() && chatId) void get().loadReactions(chatId);
      });
      for (const chatId of ids) {
        channel.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: 'chat_id=eq.' + chatId }, payload => {
          if (!current()) return;
          const message = payload.new as Message;
          if (!live(message)) return;
          const existing = get().history[chatId]?.some(m => m.id === message.id);
          const chat = get().chats.find(c => c.id === chatId);
          const sender = message.sender_id === accountId ? useAuthStore.getState().profile : chat?.other_user;
          historyRequests[chatId] = (historyRequests[chatId] || 0) + 1;
          confirmMessage({ ...message, sender: sender?.id === message.sender_id ? sender : undefined });
          if (!existing) notify(message);
          scheduleRefresh(get().activeChatId === chatId && (!sender || Boolean(message.reply_to_id) ||
            get().isLoadingMessages || get().loadingOlder || Boolean(get().messageTarget)));
        });
        channel.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'messages', filter: 'chat_id=eq.' + chatId }, () => {
          if (current()) {
            historyRequests[chatId] = (historyRequests[chatId] || 0) + 1;
            scheduleRefresh();
          }
        });
        channel.on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'chat_members', filter: 'chat_id=eq.' + chatId }, () => {
          if (!current()) return;
          if (get().activeChatId === chatId) void get().loadReadState(chatId);
          scheduleRefresh(false);
        });
      }
      channel.on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'messages' }, payload => {
        if (!current()) return;
        for (const [chatId, messages] of Object.entries(get().history)) {
          if (messages.some(m => m.id === payload.old.id)) {
            historyRequests[chatId] = (historyRequests[chatId] || 0) + 1;
            updateHistory(chatId, rows => rows.filter(m => m.id !== payload.old.id));
          }
        }
        scheduleRefresh();
      });
      set({ realtimeSubscription: channel });
      if (previous) void supabase.removeChannel(previous);
      channel.subscribe(status => {
        if (!current()) return;
        if (status === 'SUBSCRIBED') {
          set({ connection: 'online' });
          resume();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          set({ connection: navigator.onLine ? 'connecting' : 'offline' });
        }
      });
    },
  };
});
