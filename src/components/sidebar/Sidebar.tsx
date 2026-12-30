import {NEWS_ID} from '@/lib/news'
import {BadgeCheck as NewsMark} from 'lucide-react'
import {canUseCustomEmoji} from '@/lib/customEmoji'
import {look,PlusStatus,useExtras} from '@/lib/plus'
import type {ChatFolder as Folder} from '@/store/useSettingsStore'
import {securePreview} from '@/lib/securePreview';
import type {Message as PreviewMessage} from '@/types';
function LastText({message,account}:{message:PreviewMessage;account:string}){
 const [text,setText]=useState('')
 useEffect(()=>{
 let active=true;
 if(account)void securePreview(message,account).then(t=>{if(active)setText(t)}).catch(()=>{if(active)setText('Новое сообщение')});
 return ()=>{active=false}
 },[message.id,account])
 return <>{text}</>
}
import {useEffect} from 'react';
import {isPushEnabled} from '@/lib/push';
import { messagePreview } from '@/lib/messagePreview';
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
  MessageCircle,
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
import { Chat, ChatPreference } from '@/types';
import { MessageSearchModal } from '@/components/chat/MessageSearchModal';
import { useSettingsStore, ChatFolder } from '@/store/useSettingsStore';
import { FolderEditor } from './FolderEditor';

