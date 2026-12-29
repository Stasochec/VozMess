import Picker, { EmojiStyle, Theme, SuggestionMode } from 'emoji-picker-react';
import russianData from 'emoji-picker-react/data/emojis-ru';
import { useThemeStore } from '@/store/useThemeStore';
import { useAuthStore } from '@/store/useAuthStore';
import { useState, useEffect, lazy, Suspense } from 'react';
import { Lock, Search } from 'lucide-react';
import { canUseCustomEmoji, customEmojiPack, emojiToken } from '@/lib/customEmoji';
import { EmojiGlyph } from './CustomEmoji';
import { VozduxPlusBadge } from '@/components/ui/Badges';
import type { GifMedia } from '@/types';
import { supabase, isSupabaseConfigured } from '@/lib/supabase';

const GifPicker = lazy(() => import('./GifPicker'));

export default function EmojiPicker({ onSelect, onGifSelect }: { onSelect: (emoji: string) => void; onGifSelect?: (gif: GifMedia) => void }) {
  const theme = useThemeStore(state => state.theme);
  const premium = useAuthStore(state => canUseCustomEmoji(state.profile));
  const [tab, setTab] = useState<'emoji' | 'premium' | 'gif'>('emoji');
  const [query, setQuery] = useState('');
  const userId = useAuthStore(state => state.user?.id);
  useEffect(() => {
    if (!userId || !isSupabaseConfigured()) return;
    let current = true;
    void supabase.from('profiles').select('has_vozdux_plus,role').eq('id', userId).maybeSingle().then(({ data, error }) => {
      if (!current || error || !data) return;
      useAuthStore.setState(state => state.user?.id === userId && state.profile ? { profile: { ...state.profile, ...data } } : state);
    });
    return () => { current = false; };
  }, [userId]);
  return <div className="emoji-catalog bg-surface rounded-2xl overflow-hidden text-ink">
    <nav className="emoji-catalog-tabs" aria-label="Каталог эмодзи и GIF">
      <button type="button" aria-pressed={tab === 'emoji'} onClick={() => setTab('emoji')}>Эмодзи</button>
      <button type="button" aria-pressed={tab === 'premium'} onClick={() => setTab('premium')}><VozduxPlusBadge size={17} /> Vozdux++ {!premium && <Lock size={12} />}</button>
      {onGifSelect && <button type="button" aria-pressed={tab === 'gif'} onClick={() => setTab('gif')}>GIF</button>}
    </nav>
    {tab === 'emoji' && <Picker
    emojiData={russianData}
    emojiStyle={EmojiStyle.NATIVE}
    theme={theme === 'dark' ? Theme.DARK : Theme.LIGHT}
    suggestedEmojisMode={SuggestionMode.RECENT}
    autoFocusSearch={false}
    lazyLoadEmojis
    width="100%"
    height="min(330px, 53dvh)"
    previewConfig={{ showPreview: false }}
    className="vozdux-emoji-picker"
    onEmojiClick={data => onSelect(data.emoji)}
    />}
    {tab === 'premium' && <div className="premium-picker-content">
      <label className="flex items-center gap-2 rounded-lg bg-field m-2 p-2"><Search size={18} className="text-secondary" /><input aria-label="Поиск эмодзи Vozdux++" placeholder="Поиск в наборе" className="bg-transparent min-w-0 flex-1 text-sm outline-none" value={query} onChange={event => setQuery(event.target.value)} /></label>
      {!premium && <div className="mx-2 mb-1 p-2 rounded-lg bg-orange-500/10 text-xs text-accent flex items-start gap-2"><Lock size={15} className="shrink-0 mt-0.5" /><span>Отправка этих эмодзи доступна подписчикам Vozdux++. Все участники могут видеть их в чате.</span></div>}
      <div className="grid grid-cols-4 sm:grid-cols-5 gap-1 px-2 pb-2 overflow-y-auto max-h-[min(270px,43dvh)]">
        {customEmojiPack.filter(emoji => `${emoji.name} ${emoji.keywords}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())).map(emoji => <button type="button" key={emoji.id} disabled={!premium} aria-label={emoji.name} title={emoji.name} onClick={() => onSelect(emojiToken(emoji.id))} className="premium-emoji-tile rounded-lg grid place-items-center p-1.5 hover:bg-hover disabled:opacity-60"><EmojiGlyph token={emojiToken(emoji.id)} large /></button>)}
      </div>
    </div>}
    {tab === 'gif' && onGifSelect && <Suspense fallback={<div className="p-4 text-secondary text-sm">Загрузка GIF…</div>}><GifPicker onSelect={onGifSelect} /></Suspense>}
  </div>;
}
