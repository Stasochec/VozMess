import { useAuthStore } from '@/store/useAuthStore';
import Picker, { EmojiStyle, Theme, SuggestionMode } from 'emoji-picker-react';
import russianData from 'emoji-picker-react/data/emojis-ru';
import { useThemeStore } from '@/store/useThemeStore';
import { useState, useContext, lazy, Suspense } from 'react';
import { Lock, Search } from 'lucide-react';
import { customEmojiPack, emojiToken } from '@/lib/customEmoji';
import { EmojiGlyph } from './CustomEmoji';
import { VozduxPlusBadge, VozduxPlusInfoContext } from '@/components/ui/Badges';
import type { GifMedia } from '@/types';
import { useVozduxPlus } from '@/hooks/useVozduxPlus';

const GifPicker = lazy(() => import('./GifPicker'));

export default function EmojiPicker({
  onSelect,
  onGifSelect,
}: {
  onSelect: (emoji: string) => void;
  onGifSelect?: (gif: GifMedia) => void;
}) {
  const theme = useThemeStore((state) => state.theme);
  const uid = useAuthStore((s) => s.user?.id);
  const store = 'vx-packs:' + uid;
  type Pack = { name: string; ids: string[] };
  const [packs, save] = useState<Pack[]>(() => JSON.parse(localStorage.getItem(store) || '[]'));
  const [selected, choose] = useState('');
  const [editing, edit] = useState(false);
  const pack = packs.find((p) => p.name === selected);
  const update = (items: Pack[]) => {
    save(items);
    localStorage.setItem(store, JSON.stringify(items));
  };
  const premium = useVozduxPlus();
  const openPlusInfo = useContext(VozduxPlusInfoContext);
  const [tab, setTab] = useState<'emoji' | 'premium' | 'gif'>('emoji');
  const [query, setQuery] = useState('');
  return (
    <div className="emoji-catalog bg-surface rounded-2xl overflow-hidden text-ink">
      <nav className="emoji-catalog-tabs" aria-label="Каталог эмодзи и GIF">
        <button type="button" aria-pressed={tab === 'emoji'} onClick={() => setTab('emoji')}>
          Эмодзи
        </button>
        <button type="button" aria-pressed={tab === 'premium'} onClick={() => setTab('premium')}>
          <VozduxPlusBadge size={17} /> V++ {!premium && <Lock size={12} />}
        </button>
        {onGifSelect && (
          <button type="button" aria-pressed={tab === 'gif'} onClick={() => setTab('gif')}>
            GIF
          </button>
        )}
      </nav>
      {tab === 'emoji' && (
        <Picker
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
          onEmojiClick={(data) => onSelect(data.emoji)}
        />
      )}
      {tab === 'premium' && (
        <div className="premium-picker-content">
          <label className="flex items-center gap-2 rounded-lg bg-field m-2 p-2">
            <Search size={18} className="text-secondary" />
            <input
              aria-label="Поиск эмодзи V++"
              placeholder="Поиск в наборе"
              className="bg-transparent min-w-0 flex-1 text-sm outline-none"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          {premium && (
            <div className="flex items-center gap-2 text-xs px-2 pb-2">
              <select
                aria-label="Мои наборы"
                className="min-w-0 flex-1 p-2 rounded-lg bg-field"
                value={selected}
                onChange={(e) => {
                  choose(e.target.value);
                  edit(false);
                }}
              >
                <option value="">Все эмодзи</option>
                {packs.map((p) => (
                  <option key={p.name}>{p.name}</option>
                ))}
              </select>
              {pack && (
                <button type="button" className="text-accent py-2" onClick={() => edit(!editing)}>
                  {editing ? 'Готово' : 'Изменить'}
                </button>
              )}
              {editing && pack ? (
                <button
                  type="button"
                  onClick={() => {
                    if (confirm('Удалить набор?')) {
                      update(packs.filter((p) => p !== pack));
                      choose('');
                      edit(false);
                    }
                  }}
                >
                  Удалить
                </button>
              ) : (
                <button
                  type="button"
                  className="text-accent py-2"
                  disabled={packs.length >= 12}
                  onClick={() => {
                    const name = prompt('Название набора на этом устройстве')?.trim().slice(0, 22);
                    if (!name || packs.some((p) => p.name === name)) return;
                    update([...packs, { name, ids: [] }]);
                    choose(name);
                    edit(true);
                  }}
                >
                  + Набор
                </button>
              )}
            </div>
          )}
          {!premium && (
            <div className="mx-2 mb-1 p-2 rounded-lg bg-orange-500/10 text-xs text-accent flex items-start gap-2">
              <Lock size={15} className="shrink-0 mt-0.5" />
              <span>
                Отправка этих эмодзи доступна подписчикам V++. Все участники могут видеть их в чате.{' '}
                {openPlusInfo && (
                  <button type="button" className="font-semibold underline" onClick={openPlusInfo}>
                    Подробнее
                  </button>
                )}
              </span>
            </div>
          )}
          <div className="grid grid-cols-4 sm:grid-cols-5 gap-1 px-2 pb-2 overflow-y-auto max-h-[min(270px,43dvh)]">
            {customEmojiPack
              .filter((e) => !premium || !pack || editing || pack.ids.includes(e.id))
              .filter((emoji) =>
                `${emoji.name} ${emoji.keywords}`
                  .toLocaleLowerCase()
                  .includes(query.trim().toLocaleLowerCase()),
              )
              .map((emoji) => (
                <button
                  type="button"
                  key={emoji.id}
                  disabled={!premium}
                  aria-label={emoji.name}
                  title={emoji.name}
                  aria-pressed={editing && pack ? pack.ids.includes(emoji.id) : undefined}
                  onClick={() => {
                    if (!editing || !pack) return onSelect(emojiToken(emoji.id));
                    update(
                      packs.map((p) =>
                        p !== pack
                          ? p
                          : {
                              ...p,
                              ids: p.ids.includes(emoji.id)
                                ? p.ids.filter((i) => i !== emoji.id)
                                : [...p.ids, emoji.id],
                            },
                      ),
                    );
                  }}
                  className="premium-emoji-tile aria-pressed:bg-orange-500/25 rounded-lg grid place-items-center p-1.5 hover:bg-hover disabled:opacity-60"
                >
                  <EmojiGlyph token={emojiToken(emoji.id)} large />
                </button>
              ))}
          </div>
        </div>
      )}
      {tab === 'gif' && onGifSelect && (
        <Suspense fallback={<div className="p-4 text-secondary text-sm">Загрузка GIF…</div>}>
          <GifPicker onSelect={onGifSelect} />
        </Suspense>
      )}
    </div>
  );
}
