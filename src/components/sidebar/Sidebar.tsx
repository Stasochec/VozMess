import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Menu,
  Search,
  MessageSquareText,
  Edit,
  Crown,
  User,
  Moon,
  Sun,
  LogOut,
  X,
  Clock,
  Sparkles,
  Settings, Archive, ArchiveRestore, Pin, PinOff, Bell, BellOff, Bookmark, MoreVertical, Megaphone, CircleDot, CheckCheck,
} from 'lucide-react';
import { useChatStore } from '@/store/useChatStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useThemeStore } from '@/store/useThemeStore';
import { usePresenceStore } from '@/store/usePresenceStore';
import { Logo } from '@/components/ui/Logo';
import { Avatar } from '@/components/ui/Avatar';
import { UserBadges } from '@/components/ui/Badges';
import { formatChatDate, getRemainingTTL } from '@/lib/dateUtils';
import { Chat, ChatFilter, ChatPreference } from '@/types';
import { MessageSearchModal } from '@/components/chat/MessageSearchModal';

interface SidebarProps {
  onOpenGodPanel: () => void;
  onOpenProfile: () => void;
  onOpenNewChat: () => void;
  onOpenSettings?: (tab?: 'profile' | 'notifications' | 'privacy' | 'appearance' | 'storage') => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  onOpenGodPanel,
  onOpenProfile,
  onOpenNewChat,
  onOpenSettings,
}) => {
  const { chats, activeChatId, setActiveChatId, searchQuery, setSearchQuery, activeFilter, setActiveFilter, isLoadingChats, error, fetchChats, clearError, connection, drafts, outbox, chatPreferences, setChatPreference, openSavedChat } =
    useChatStore();
  const { profile, signOut } = useAuthStore();
  const { theme, toggleTheme } = useThemeStore();
  const { isUserOnline } = usePresenceStore();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [showMessageSearch, setShowMessageSearch] = useState(false);

  const [menuId, setMenuId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuError, setMenuError] = useState('');
  const menuChat = chats.find(chat => chat.id === menuId);
  const menuPref = menuId ? chatPreferences[menuId] : undefined;
  const openMenu = (id: string) => { setMenuError(''); setMenuId(id); };
  const changePreference = async (patch: Partial<Omit<ChatPreference, 'chat_id'>>) => {
    if (!menuId || busy) return;
    setBusy(true);
    if (await setChatPreference(menuId, patch)) {
      if (('archived_at' in patch || patch.marked_unread) && activeChatId === menuId) setActiveChatId(null);
      setMenuId(null);
    } else setMenuError('Не удалось сохранить настройку. Повторите попытку.');
    setBusy(false);
  };

  // Strict God check: only @stasochec with owner role
  const isGod = Boolean(profile?.role === 'owner');

  // Filter chats by folder tab and search query
  const filteredChats = chats.filter((chat) => {
    if (Boolean(chatPreferences[chat.id]?.archived_at) !== (activeFilter === 'archived')) return false;
    if (activeFilter === 'unread' && !chat.unread_count && !chatPreferences[chat.id]?.marked_unread) return false;
    if (activeFilter === 'direct' && chat.type !== 'direct') return false;
    if (activeFilter === 'group' && chat.type !== 'group') return false;
    if (activeFilter === 'channel' && chat.type !== 'channel') return false;

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const titleMatch = (chat.title || '').toLowerCase().includes(q);
      const otherUserMatch =
        (chat.other_user?.display_name || '').toLowerCase().includes(q) ||
        (chat.other_user?.username || '').toLowerCase().includes(q);
      const msgMatch = (chat.last_message?.content || '').toLowerCase().includes(q);
      return titleMatch || otherUserMatch || msgMatch;
    }

    return true;
  }).sort((a,b) => (chatPreferences[b.id]?.pinned_at || "").localeCompare(chatPreferences[a.id]?.pinned_at || ""));

  const getChatDisplayName = (chat: Chat) => {
    if (chat.type === 'direct' && chat.other_user) {
      return chat.other_user.display_name;
    }
    return chat.title || 'Диалог';
  };

  const getChatAvatarSrc = (chat: Chat) => {
    if (chat.type === 'direct' && chat.other_user) {
      return chat.other_user.avatar_url;
    }
    return chat.avatar_url;
  };

  return (
    <aside className="relative flex flex-col h-full w-full md:w-[340px] lg:w-[390px] flex-shrink-0 bg-white dark:bg-[#18181C] border-r border-[#E4E4E7] dark:border-[#26262F] select-none z-20">
      {/* 1. TOP HEADER (Burger, Logo, New Chat) */}
      <div className="flex items-center justify-between px-3.5 py-3 border-b border-[#E4E4E7] dark:border-[#26262F]">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setIsDrawerOpen(true)}
            className="w-11 h-11 grid place-items-center rounded-xl text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-[#25252E] transition-colors"
            title="Главное меню"
          >
            <Menu className="w-5 h-5" />
          </button>

          <Logo size="sm" variant="full" />
        </div>

        <div className="flex items-center gap-1">
          <button title="Избранное" aria-label="Избранное" disabled={busy}
            onClick={async () => { setBusy(true); await openSavedChat(); setBusy(false); }}
            className="p-2 rounded-xl text-[#FF7A00] hover:bg-orange-500/10 disabled:opacity-50">
            <Bookmark className="w-5 h-5" />
          </button>
          <button
            onClick={onOpenNewChat}
            className="p-2 rounded-xl text-zinc-600 dark:text-zinc-400 hover:text-[#FF7A00] hover:bg-zinc-100 dark:hover:bg-[#25252E] transition-colors"
            title="Новый диалог"
          >
            <Edit className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* 2. SEARCH INPUT */}
      <div className="px-3.5 py-2 flex gap-2 items-center">
        <div className="relative min-w-0 flex-1">
          <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3 top-2.5 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Поиск диалогов"
            className="w-full pl-9 pr-8 py-2 bg-zinc-100 dark:bg-[#202027] border border-transparent focus:border-[#FF7A00] dark:focus:border-[#FF7A00] rounded-xl text-[16px] sm:text-sm text-zinc-800 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 transition-all focus:outline-none focus:ring-1 focus:ring-[#FF7A00]"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 top-2.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <button title="Поиск сообщений во всех чатах" aria-label="Поиск сообщений во всех чатах" onClick={() => setShowMessageSearch(true)} className="w-10 h-10 shrink-0 grid place-items-center rounded-xl bg-orange-500/10 text-orange-500 hover:bg-orange-500/20">
          <MessageSquareText className="w-5 h-5" />
        </button>
      </div>
      {showMessageSearch && <MessageSearchModal onClose={() => setShowMessageSearch(false)} />}

      {/* 3. FOLDERS / TABS */}
      <div className="flex px-3 border-b border-[#E4E4E7] dark:border-[#26262F] gap-1 overflow-x-auto no-scrollbar py-1">
        {[
          { id: 'all', label: 'Все чаты' },
          { id: 'direct', label: 'Личные' },
          { id: 'group', label: 'Группы' },
          { id: 'channel', label: 'Каналы' },
          { id: 'unread', label: 'Непрочитанные' },
          { id: 'archived', label: 'Архив' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveFilter(tab.id as ChatFilter)}
            className={`px-3 py-2 rounded-lg text-sm font-semibold whitespace-nowrap transition-all ${
              activeFilter === tab.id
                ? 'bg-[#FF7A00]/15 text-[#FF7A00] dark:bg-[#FF7A00]/20'
                : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-800 dark:hover:text-zinc-200'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {connection !== 'online' && (
        <div className="px-3 py-1 text-center text-[11px] text-orange-500 bg-orange-500/10">
          {connection === 'offline' ? 'Нет подключения' : 'Подключение…'}
        </div>
      )}
      {!activeChatId && error && (
        <div className="px-3 py-2 text-xs text-rose-500 bg-rose-500/10">
          <p>{error}</p>
          <button className="mt-1 underline font-semibold" onClick={() => { clearError(); void fetchChats(); }}>Повторить</button>
        </div>
      )}
      {/* 4. CHAT LIST */}
      <div className="flex-1 overflow-y-auto divide-y divide-transparent">
        {isLoadingChats ? (
          <div className="p-8 text-center text-zinc-400 text-xs flex items-center justify-center gap-2">
            <span className="w-4 h-4 border-2 border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
            <span>Загрузка диалогов...</span>
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="p-8 text-center text-zinc-400 dark:text-zinc-500 text-xs space-y-2">
            <p>{searchQuery.trim() ? "Ничего не найдено" : activeFilter === "archived" ? "Архив пуст" : activeFilter === "unread" ? "Все сообщения прочитаны" : "У вас пока нет активных диалогов"}</p>
            <button
              onClick={onOpenNewChat}
              className="px-3 py-1.5 bg-[#FF7A00] hover:bg-[#E66E00] text-white font-bold text-xs rounded-lg transition-colors shadow-sm"
            >
              Начать новый чат
            </button>
          </div>
        ) : (
          filteredChats.map((chat) => {
            const isActive = activeChatId === chat.id;
            const name = getChatDisplayName(chat);
            const avatarSrc = getChatAvatarSrc(chat);
            const draft = drafts[chat.id];
            const queued = [...outbox].reverse().find(m => m.chat_id === chat.id);
            const ttl = chat.last_message ? getRemainingTTL(chat.last_message.expires_at) : null;

            return (
              <div
                key={chat.id}
                role="button"
                tabIndex={0}
                aria-current={isActive ? "true" : undefined}
                onKeyDown={e => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setActiveChatId(chat.id); } }}
                onClick={() => setActiveChatId(chat.id)}
                onContextMenu={e => { e.preventDefault(); openMenu(chat.id); }}
                className={`flex items-center gap-3 px-3.5 py-3.5 cursor-pointer transition-colors relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-orange-500 ${
                  isActive
                    ? 'bg-[#FFEADC]/60 dark:bg-[#25252E]'
                    : 'hover:bg-zinc-50 dark:hover:bg-[#1E1E24]'
                }`}
              >
                {isActive && (
                  <div className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-8 rounded-r-full bg-[#FF7A00]" />
                )}

                {chat.is_saved ? <div className="w-11 h-11 shrink-0 rounded-full grid place-items-center bg-orange-500 text-white"><Bookmark className="w-5 h-5" /></div> : <Avatar
                  name={name}
                  src={avatarSrc}
                  size="md"
                  isOnline={
                    chat.type === 'direct' && chat.other_user
                      ? isUserOnline(chat.other_user, profile)
                      : false
                  }
                />}

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between mb-1">
                    <div className="flex items-center gap-1.5 min-w-0 pr-1">
                      <span className="font-semibold text-[15px] text-zinc-900 dark:text-zinc-100 truncate">
                        {name}
                      </span>
                      {chatPreferences[chat.id]?.pinned_at && <Pin className="w-3 h-3 shrink-0 text-orange-500" />}
                      {chat.type === 'channel' && <Megaphone className="w-3.5 h-3.5 shrink-0 text-orange-500" />}
                      {chatPreferences[chat.id]?.muted && <BellOff className="w-3 h-3 shrink-0 text-zinc-400" />}
                      {chat.other_user && (
                        <UserBadges
                          role={chat.other_user.role}
                          username={chat.other_user.username}
                          isVerified={chat.other_user.is_verified}
                          hasVozduxPlus={chat.other_user.has_vozdux_plus}
                        />
                      )}
                    </div>
                    {chat.last_message && (
                      <span className="text-[11px] text-zinc-500 dark:text-zinc-400 whitespace-nowrap flex-shrink-0">
                        {formatChatDate(chat.last_message.created_at)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <p
                      className={`truncate text-[13px] pr-2 ${
                        (chat.unread_count && chat.unread_count > 0) || chatPreferences[chat.id]?.marked_unread
                          ? 'text-zinc-900 dark:text-zinc-200 font-semibold'
                          : 'text-zinc-500 dark:text-zinc-400'
                      }`}
                    >
                      {draft ? (
                        <><span className="text-orange-500 font-semibold">Черновик: </span>{draft}</>
                      ) : queued ? (
                        <><span className="text-orange-500 font-semibold">{queued.delivery_status === "failed" ? "Ошибка: " : "Отправка: "}</span>{queued.content || "Вложение"}</>
                      ) : chat.last_message ? (
                        <>
                          {chat.last_message.is_system ? (
                            <span className="text-[#FF7A00] font-semibold mr-1">СИСТЕМА</span>
                          ) : chat.last_message.sender_id === profile?.id ? (
                            <span className="text-zinc-400">Вы: </span>
                          ) : null}
                          {chat.last_message.content || 'Медиафайл'}
                        </>
                      ) : (
                        <span className="italic text-zinc-400">Нет сообщений</span>
                      )}
                    </p>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {ttl && !ttl.expired && ttl.isUrgent && (
                        <span
                          title={`Удалится через ${ttl.label}`}
                          className="inline-flex items-center gap-0.5 text-[9px] font-medium px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-500"
                        >
                          <Clock className="w-2.5 h-2.5" />
                          <span className="tabular-nums">{ttl.label}</span>
                        </span>
                      )}

                      {Boolean(chat.unread_count && chat.unread_count > 0) && (
                        <span className="min-w-[22px] h-[22px] px-1.5 rounded-full bg-[#FF7A00] text-white font-semibold text-xs flex items-center justify-center tabular-nums">
                          {chat.unread_count! > 99 ? '99+' : chat.unread_count}
                        </span>
                      )}
                      {!chat.unread_count && chatPreferences[chat.id]?.marked_unread && <span title="Помечен непрочитанным" aria-label="Помечен непрочитанным" className="w-3 h-3 rounded-full bg-orange-500" />}
                    </div>
                  </div>
                </div>
                <button aria-label={'Действия чата ' + name} aria-expanded={menuId === chat.id} onClick={e => { e.stopPropagation(); openMenu(chat.id); }} className="shrink-0 p-2 -mr-2 rounded-lg text-zinc-400 hover:bg-zinc-500/10"><MoreVertical className="w-4 h-4" /></button>
              </div>
            );
          })
        )}
      </div>

      {menuChat && <div className="fixed inset-0 z-50 bg-black/50 grid place-items-center p-5" onClick={() => { if (!busy) setMenuId(null); }}>
        <section role="dialog" aria-modal="true" aria-label={getChatDisplayName(menuChat)} onClick={e => e.stopPropagation()} className="w-full max-w-xs rounded-2xl bg-white dark:bg-[#202027] text-zinc-800 dark:text-zinc-100 shadow-xl p-3">
          <div className="flex justify-between items-center p-2"><h3 className="font-bold truncate">{getChatDisplayName(menuChat)}</h3><button disabled={busy} aria-label="Закрыть" onClick={() => setMenuId(null)} className="p-2"><X className="w-4 h-4" /></button></div>
          {[
            { title: menuPref?.pinned_at ? 'Открепить' : 'Закрепить', icon: menuPref?.pinned_at ? PinOff : Pin, patch: { pinned_at: menuPref?.pinned_at ? null : new Date().toISOString() } },
            { title: menuPref?.archived_at ? 'Вернуть из архива' : 'В архив', icon: menuPref?.archived_at ? ArchiveRestore : Archive, patch: { archived_at: menuPref?.archived_at ? null : new Date().toISOString() } },
            { title: menuPref?.muted ? 'Включить уведомления' : 'Отключить уведомления', icon: menuPref?.muted ? Bell : BellOff, patch: { muted: !menuPref?.muted } },
            { title: menuPref?.marked_unread ? 'Снять отметку непрочитанного' : 'Пометить непрочитанным', icon: menuPref?.marked_unread ? CheckCheck : CircleDot, patch: { marked_unread: !menuPref?.marked_unread } },
          ].map(({ title, icon: Icon, patch }) => <button key={title} disabled={busy} onClick={() => void changePreference(patch)} className="w-full p-3 flex gap-3 items-center text-sm rounded-xl hover:bg-orange-500/10 disabled:opacity-50"><Icon className="w-4 h-4 text-orange-500" />{title}</button>)}
          {menuError && <p role="alert" className="p-2 text-xs text-rose-500">{menuError}</p>}
        </section>
      </div>}
      {/* 5. SIDE DRAWER MENU */}
      <AnimatePresence>
        {isDrawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsDrawerOpen(false)}
              className="fixed inset-0 z-40 bg-black/60 backdrop-blur-xs"
            />

            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 250 }}
              className="fixed left-0 top-0 bottom-0 w-[300px] sm:w-[320px] bg-white dark:bg-[#18181C] border-r border-[#E4E4E7] dark:border-[#282833] shadow-2xl z-50 flex flex-col justify-between"
            >
              <div>
                {/* Profile Header in Drawer */}
                <div
                  onClick={() => {
                    setIsDrawerOpen(false);
                    if (onOpenSettings) onOpenSettings('profile');
                    else onOpenProfile();
                  }}
                  className="p-5 bg-gradient-to-br from-[#FF9500] to-[#FF5500] text-white cursor-pointer hover:brightness-105 transition-all"
                >
                  <div className="flex items-center justify-between mb-3">
                    <Avatar
                      name={profile?.display_name || 'Vozduxan'}
                      src={profile?.avatar_url}
                      size="lg"
                    />
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        setIsDrawerOpen(false);
                      }}
                      className="p-1 rounded-full text-white/80 hover:text-white hover:bg-white/20 transition-colors"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <h4 className="font-extrabold text-sm text-white">
                        {profile?.display_name || 'Пользователь'}
                      </h4>
                      {profile && (
                        <UserBadges
                          role={profile.role}
                          username={profile.username}
                          isVerified={profile.is_verified}
                          hasVozduxPlus={profile.has_vozdux_plus}
                        />
                      )}
                    </div>
                    <p className="text-xs text-white/85 font-mono">
                      @{profile?.username || 'user'}
                    </p>
                    {profile?.custom_title && (
                      <span className="inline-block mt-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded bg-black/30 text-amber-200">
                        {profile.custom_title}
                      </span>
                    )}
                  </div>
                </div>

                {/* Drawer Items */}
                <div className="py-2 space-y-0.5">
                  {/* «ПАНЕЛЬ БОГА» — ТОЛЬКО ДЛЯ @stasochec, ДЛЯ ДРУГИХ ПОЛНОСТЬЮ ОТСУТСТВУЕТ В DOM */}
                  {isGod && (
                    <button
                      onClick={() => {
                        setIsDrawerOpen(false);
                        onOpenGodPanel();
                      }}
                      className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-black text-amber-500 hover:bg-amber-500/10 transition-colors group"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-400 flex items-center justify-center group-hover:scale-105 transition-transform shadow-[0_0_10px_rgba(255,180,0,0.3)]">
                          <Crown className="w-4 h-4 fill-amber-400" />
                        </div>
                        <span>Панель Бога 👑</span>
                      </div>
                      <span className="text-[10px] uppercase font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-bold">
                        @stasochec
                      </span>
                    </button>
                  )}

                  {/* Profile */}
                  <button
                    onClick={() => {
                      setIsDrawerOpen(false);
                      if (onOpenSettings) onOpenSettings('profile');
                      else onOpenProfile();
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#202027] transition-colors"
                  >
                    <User className="w-4 h-4 text-zinc-400" />
                    <span>Мой профиль</span>
                  </button>

                  {/* Telegram-style General Settings */}
                  <button
                    onClick={() => {
                      setIsDrawerOpen(false);
                      if (onOpenSettings) onOpenSettings('notifications');
                      else onOpenProfile();
                    }}
                    className="w-full flex items-center gap-3 px-4 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#202027] transition-colors"
                  >
                    <Settings className="w-4 h-4 text-[#FF7A00]" />
                    <span>Настройки</span>
                  </button>

                  {/* Theme Switcher */}
                  <button
                    onClick={toggleTheme}
                    className="w-full flex items-center justify-between px-4 py-2.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-[#202027] transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      {theme === 'dark' ? (
                        <Moon className="w-4 h-4 text-[#FF9500]" />
                      ) : (
                        <Sun className="w-4 h-4 text-amber-500" />
                      )}
                      <span>Ночной режим</span>
                    </div>
                    <span className="text-[11px] text-zinc-400">
                      {theme === 'dark' ? 'Вкл' : 'Выкл'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Drawer Footer with Sign Out */}
              <div className="p-4 border-t border-[#E4E4E7] dark:border-[#282833] space-y-2">
                <div className="text-[10px] text-zinc-400 text-center">
                  Vozduxan
                </div>

                <button
                  onClick={() => {
                    signOut();
                    setIsDrawerOpen(false);
                  }}
                  className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl text-xs font-bold text-rose-500 hover:bg-rose-500/10 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Выйти из аккаунта</span>
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </aside>
  );
};
