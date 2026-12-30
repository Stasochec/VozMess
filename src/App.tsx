import {NEWS_ID} from '@/lib/news'
import './styles/five.css'
import {PaneDivider,useDelivery} from './components/chat/Delivery'
import {refreshExtras,clearExtras} from '@/lib/plus'
import {canUseCustomEmoji} from '@/lib/customEmoji'
import {clearDeviceCache} from '@/lib/deviceIdentity'
import {clearSecureRuntime} from '@/lib/secureRuntime'
import {SessionGate} from '@/components/auth/SessionGate';
import React, { lazy, Suspense, useEffect, useState } from 'react';
import { HashRouter, Routes, Route } from 'react-router-dom';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { ChatArea } from '@/components/chat/ChatArea';
const NewsChannel = lazy(() => import('./components/chat/NewsChannel'));
import { AuthScreen } from '@/components/auth/AuthScreen';
import { ConfigErrorScreen } from '@/components/ui/ConfigErrorScreen';
import { Logo } from '@/components/ui/Logo';
import { useAuthStore } from '@/store/useAuthStore';
import { useChatStore } from '@/store/useChatStore';
import { useThemeStore } from '@/store/useThemeStore';
import { usePresenceStore } from '@/store/usePresenceStore';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { useMobileViewport } from '@/lib/useMobileViewport';
import { Profile, Chat } from '@/types';
import { useSettingsStore } from '@/store/useSettingsStore';
import { useShallow } from 'zustand/react/shallow';
import { PlusInfoProvider } from '@/components/settings/PlusBenefits';

const GodAdminPanel = lazy(() => import('@/components/admin/GodAdminPanel').then(module => ({ default: module.GodAdminPanel })));
const ProfileModal = lazy(() => import('@/components/auth/ProfileModal').then(module => ({ default: module.ProfileModal })));
const SettingsModal = lazy(() => import('@/components/settings/SettingsModal').then(module => ({ default: module.SettingsModal })));
const NewChatModal = lazy(() => import('@/components/chat/NewChatModal').then(module => ({ default: module.NewChatModal })));
const UserProfileModal = lazy(() => import('@/components/profile/UserProfileModal').then(module => ({ default: module.UserProfileModal })));
const GroupProfileModal = lazy(() => import('@/components/profile/GroupProfileModal').then(module => ({ default: module.GroupProfileModal })));

