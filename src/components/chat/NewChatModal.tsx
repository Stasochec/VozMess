import React, { useState, useRef } from 'react';
import { motion } from 'framer-motion';
import { X, UserPlus, Users, Megaphone } from 'lucide-react';
import { useChatStore } from '@/store/useChatStore';
import { useAuthStore } from '@/store/useAuthStore';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';
import { Profile } from '@/types';
import { Avatar } from '@/components/ui/Avatar';
import { UserBadges } from '@/components/ui/Badges';

interface NewChatModalProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenUserProfile?: (user: Profile) => void;
}

export const NewChatModal: React.FC<NewChatModalProps> = ({ isOpen, onClose, onOpenUserProfile }) => {
  const { createDirectChat, createGroupChat, chats } = useChatStore();
  const { profile } = useAuthStore();

  const [tab, setTab] = useState<'direct' | 'group' | 'channel'>('direct');
  const [selectedMembers, setSelectedMembers] = useState<string[]>([]);
  const [memberSearch, setMemberSearch] = useState('');
  const creationRequest = useRef<{ signature: string; id: string } | null>(null);
  const contacts = [...new Map(chats.filter(chat => chat.other_user).map(chat => [chat.other_user!.id, chat.other_user!])).values()];
  const [usernameQuery, setUsernameQuery] = useState('');
  const [groupTitle, setGroupTitle] = useState('');
  const [isSearching, setIsSearching] = useState(false);
  const [isStartingChat, setIsStartingChat] = useState(false);
  const [foundUser, setFoundUser] = useState<Profile | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSearchUser = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = usernameQuery.trim().replace(/^@/, '').toLowerCase();
    if (!clean) return;

    setIsSearching(true);
    setErrorMsg(null);
    setFoundUser(null);

    if (!isSupabaseConfigured()) {
      setIsSearching(false);
      setErrorMsg('База данных не подключена');
      return;
    }

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .ilike('username', clean)
        .neq('id', profile?.id || '')
        .maybeSingle();

      const isSearcherGod =
        profile?.role === 'owner' ||
        profile?.role === 'moderator';

      // If user is hidden and searcher is not admin/god, pretend not found
      if (error || !data || (data.is_hidden && !isSearcherGod)) {
        setErrorMsg(`Пользователь @${clean} не найден`);
        setFoundUser(null);
      } else {
        setFoundUser(data);
      }
    } catch {
      setErrorMsg('Ошибка поиска пользователя');
    } finally {
      setIsSearching(false);
    }
  };

  const handleStartDirectChat = async () => {
    if (!foundUser || isStartingChat) return;
    setIsStartingChat(true);
    setErrorMsg(null);
    try {
      const chatId = await createDirectChat(foundUser);
      if (chatId) {
        onClose();
      } else {
        setErrorMsg('Не удалось создать диалог. Попробуйте еще раз.');
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Ошибка при создании чата';
      setErrorMsg(msg);
    } finally {
      setIsStartingChat(false);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupTitle.trim() || isStartingChat || tab === 'direct') return;
    setIsStartingChat(true);
    setErrorMsg(null);
    try {
      const signature = JSON.stringify([tab, groupTitle.trim(), [...selectedMembers].sort()]);
      if (creationRequest.current?.signature !== signature) creationRequest.current = { signature, id: crypto.randomUUID() };
      const chatId = await createGroupChat(groupTitle.trim(), selectedMembers, tab, creationRequest.current.id);
      if (chatId) onClose();
      else setErrorMsg('Не удалось создать чат. Попробуйте ещё раз.');
    } catch (err: unknown) {
      const msg = err instanceof Error && err.message.includes('Member invitation unavailable') ? 'Один из выбранных пользователей ограничил приглашения.' : 'Ошибка создания чата. Попробуйте ещё раз.';
      setErrorMsg(msg);
    } finally {
      setIsStartingChat(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget && !isStartingChat) onClose();
      }}
      className="mobile-sheet fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 15 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95 }}
        className="w-full max-w-md max-h-[90dvh] bg-surface border border-line rounded-2xl shadow-2xl overflow-y-auto text-ink"
      >
        <div className="px-6 py-4 bg-surface border-b border-line flex items-center justify-between">
          <h3 className="font-semibold text-lg text-ink">Новый диалог</h3>
          <button
            disabled={isStartingChat} onClick={onClose}
            className="p-1 rounded-lg text-secondary hover:text-ink hover:bg-hover transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tab switcher */}
        <div className="p-1 mx-3 my-4 bg-field rounded-xl flex border border-line">
          <button
            disabled={isStartingChat} onClick={() => { setTab('direct'); setErrorMsg(null); }}
            className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-1.5 ${
              tab === 'direct'
                ? 'bg-selected text-accent'
                : 'text-secondary hover:text-ink'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Личный</span>
          </button>
          <button
            disabled={isStartingChat} onClick={() => { setTab('group'); setErrorMsg(null); }}
            className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all flex items-center justify-center gap-1.5 ${
              tab === 'group'
                ? 'bg-selected text-accent'
                : 'text-secondary hover:text-ink'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Группа</span>
          </button>
          <button disabled={isStartingChat} onClick={() => { setTab('channel'); setErrorMsg(null); }} className={`flex-1 py-2.5 rounded-lg text-sm font-semibold flex items-center justify-center gap-1.5 ${tab === 'channel' ? 'bg-selected text-accent' : 'text-secondary hover:text-ink'}`}>
            <Megaphone className="w-3.5 h-3.5" /><span>Канал</span>
          </button>
        </div>

        <div key={tab} className="slide-in px-4 pb-5 space-y-4">
          {tab === 'direct' ? (
            <div className="space-y-3">
              <form onSubmit={handleSearchUser} className="flex gap-2">
                <input
                  type="text"
                  value={usernameQuery}
                  onChange={(e) => setUsernameQuery(e.target.value)}
                  aria-label="Имя пользователя" placeholder="@username"
                  className="min-w-0 flex-1 px-3.5 py-2.5 bg-field border border-line rounded-xl text-sm text-ink placeholder-secondary focus:outline-none focus:border-[#FF7A00]"
                />
                <button
                  type="submit"
                  disabled={isSearching}
                  className="px-4 py-2.5 bg-brand-500 hover:bg-[#E66E00] text-[#281705] font-semibold text-sm rounded-xl transition-colors"
                >
                  {isSearching ? '...' : 'Найти'}
                </button>
              </form>

              {errorMsg && <p className="text-sm text-rose-700 dark:text-rose-400">{errorMsg}</p>}

              {foundUser && (
                <div className="p-3.5 rounded-xl bg-field border border-line flex flex-wrap gap-3 items-center justify-between">
                  <div
                    onClick={() => {
                      if (onOpenUserProfile) {
                        onClose();
                        onOpenUserProfile(foundUser);
                      }
                    }}
                    className="flex items-center gap-3 cursor-pointer group min-w-0 max-w-full"
                    title="Посмотреть профиль"
                  >
                    <Avatar name={foundUser.display_name} src={foundUser.avatar_url} size="md" />
                    <div className="min-w-0 truncate">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-sm text-ink truncate group-hover:text-accent transition-colors">
                          {foundUser.display_name}
                        </span>
                        <UserBadges
                          role={foundUser.role}
                          username={foundUser.username}
                          isVerified={foundUser.is_verified}
                          hasVozduxPlus={foundUser.has_vozdux_plus}
                          isHidden={foundUser.is_hidden}
                        />
                      </div>
                      <span className="text-[13px] text-accent">@{foundUser.username}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleStartDirectChat}
                    disabled={isStartingChat}
                    className="px-3.5 py-1.5 bg-brand-500 hover:bg-[#E66E00] disabled:opacity-50 text-[#281705] text-sm font-semibold rounded-lg transition-colors shadow-sm flex items-center gap-1.5 cursor-pointer"
                  >
                    {isStartingChat ? (
                      <>
                        <span className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        <span>Открытие...</span>
                      </>
                    ) : (
                      'Написать'
                    )}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <form onSubmit={handleCreateGroup} className="space-y-3">
              <div>
                <label className="block text-sm font-semibold text-secondary mb-1">
                  {tab === 'channel' ? 'Название канала' : 'Название группы'}
                </label>
                <input
                  type="text"
                  required
                  maxLength={100}
                  disabled={isStartingChat}
                  value={groupTitle}
                  onChange={(e) => setGroupTitle(e.target.value)}
                  placeholder="Например: Vozduxan Dev Team"
                  className="w-full px-3.5 py-2.5 bg-field border border-line rounded-xl text-sm text-ink placeholder-secondary focus:outline-none focus:border-[#FF7A00]"
                />
              </div>
              {tab === 'channel' && <p className="text-sm text-secondary">В канале публикуют сообщения только владелец и администраторы. Вступление по приглашению.</p>}
              <div className="space-y-2">
                <label className="text-sm font-semibold text-secondary">{tab === 'channel' ? 'Подписчики' : 'Участники'} ({selectedMembers.length})</label>
                <input value={memberSearch} onChange={e => setMemberSearch(e.target.value)} placeholder="Поиск в личных чатах" className="w-full rounded-xl bg-field border border-line px-3 py-2 text-sm outline-none focus:border-orange-500" />
                <div className="max-h-40 overflow-y-auto">
                  {contacts.filter(p => (p.display_name + ' ' + p.username).toLocaleLowerCase().includes(memberSearch.trim().toLocaleLowerCase())).map(p => <label key={p.id} className="flex items-center gap-2 p-2 hover:bg-hover rounded-lg cursor-pointer">
                    <input disabled={isStartingChat} type="checkbox" className="accent-orange-500" checked={selectedMembers.includes(p.id)} onChange={e => setSelectedMembers(ids => e.target.checked ? [...ids, p.id].slice(0,100) : ids.filter(id => id !== p.id))} />
                    <Avatar size="sm" name={p.display_name} src={p.avatar_url} /><span className="text-sm min-w-0 truncate">{p.display_name} <span className="text-secondary">@{p.username}</span></span>
                  </label>)}
                  {contacts.length === 0 && <p className="text-sm text-secondary py-2">Из личных чатов можно выбрать участников или пригласить их позже по ссылке.</p>}
                </div>
              </div>
              {errorMsg && <p role="alert" className="text-sm text-rose-700 dark:text-rose-400">{errorMsg}</p>}
              <button
                type="submit"
                disabled={isStartingChat}
                className="w-full py-2.5 disabled:opacity-50 bg-brand-500 hover:bg-[#E66E00] text-[#281705] font-semibold text-sm rounded-xl transition-colors"
              >
                {isStartingChat ? 'Создание…' : tab === 'channel' ? 'Создать канал' : 'Создать группу'}
              </button>
            </form>
          )}
        </div>
      </motion.div>
    </div>
  );
};
