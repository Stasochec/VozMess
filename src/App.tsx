import React, { useEffect, useState } from 'react';
import { HashRouter, Routes, Route } from 'react-router-dom';
import { Sidebar } from '@/components/sidebar/Sidebar';
import { ChatArea } from '@/components/chat/ChatArea';
import { GodAdminPanel } from '@/components/admin/GodAdminPanel';
import { ProfileModal } from '@/components/auth/ProfileModal';
import { SettingsModal } from '@/components/settings/SettingsModal';
import { NewChatModal } from '@/components/chat/NewChatModal';
import { UserProfileModal } from '@/components/profile/UserProfileModal';
import { GroupProfileModal } from '@/components/profile/GroupProfileModal';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { ConfigErrorScreen } from '@/components/ui/ConfigErrorScreen';
import { Logo } from '@/components/ui/Logo';
import { useAuthStore } from '@/store/useAuthStore';
import { useChatStore } from '@/store/useChatStore';
import { useThemeStore } from '@/store/useThemeStore';
import { usePresenceStore } from '@/store/usePresenceStore';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { ErrorBoundary } from '@/components/ui/ErrorBoundary';
import { Profile, Chat } from '@/types';

function MessengerScreen() {
  const { init: initAuth, user, isInitialLoading } = useAuthStore();
  const { fetchChats, startSession, stopSession, activeChatId, setActiveChatId, accountId } =
    useChatStore();
  const { theme } = useThemeStore();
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
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Initialize auth session on mount
  useEffect(() => {
    initAuth();
  }, []);

  // When user is authenticated, load chats and subscribe to realtime stream
  useEffect(() => {
    if (user && isSupabaseConfigured()) {
      startSession(user.id);
      initPresence(user.id);
    }

    return () => {
      stopSession();
      cleanupPresence();
    };
  }, [user?.id]);

  useEffect(() => {
    setIsGodPanelOpen(false);
    setIsProfileOpen(false);
    setIsSettingsOpen(false);
    setIsNewChatOpen(false);
    setSelectedUserProfile(null);
    setSelectedGroupChat(null);
  }, [user?.id]);

  useEffect(() => {
    document.title = user && accountId === user.id && unreadCount ? `(${unreadCount > 999 ? '999+' : unreadCount}) Vozduxan` : 'Vozduxan';
    return () => { document.title = 'Vozduxan'; };
  }, [user?.id, accountId, unreadCount]);

  // Support Telegram-style group invite links (#group=<chat_id>)
  useEffect(() => {
    if (!user || !isSupabaseConfigured()) return;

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
  }, [user?.id]);

  // 1. STRICT CONFIGURATION CHECK
  // If Supabase credentials are missing or invalid, block access and show config screen
  if (!isSupabaseConfigured()) {
    return <ConfigErrorScreen />;
  }

  // 2. LOADING SCREEN WHILE CHECKING STORED SESSION
  if (isInitialLoading) {
    return (
      <div className="h-[100dvh] w-[100dvw] flex flex-col items-center justify-center bg-[#0F0F12] select-none text-zinc-100 font-sans">
        <div className="flex flex-col items-center gap-6">
          <Logo size="xl" variant="icon-only" />
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-400">
            <span className="w-4 h-4 border-2 border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
            <span>Подключение к Vozduxan Core...</span>
          </div>
        </div>
      </div>
    );
  }

  // 3. STRICT AUTH GATE: NO ACCESS WITHOUT VALID LOGGED IN SESSION
  if (!user) {
    return <AuthScreen />;
  }

  if (accountId !== user.id) {
    return <div className="h-[100dvh] flex items-center justify-center bg-[#0F0F12] text-zinc-400">Подключение…</div>;
  }

  // 4. MAIN MESSENGER INTERFACE
  return (
    <div className="flex flex-col h-[100dvh] w-[100dvw] bg-[#0F0F12] text-zinc-100 overflow-hidden font-sans">
      <div className="flex-1 flex w-full h-full overflow-hidden relative">
        {/* Left Sidebar */}
        <div
          className={`h-full ${
            activeChatId ? 'hidden md:flex' : 'flex w-full md:w-auto'
          }`}
        >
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

        {/* Right Active Chat Pane */}
        <div
          className={`flex-1 h-full ${
            activeChatId ? 'flex w-full' : 'hidden md:flex'
          }`}
        >
          <ChatArea
            key={user.id + ":" + (activeChatId || "empty")}
            onBack={() => setActiveChatId(null)}
            onOpenUserProfile={(user) => setSelectedUserProfile(user)}
            onOpenGroupProfile={(chat) => setSelectedGroupChat(chat)}
          />
        </div>
      </div>

      {inviteError && <div role="alert" className="fixed z-50 bottom-5 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-md flex items-center gap-3 rounded-xl bg-[#24242e] border border-orange-500/40 p-4 text-sm shadow-xl"><span className="flex-1">{inviteError}</span><button onClick={() => setInviteError(null)} className="font-semibold text-orange-400">Закрыть</button></div>}
      {/* Modals */}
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
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HashRouter>
        <Routes>
          <Route path="*" element={<MessengerScreen />} />
        </Routes>
      </HashRouter>
    </ErrorBoundary>
  );
}