function MessengerScreen() {

  const { init: initAuth, user, isInitialLoading, recovery } = useAuthStore();
  const { fetchChats, startSession, stopSession, activeChatId, setActiveChatId, accountId } =
    useChatStore(useShallow(state => ({ fetchChats: state.fetchChats, startSession: state.startSession, stopSession: state.stopSession, activeChatId: state.activeChatId, setActiveChatId: state.setActiveChatId, accountId: state.accountId })));
  const { theme } = useThemeStore();
  const hasPlus=useAuthStore(s=>canUseCustomEmoji(s.profile))
  useEffect(()=>{
    if(user&&hasPlus)void refreshExtras(user.id).catch(()=>{})
    return clearExtras
  },[user?.id,hasPlus])
  const wallpaper = useSettingsStore(state => state.wallpaper);
  const accent = useSettingsStore(state => state.accent);
  const density = useSettingsStore(state => state.density);
  const unreadCount = useChatStore(state => state.chats.reduce((total, chat) => total + (chat.unread_count || (state.chatPreferences[chat.id]?.marked_unread ? 1 : 0)), 0));
  const { initPresence, cleanupPresence } = usePresenceStore();

  const [isGodPanelOpen, setIsGodPanelOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<
    'profile' | 'notifications' | 'privacy' | 'appearance' | 'storage'
  >('profile');
  const [isNewChatOpen, setIsNewChatOpen] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);

  // Profile inspection state (Telegram style)
  const [selectedUserProfile, setSelectedUserProfile] = useState<Profile | null>(null);
  const [selectedGroupChat, setSelectedGroupChat] = useState<Chat | null>(null);

  // Sync theme attribute with documentElement
  useEffect(() => {
    document.documentElement.dataset.wallpaper = wallpaper;
    document.documentElement.dataset.accent = accent;
    document.documentElement.dataset.density = density;
  }, [wallpaper, accent, density]);

  useEffect(() => {

    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  useDelivery(accountId===user?.id&&recovery==='none'?user?.id:undefined)
  // Initialize auth session on mount
  useEffect(() => {
    initAuth();
  }, []);

  // When user is authenticated, load chats and subscribe to realtime stream
  useEffect(() => {
    if (user && recovery === 'none' && isSupabaseConfigured()) {
      startSession(user.id, true);
      initPresence(user.id);
    }

    return () => {
      stopSession();clearDeviceCache();clearSecureRuntime();
      cleanupPresence();
    };
  }, [user?.id, recovery]);

  useEffect(() => {
    setIsGodPanelOpen(false);
    setIsProfileOpen(false);
    setIsSettingsOpen(false);
    setIsNewChatOpen(false);
    setSelectedUserProfile(null);
    setSelectedGroupChat(null);
  }, [user?.id, recovery]);

  useEffect(() => {
    document.title = user && accountId === user.id && unreadCount ? `(${unreadCount > 999 ? '999+' : unreadCount}) Vozduxan` : 'Vozduxan';
    if ('setAppBadge' in navigator) {
      const badge = navigator as Navigator & { setAppBadge(count: number): Promise<void>; clearAppBadge(): Promise<void> };
      if (user && accountId === user.id && unreadCount) void badge.setAppBadge(unreadCount).catch(() => {});
      else void badge.clearAppBadge().catch(() => {});
    }
    return () => { document.title = 'Vozduxan'; };
  }, [user?.id, accountId, unreadCount]);

  useEffect(() => {
    if (!user || accountId !== user.id || !('serviceWorker' in navigator)) return;
    const open = async (chatId: string) => {
      if (!/^[0-9a-f-]{36}$/i.test(chatId)) return;
      if (!useChatStore.getState().chats.some(chat => chat.id === chatId)) await fetchChats();
      if (useChatStore.getState().accountId === user.id && useChatStore.getState().chats.some(chat => chat.id === chatId)) {
        useChatStore.getState().setActiveFilter(useChatStore.getState().chatPreferences[chatId]?.archived_at ? 'archived' : 'all');
        setActiveChatId(chatId);
      }
    };
    const url = new URL(window.location.href);
    const chatId = url.searchParams.get('chat');
    if (chatId) { url.searchParams.delete('chat'); window.history.replaceState(null, '', url); void open(chatId); }
    const receive = (event: MessageEvent) => { if (event.data?.type === 'OPEN_CHAT') void open(event.data.chatId); };
    navigator.serviceWorker.addEventListener('message', receive);
    return () => navigator.serviceWorker.removeEventListener('message', receive);
  }, [user?.id, accountId, fetchChats, setActiveChatId]);

  // Support Telegram-style group invite links (#group=<chat_id>)
  useEffect(() => {
    if (!user || recovery !== 'none' || !isSupabaseConfigured()) return;

    const currentUserId = user.id;
    let cancelled = false;
    const handleHashChange = async () => {
      const match = window.location.hash.match(/^#(?:\/?)(invite|group)=([0-9a-f-]{36})$/i);
      if (!match) return;
      const [_, kind, token] = match;
      const { data, error } = kind === "invite"
        ? await supabase.rpc("join_group_invite", { p_token: token })
        : await supabase.rpc("join_group_by_link", { p_chat_id: token });
      if (cancelled || useAuthStore.getState().user?.id !== currentUserId) return;
      window.history.replaceState(null, "", window.location.pathname + window.location.search + "#/");
      if(!error&&(data==='00000000-0000-0000-0000-000000000000'||(data===null&&kind==='group'))){
        setInviteError('Заявка отправлена. После одобрения чат появится в списке.')
        return
      }
      if (error || !data) {
        setInviteError('Ссылка недействительна или была заменена администратором.');
        return;
      }
      await fetchChats();
      if (!cancelled && useAuthStore.getState().user?.id === currentUserId) {
        const chatId = kind === 'invite' ? data : token;
        const store = useChatStore.getState();
        store.setActiveFilter(store.chatPreferences[chatId]?.archived_at ? 'archived' : 'all');
        setActiveChatId(chatId);
      }
    };

    void handleHashChange();
    window.addEventListener('hashchange', handleHashChange);
    return () => { cancelled = true; window.removeEventListener('hashchange', handleHashChange); };
  }, [user?.id, recovery]);

  // 1. STRICT CONFIGURATION CHECK
  // If Supabase credentials are missing or invalid, block access and show config screen
  if (!isSupabaseConfigured()) {
    return <ConfigErrorScreen />;
  }

  // 2. LOADING SCREEN WHILE CHECKING STORED SESSION
  if (isInitialLoading) {
    return (
      <div className="h-[100dvh] w-[100dvw] flex flex-col items-center justify-center app-shell">
        <div className="flex flex-col items-center gap-6">
          <Logo size="xl" variant="icon-only" />
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <span className="w-4 h-4 border-2 border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
            <span>Подключение…</span>
          </div>
        </div>
      </div>
    );
  }

  // 3. STRICT AUTH GATE: NO ACCESS WITHOUT VALID LOGGED IN SESSION
  if (!user || recovery !== 'none') {
    return <AuthScreen key={recovery} />;
  }

  if (accountId !== user.id) {
    return <div className="h-[100dvh] flex items-center justify-center bg-surface text-secondary">Подключение…</div>;
  }

  // 4. MAIN MESSENGER INTERFACE
  return (
    <PlusInfoProvider key={user.id}>
    <div className="app-shell flex flex-col h-[100dvh] w-full overflow-hidden">
      <div className="panes flex-1 flex w-full h-full overflow-hidden relative" data-chat-open={!!activeChatId}>
        {/* Left Sidebar */}
        <div className="inbox-pane">
          <Sidebar
            onOpenGodPanel={() => setIsGodPanelOpen(true)}
            onOpenProfile={() => {
              setSettingsInitialTab('profile');
              setIsSettingsOpen(true);
            }}
            onOpenSettings={(tab) => {
              setSettingsInitialTab(tab || 'profile');
              setIsSettingsOpen(true);
            }}
            onOpenNewChat={() => setIsNewChatOpen(true)}
          />
        </div>

        <PaneDivider/>
        {/* Right Active Chat Pane */}
        <div className="chat-pane">
          {activeChatId===NEWS_ID?<Suspense fallback={<p className="m-auto text-secondary">Загрузка новостей…</p>}><NewsChannel user={user.id} onBack={()=>setActiveChatId(null)}/></Suspense>:<ChatArea
            key={user.id + ":" + (activeChatId || "empty")}
            onBack={() => setActiveChatId(null)}
            onOpenUserProfile={(user) => setSelectedUserProfile(user)}
            onOpenGroupProfile={(chat) => setSelectedGroupChat(chat)}
          />}
        </div>
      </div>

      {inviteError && <div role="alert" className="fixed z-50 bottom-5 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-md flex items-center gap-3 rounded-xl bg-surface border border-orange-500/40 p-4 text-sm shadow-xl"><span className="flex-1">{inviteError}</span><button onClick={() => setInviteError(null)} className="font-semibold text-orange-400">Закрыть</button></div>}
      <Suspense fallback={<div className="fixed inset-0 z-50 grid place-items-center bg-black/30" role="status"><span className="w-7 h-7 border-2 border-brand-500 border-t-transparent rounded-full animate-spin" aria-label="Загрузка" /></div>}>
      {isGodPanelOpen && (
        <GodAdminPanel isOpen={isGodPanelOpen} onClose={() => setIsGodPanelOpen(false)} />
      )}
      {isProfileOpen && (
        <ProfileModal isOpen={isProfileOpen} onClose={() => setIsProfileOpen(false)} />
      )}
      {isSettingsOpen && (
        <SettingsModal
          isOpen={isSettingsOpen}
          initialTab={settingsInitialTab}
          onClose={() => setIsSettingsOpen(false)}
        />
      )}
      {isNewChatOpen && (
        <NewChatModal
          isOpen={isNewChatOpen}
          onClose={() => setIsNewChatOpen(false)}
          onOpenUserProfile={(user) => setSelectedUserProfile(user)}
        />
      )}

      {/* Telegram-style User Profile Modal */}
      {selectedUserProfile && (
        <UserProfileModal
          user={selectedUserProfile}
          isOpen={Boolean(selectedUserProfile)}
          onClose={() => setSelectedUserProfile(null)}
        />
      )}

      {/* Telegram-style Group Profile Modal */}
      {selectedGroupChat && (
        <GroupProfileModal
          chat={selectedGroupChat}
          isOpen={Boolean(selectedGroupChat)}
          onClose={() => setSelectedGroupChat(null)}
          onOpenUserProfile={(user) => {
            setSelectedUserProfile(user);
          }}
        />
      )}
      </Suspense>
    </div>
    </PlusInfoProvider>
  );
}

export default function App() {
  const theme=useThemeStore(state=>state.theme);
  useEffect(()=>{
    document.documentElement.classList.toggle('dark',theme==='dark');
    document.documentElement.style.colorScheme=theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content',theme==='dark'?'#111216':'#ffffff');
  },[theme]);
  return (
    <ErrorBoundary>
      <HashRouter>
        <Routes>
          <Route path="*" element={isSupabaseConfigured()?<SessionGate><MessengerScreen /></SessionGate>:<ConfigErrorScreen />} />
        </Routes>
      </HashRouter>
    </ErrorBoundary>
  );
}