const emptyFolders: ChatFolder[] = [];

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
  const [suggestPush,setSuggestPush]=useState(false);
  useEffect(()=>{
    if(!matchMedia('(pointer: coarse)').matches||localStorage.getItem('vozdux-hide-push'))return;
    const check=()=>void isPushEnabled().then(enabled=>setSuggestPush(!enabled)).catch(()=>{});
    check();
    window.addEventListener('focus',check);
    return ()=>window.removeEventListener('focus',check);
  },[]);
  const { profile, signOut } = useAuthStore();
  const folders = useSettingsStore(state => profile ? state.folders[profile.id] || emptyFolders : emptyFolders);
  const setFolders = useSettingsStore(state => state.setFolders);
  const [customFolderId, setCustomFolderId] = useState<string | null>(null);
  const [folderEditorOpen, setFolderEditorOpen] = useState(false);
  const customFolder = folders.find(folder => folder.id === customFolderId);
  const { theme, toggleTheme } = useThemeStore();
  const { isUserOnline } = usePresenceStore();

  const [isDrawerOpen, setIsDrawerOpen] = useState(false);
  const [showMessageSearch, setShowMessageSearch] = useState(false);

  const [menuId, setMenuId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuError, setMenuError] = useState('');
  const menuChat = chats.find(chat => chat.id === menuId);
  const menuPref = menuId ? chatPreferences[menuId] : undefined;
  React.useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busy) { setMenuId(null); setIsDrawerOpen(false); }
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [busy]);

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

  const lab=useExtras(s=>s.lab&&s.owner===profile?.id)
  const belongs=(folder:Folder,chat:Chat)=>{
    if(folder.chatIds.includes(chat.id))return true
    if(!canUseCustomEmoji(profile))return false
    const pref=chatPreferences[chat.id]
    switch(folder.rule){
      case 'muted':return !!pref?.muted
      case 'draft':return !!drafts[chat.id]
      case 'unread':return !!chat.unread_count||!!pref?.marked_unread
      case 'pinned':return !!pref?.pinned_at
      case 'admin':return chat.my_role==='admin'||chat.my_role==='owner'
      default:return false
    }
  }
  // Filter chats by folder tab and search query
  const filteredChats = chats.filter((chat) => {
    if (customFolder && !belongs(customFolder,chat)) return false;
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
    <aside className="inbox">
      <header className="inbox-header">
        <button className="tool" aria-label="Главное меню" title="Главное меню" onClick={() => setIsDrawerOpen(true)}><Menu /></button>
        <Logo size={30} className="mr-auto" />
        <button className="tool" title="Избранное" aria-label="Избранное" disabled={busy}
          onClick={async () => { setBusy(true); await openSavedChat(); setBusy(false); }}><Bookmark /></button>
        <button className="tool compose" title="Новый диалог" aria-label="Новый диалог" onClick={onOpenNewChat}><Edit /></button>
      </header>

      {suggestPush&&<div className="flex items-center px-3 text-sm text-accent bg-selected">
        <button className="flex-1 text-left py-3" onClick={()=>{setSuggestPush(false);onOpenSettings?.('notifications')}}>Включить уведомления в фоне</button>
        <button className="w-11 h-11" aria-label="Скрыть подсказку" onClick={()=>{localStorage.setItem('vozdux-hide-push','1');setSuggestPush(false)}}>×</button>
      </div>}
      <div className="inbox-search">
        <Search size={18} />
        <input type="search" value={searchQuery} onChange={e => setSearchQuery(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && searchQuery.trim()) setShowMessageSearch(true);
            if (e.key === 'Escape') setSearchQuery('');
          }} aria-label="Поиск диалогов" placeholder="Поиск" />
        <button className="tool" title="Поиск сообщений во всех чатах" aria-label="Поиск сообщений во всех чатах" onClick={() => setShowMessageSearch(true)}>
          <MessageSquareText />
        </button>
      </div>
      {showMessageSearch && <MessageSearchModal initialQuery={searchQuery} onClose={() => setShowMessageSearch(false)} />}
      <nav aria-label="Фильтры чатов" className="folders">
        {([
          { id: 'all', label: 'Все' },
          { id: 'direct', label: 'Личные' },
          { id: 'group', label: 'Группы' },
          { id: 'channel', label: 'Каналы' },
          { id: 'unread', label: 'Непрочитанные', icon: CircleDot },
          { id: 'archived', label: 'Архив', icon: Archive },
        ] as const).map(tab => (
          <button key={tab.id} onClick={() => { setCustomFolderId(null); setActiveFilter(tab.id); }}
            aria-pressed={activeFilter === tab.id} aria-label={tab.label} title={tab.label}>
            {'icon' in tab ? <tab.icon size={18} /> : tab.label}
            {activeFilter === tab.id && <motion.span className="folder-indicator" layoutId="folder-indicator"
              transition={{ type: 'spring', stiffness: 440, damping: 36 }} />}
          </button>
        ))}
      </nav>
      <div className="flex gap-2 items-center px-3 pb-1 overflow-x-auto text-xs border-b border-line">
        {folders.map(folder => <button key={folder.id} type="button" aria-pressed={customFolderId === folder.id} onClick={() => { setActiveFilter('all'); setCustomFolderId(folder.id); }} className={'shrink-0 rounded-lg px-2 py-1 ' + (customFolderId === folder.id ? 'bg-orange-500/15 text-accent' : 'text-secondary')}>{folder.name}{lab&&<b className="ml-1.5 text-accent">{chats.filter(c=>belongs(folder,c)).reduce((n,c)=>n+(c.unread_count||0),0)||''}</b>}</button>)}
        <button type="button" className="shrink-0 text-secondary px-2 py-1" onClick={() => setFolderEditorOpen(true)}>+ Папки</button>
      </div>
      {folderEditorOpen && profile && <FolderEditor chats={chats} folders={folders} onChange={next => setFolders(profile.id, next)} onClose={() => setFolderEditorOpen(false)} />}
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
      <div className="inbox-list slide-in" key={activeFilter}>
        {isLoadingChats ? (
          <div className="p-8 text-center text-secondary text-sm flex items-center justify-center gap-2">
            <span className="w-4 h-4 border-2 border-[#FF7A00] border-t-transparent rounded-full animate-spin" />
            <span>Загрузка диалогов...</span>
          </div>
        ) : filteredChats.length === 0 ? (
          <div className="inbox-empty">
            <MessageCircle size={36} strokeWidth={1.5} />
            <p>{searchQuery.trim() ? "Диалоги не найдены" : activeFilter === "archived" ? "Архив пуст" : activeFilter === "unread" ? "Все сообщения прочитаны" : "Здесь появятся ваши чаты"}</p>
            {searchQuery.trim() ? <button onClick={() => setShowMessageSearch(true)}>Искать в сообщениях</button> :
              <button onClick={onOpenNewChat}>Начать новый чат</button>}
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
              <div key={chat.id} className="dialog-row" data-active={isActive} onContextMenu={e => { e.preventDefault(); openMenu(chat.id); }}>
                <div className="dialog-main relative isolate">
                <button type="button" className="absolute inset-0 z-10 rounded-lg" aria-label={`Открыть чат ${name}`} aria-current={isActive ? 'true' : undefined} onClick={() => setActiveChatId(chat.id)} />
                {chat.id===NEWS_ID?<div className="w-12 h-12 shrink-0 grid place-items-center"><Logo size={46} variant="icon-only"/></div>:chat.is_saved ? <div className="w-12 h-12 shrink-0 rounded-full grid place-items-center bg-orange-500 text-white"><Bookmark className="w-5 h-5" /></div> : <Avatar
                  name={name}
                  profile={chat.other_user} src={avatarSrc}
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
                      <span data-tone={look(chat.other_user).tone} className="font-semibold text-[15px] text-zinc-900 dark:text-zinc-100 truncate">
                        {name}
                      </span>
                      {chatPreferences[chat.id]?.pinned_at && <Pin className="w-3 h-3 shrink-0 text-orange-500" />}
                      {chat.id===NEWS_ID?<span title="Официальный канал разработчика"><NewsMark aria-label="Официальный канал" size={18} className="fill-orange-500 text-white shrink-0"/></span>:chat.type === 'channel' && <Megaphone className="w-3.5 h-3.5 shrink-0 text-orange-500" />}
                      {chatPreferences[chat.id]?.muted && <BellOff className="w-3 h-3 shrink-0 text-zinc-400" />}
                      {chat.other_user && (
                        <><PlusStatus profile={chat.other_user}/><UserBadges variant={look(chat.other_user).badge}
                          role={chat.other_user.role}
                          username={chat.other_user.username}
                          isVerified={chat.other_user.is_verified}
                          hasVozduxPlus={chat.other_user.has_vozdux_plus}
                        /></>
                      )}
                    </div>
                    {chat.last_message && (
                      <span className="dialog-time">
                        {formatChatDate(chat.last_message.created_at)}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between text-xs">
                    <p
                      className={`truncate text-sm pr-2 ${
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
                          {chat.id===NEWS_ID?null:chat.last_message.is_system ? (
                            <span className="text-[#FF7A00] font-semibold mr-1">Объявление</span>
                          ) : chat.last_message.sender_id === profile?.id ? (
                            <span className="text-zinc-400">Вы: </span>
                          ) : null}
                          {chat.last_message.is_secure?<LastText key={chat.last_message.id} message={chat.last_message} account={profile?.id||''}/>:messagePreview(chat.last_message.content) || (chat.last_message.gif ? `GIF · ${chat.last_message.gif.title}` : chat.last_message.media_name) || (chat.last_message.media_type === 'image' ? 'Фото' : 'Вложение')}
                        </>
                      ) : (
                        chat.id===NEWS_ID?'Новости разработки и анонсы':'Нет сообщений'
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
                        <span className="unread-count" data-muted={chatPreferences[chat.id]?.muted}>
                          {chat.unread_count! > 99 ? '99+' : chat.unread_count}
                        </span>
                      )}
                      {!chat.unread_count && chatPreferences[chat.id]?.marked_unread && <span title="Помечен непрочитанным" aria-label="Помечен непрочитанным" className="w-3 h-3 rounded-full bg-orange-500" />}
                    </div>
                  </div>
                </div>
                </div>
                <button aria-label={'Действия чата ' + name} aria-expanded={menuId === chat.id}
                  onClick={() => openMenu(chat.id)} className="row-actions"><MoreVertical size={18} /></button>
              </div>
            );
          })
        )}
      </div>

      {menuChat && <div className="mobile-sheet fixed inset-0 z-50 bg-black/50 grid place-items-center p-5" onClick={() => { if (!busy) setMenuId(null); }}>
        <section role="dialog" aria-modal="true" aria-label={getChatDisplayName(menuChat)} onClick={e => e.stopPropagation()} className="pop-in w-full max-w-xs rounded-2xl bg-surface text-zinc-800 dark:text-zinc-100 shadow-xl p-3">
          <div className="flex justify-between items-center p-2"><h3 className="font-bold truncate">{getChatDisplayName(menuChat)}</h3><button disabled={busy} aria-label="Закрыть" onClick={() => setMenuId(null)} className="p-2"><X className="w-4 h-4" /></button></div>
          {[
            { title: menuPref?.pinned_at ? 'Открепить' : 'Закрепить', icon: menuPref?.pinned_at ? PinOff : Pin, patch: { pinned_at: menuPref?.pinned_at ? null : new Date().toISOString() } },
            { title: menuPref?.archived_at ? 'Вернуть из архива' : 'В архив', icon: menuPref?.archived_at ? ArchiveRestore : Archive, patch: { archived_at: menuPref?.archived_at ? null : new Date().toISOString() } },
            { title: menuPref?.muted ? 'Включить уведомления' : 'Отключить уведомления', icon: menuPref?.muted ? Bell : BellOff, patch: { muted: !menuPref?.muted } },
            { title: menuPref?.marked_unread ? 'Снять отметку непрочитанного' : 'Пометить непрочитанным', icon: menuPref?.marked_unread ? CheckCheck : CircleDot, patch: { marked_unread: !menuPref?.marked_unread } },
          ].map(({ title, icon: Icon, patch }) => <button key={title} disabled={busy} onClick={() => void changePreference(patch)} className="w-full p-3 flex gap-3 items-center text-sm rounded-xl hover:bg-orange-500/10 disabled:opacity-50"><Icon className="w-4 h-4 text-orange-500" />{title}</button>)}
          <label className="flex items-center justify-between gap-2 p-3 text-sm">Звук чата<select className="bg-field rounded-lg p-1" disabled={busy} value={menuPref?.sound || 'default'} onChange={event => void changePreference({ sound: event.target.value as ChatPreference['sound'] })}><option value="default">Обычный</option><option value="soft">Мягкий</option><option value="none">Без звука</option></select></label>
          {menuError && <p role="alert" className="p-2 text-xs text-rose-500">{menuError}</p>}
        </section>
      </div>}
      <AnimatePresence>
        {isDrawerOpen && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          transition={{ duration: 0.15 }} className="drawer-mask" onClick={() => setIsDrawerOpen(false)}>
          <motion.div role="dialog" aria-modal="true" aria-label="Главное меню" className="drawer"
            initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ duration: 0.2, ease: 'easeOut' }}
            onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-start">
              <Avatar profile={profile} name={profile?.display_name || 'Vozduxan'} src={profile?.avatar_url} size="lg" />
              <button className="tool" aria-label="Закрыть меню" onClick={() => setIsDrawerOpen(false)}><X /></button>
            </div>
            <div className="flex gap-2 items-center mt-3 font-semibold">
              <span className="truncate">{profile?.display_name}</span>
              {profile && <UserBadges role={profile.role} username={profile.username} isVerified={profile.is_verified}
                hasVozduxPlus={profile.has_vozdux_plus} customTitle={profile.custom_title} />}
            </div>
            <p className="text-sm text-[var(--secondary)] truncate">@{profile?.username}</p>
            <nav>
              <button onClick={() => { setIsDrawerOpen(false); onOpenSettings ? onOpenSettings('profile') : onOpenProfile(); }}><User />Мой профиль</button>
              <button onClick={() => { setIsDrawerOpen(false); void openSavedChat(); }}><Bookmark />Избранное</button>
              <button onClick={() => { setIsDrawerOpen(false); setCustomFolderId(null); setActiveFilter('archived'); }}><Archive />Архив</button>
              <button onClick={() => { setIsDrawerOpen(false); setCustomFolderId(null); setActiveFilter('unread'); }}><CircleDot />Непрочитанные</button>
              <button onClick={() => { setIsDrawerOpen(false); onOpenSettings ? onOpenSettings('notifications') : onOpenProfile(); }}><Settings />Настройки</button>
              <button onClick={toggleTheme}>{theme === 'dark' ? <Sun /> : <Moon />}{theme === 'dark' ? 'Светлая тема' : 'Тёмная тема'}</button>
              {isGod && <button onClick={() => { setIsDrawerOpen(false); onOpenGodPanel(); }}><Crown />Панель Бога</button>}
            </nav>
            <button className="drawer-exit" onClick={() => { if (window.confirm('Выйти из аккаунта?')) void signOut(); }}><LogOut />Выйти из аккаунта</button>
          </motion.div>
        </motion.div>}
      </AnimatePresence>
    </aside>
  );
};
