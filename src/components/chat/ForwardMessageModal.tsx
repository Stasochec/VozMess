import { messagePreview } from '@/lib/messagePreview';
import React, { useRef, useState } from 'react';
import { Bookmark, Search, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { useChatStore } from '@/store/useChatStore';
import { useAuthStore } from '@/store/useAuthStore';
import { supabase } from '@/lib/supabase';
import { buildMediaPath, CHAT_MEDIA_BUCKET, mediaExtension, storageMediaPath } from '@/lib/storage';
import { Message } from '@/types';

export function ForwardMessageModal({ messages, onClose, onSuccess }: { messages: Message[]; onClose: () => void; onSuccess?: () => void }) {
  const chats = useChatStore(state => state.chats);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const requests = useRef(new Map<string, { id: string; path?: string; uploaded: boolean }>());
  const forwarding = useRef(false);
  const userId = useAuthStore(state => state.user?.id);
  const targetChats = chats.filter(chat => chat.type !== 'channel' || chat.my_role === 'owner' || chat.my_role === 'admin');
  const saved = targetChats.find(chat => chat.is_saved);
  const query = search.trim().toLocaleLowerCase();

  async function forward(targetId?: string) {
    if (forwarding.current || !userId) return;
    forwarding.current = true;
    setBusy(true);
    setError('');
    try {
      if (!targetId) {
        const { data, error } = await supabase.rpc('get_or_create_saved_chat');
        if (error || !data) throw error || new Error('Избранное недоступно');
        targetId = String(data);
      }
      const target = targetId;
      const assertSession = () => {
        if (useAuthStore.getState().user?.id !== userId) throw new Error('Сессия завершена');
      };
      assertSession();
      if (!messages.length || messages.length > 50) throw new Error('Выберите от 1 до 50 сообщений');
      const items: { source_id: string; message_id: string; media_path: string | null }[] = [];
      for (const message of messages) {
        const key = target + ':' + message.id;
        let request = requests.current.get(key);
        if (!request) {
          const id = crypto.randomUUID();
          request = { id, uploaded: false };
          if (message.media_url) request.path = buildMediaPath(target, userId, id + '.' + mediaExtension(message.media_name || message.media_url));
          requests.current.set(key, request);
        }
        if (request.path && !request.uploaded) {
          const source = storageMediaPath(message.media_url!);
          if (!source) throw new Error('Вложение недоступно для пересылки');
          assertSession();
          const { data, error } = await supabase.storage.from(CHAT_MEDIA_BUCKET).download(source);
          if (error || !data) throw error || new Error('Вложение недоступно');
          assertSession();
          const upload = await supabase.storage.from(CHAT_MEDIA_BUCKET).upload(request.path, data, {
            upsert: false, contentType: data.type || 'application/octet-stream',
          });
          if (upload.error && !/already exists|duplicate/i.test(upload.error.message)) throw upload.error;
          request.uploaded = true;
        }
        items.push({ source_id: message.id, message_id: request.id, media_path: request.path ?? null });
      }
      assertSession();
      const result = await supabase.rpc('forward_messages', { p_target_id: target, p_items: items });
      if (result.error || !Array.isArray(result.data) || result.data.length !== items.length) throw result.error || new Error('Сервер не подтвердил пересылку');
      assertSession();
      onSuccess?.();
      await useChatStore.getState().fetchChats();
      assertSession();
      const store = useChatStore.getState();
      if (store.chats.some(chat => chat.id === target)) {
        store.setActiveFilter(store.chatPreferences[target]?.archived_at ? 'archived' : 'all');
        if (store.activeChatId === target) await store.fetchMessages(target);
        else store.setActiveChatId(target);
      }
      onClose();
    } catch {
      setError('Не удалось переслать. Проверьте подключение и доступность сообщения.');
    } finally {
      forwarding.current = false;
      setBusy(false);
    }
  }

  return <div className="mobile-sheet forward-sheet fixed inset-0 z-[95] bg-black/60 grid place-items-center p-4" onClick={() => { if (!busy) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label="Переслать сообщение" onClick={e => e.stopPropagation()} className="bg-surface text-ink w-full max-w-sm rounded-2xl shadow-xl overflow-hidden">
      <header className="flex items-center justify-between px-4 py-3 border-b border-zinc-500/15">
        <h2 className="font-bold">{messages.length === 1 ? 'Переслать сообщение' : 'Переслать сообщения'}</h2>
        <button aria-label="Закрыть" disabled={busy} onClick={onClose} className="p-2"><X className="w-5 h-5" /></button>
      </header>
      <div className="px-4 py-3 border-b border-zinc-500/15">
        <p className="text-xs text-zinc-400 truncate mb-2">{messages.length === 1 ? messagePreview(messages[0].content) || messages[0].gif?.title || messages[0].media_name || 'Вложение' : 'Выбрано сообщений: ' + messages.length}</p>
        <label className="flex items-center gap-2 px-3 rounded-xl bg-zinc-500/10"><Search className="w-4 h-4 text-zinc-400" /><input autoFocus value={search} onChange={e => setSearch(e.target.value)} placeholder="Кому переслать?" className="py-3 bg-transparent min-w-0 flex-1 outline-none text-sm" /></label>
      </div>
      <div className="max-h-[45vh] overflow-y-auto p-2">
        {!saved && 'избранное'.includes(query) && <button disabled={busy} onClick={() => void forward()} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-orange-500/10 disabled:opacity-50"><span className="w-10 h-10 grid place-items-center bg-orange-500 rounded-full text-white"><Bookmark className="w-5 h-5" /></span><span className="font-medium text-sm">Избранное</span></button>}
        {targetChats.map(chat => {
          const title = chat.other_user?.display_name || chat.title || 'Диалог';
          if (!title.toLocaleLowerCase().includes(query) && !chat.other_user?.username?.toLowerCase().includes(query)) return null;
          return <button key={chat.id} disabled={busy} onClick={() => void forward(chat.id)} className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-orange-500/10 disabled:opacity-50 text-left"><Avatar name={title} src={chat.other_user?.avatar_url || chat.avatar_url} size="md" /><span className="text-sm font-medium truncate">{title}</span></button>;
        })}
      </div>
      {busy && <p className="px-4 py-3 text-xs text-orange-500">Пересылка…</p>}
      {error && <p role="alert" className="px-4 py-3 text-xs text-rose-500">{error}</p>}
    </section>
  </div>;
}
