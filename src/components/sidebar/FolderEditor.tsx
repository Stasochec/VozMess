import {useAuthStore} from '@/store/useAuthStore'
import {canUseCustomEmoji} from '@/lib/customEmoji'
import { useState } from 'react';
import { Chat } from '@/types';
import { ChatFolder } from '@/store/useSettingsStore';

export function FolderEditor({ chats, folders, onChange, onClose }: { chats: Chat[]; folders: ChatFolder[]; onChange: (folders: ChatFolder[]) => void; onClose: () => void }) {
  const [editing, setEditing] = useState<ChatFolder | null>(null);
  const premium=useAuthStore(s=>canUseCustomEmoji(s.profile))
  const selectFolder = (folder: ChatFolder) => setEditing({ ...folder, chatIds: [...folder.chatIds] });
  return <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 p-3" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-label="Папки чатов" className="w-full max-w-md max-h-[85dvh] bg-surface text-ink rounded-2xl p-4 space-y-4 overflow-y-auto">
      <header className="flex justify-between items-center"><h2 className="font-semibold">Папки чатов</h2><button type="button" aria-label="Закрыть" onClick={onClose}>×</button></header>
      {!editing && <><p className="text-xs text-secondary">Папки сохраняются на этом устройстве.</p>{folders.map(folder => <div key={folder.id} className="flex justify-between gap-2 items-center"><button className="text-sm text-left flex-1 rounded-lg p-2 bg-field" onClick={() => selectFolder(folder)}>{folder.name} · {folder.chatIds.length}</button><button type="button" className="text-xs text-rose-500" onClick={() => onChange(folders.filter(item => item.id !== folder.id))}>Удалить</button></div>)}
        <button type="button" className="text-accent" onClick={() => selectFolder({ id: crypto.randomUUID(), name: '', chatIds: [] })}>+ Новая папка</button></>}
      {editing && <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (!editing.name.trim()) return; onChange([...folders.filter(folder => folder.id !== editing.id), { ...editing, name: editing.name.trim() }]); setEditing(null); }}>
        <input required maxLength={30} placeholder="Название папки" aria-label="Название папки" className="bg-field w-full rounded-xl p-3" value={editing.name} onChange={event => setEditing({ ...editing, name: event.target.value })} />
        {premium&&<label className="block text-sm">Автодобавление · V++<select disabled={!editing.rule&&folders.filter(f=>f.rule).length>=20} className="w-full rounded-lg bg-field p-2" value={editing.rule||''} onChange={e=>setEditing({...editing,rule:e.target.value})}>
        <option value="">Только выбранные</option><option value="unread">Непрочитанные</option><option value="muted">Без звука</option><option value="draft">С черновиками</option><option value="pinned">Закреплённые</option><option value="admin">Где я администратор</option></select></label>}
        <div className="max-h-[45dvh] overflow-y-auto space-y-1">{chats.map(chat => <label key={chat.id} className="flex gap-3 p-2 items-center rounded-lg hover:bg-field cursor-pointer text-sm"><input type="checkbox" checked={editing.chatIds.includes(chat.id)} onChange={event => setEditing({ ...editing, chatIds: event.target.checked ? [...editing.chatIds, chat.id] : editing.chatIds.filter(id => id !== chat.id) })} /><span className="truncate">{chat.is_saved ? 'Избранное' : chat.title || chat.other_user?.display_name || 'Диалог'}</span></label>)}</div>
        <div className="flex justify-end gap-3"><button type="button" onClick={() => setEditing(null)}>Назад</button><button type="submit" className="bg-orange-500 text-black px-4 py-2 rounded-xl">Сохранить</button></div>
      </form>}
    </section>
  </div>;
}
