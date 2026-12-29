import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Ghost, Smile, Heart, X } from 'lucide-react';
import { VozduxPlusBadge, VozduxPlusInfoContext } from '@/components/ui/Badges';
import { customEmojiPack, emojiToken } from '@/lib/customEmoji';
import { EmojiGlyph } from '@/components/chat/CustomEmoji';
import { useVozduxPlus } from '@/hooks/useVozduxPlus';
import { useAuthStore } from '@/store/useAuthStore';

export function PlusBenefits() {
  const premium = useVozduxPlus();
  const isOwner = useAuthStore(state => state.profile?.role === 'owner');

  return <div className="space-y-4 max-w-lg">
    <div className="flex flex-col items-center text-center px-3 py-4 rounded-2xl bg-field border border-line gap-1.5">
      <VozduxPlusBadge size={56} />
      <h2 className="text-2xl font-bold text-accent">V++</h2>
      <p className="text-sm text-secondary">Vozduxan++ — подписка с дополнительными возможностями.</p>
      <span className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${premium ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-500/10' : 'text-secondary bg-surface'}`}>
        {premium && <Check size={15} />}{isOwner ? 'Доступ владельца' : premium ? 'Подписка активна' : 'Подписка не активна'}
      </span>
    </div>
    <div className="rounded-2xl border border-line bg-field divide-y divide-[var(--line)]">
      <div className="flex items-start gap-3 p-3.5">
        <Smile className="text-accent shrink-0 mt-0.5" size={22} />
        <div className="min-w-0">
          <h3 className="font-semibold text-sm">Кастомные эмодзи</h3>
          <p className="text-sm text-secondary mt-1">Авторский набор из {customEmojiPack.length} эмодзи. Добавляйте их в сообщения.</p>
          <div className="vplus-emoji-preview flex items-center gap-1.5 flex-wrap mt-2" aria-label="Примеры кастомных эмодзи">
            {(['love', 'cool', 'laugh', 'party'] as const).map(id => <EmojiGlyph key={id} token={emojiToken(id)} large />)}
          </div>
        </div>
      </div>
      <div className="flex items-start gap-3 p-3.5">
        <Heart className="text-accent shrink-0 mt-0.5" size={22} />
        <div><h3 className="font-semibold text-sm">Эксклюзивные реакции</h3><p className="text-sm text-secondary mt-1">Реагируйте на сообщения эмодзи V++. Ваши реакции видны всем участникам чата.</p></div>
      </div>
      <div className="flex items-start gap-3 p-3.5">
        <Ghost className="text-accent shrink-0 mt-0.5" size={22} />
        <div><h3 className="font-semibold text-sm">Режим невидимки</h3><p className="text-sm text-secondary mt-1">Скрывайте свой профиль из поиска и обычных списков участников через настройки конфиденциальности.</p></div>
      </div>
      <div className="flex items-start gap-3 p-3.5">
        <VozduxPlusBadge size={22} />
        <div><h3 className="font-semibold text-sm">Значок V++</h3><p className="text-sm text-secondary mt-1">Фирменный значок подписки рядом с вашим именем.</p></div>
      </div>
    </div>
    <p className="text-sm text-secondary px-1">В V++ также доступны GIF-аватар, баннер, номер подписчика, цвет имени, статус с таймером, значки и эффекты, обои, звуки и стили сообщений. До 45 МБ на файл, 50 закрепов и 20 автоматических папок. Настройка в разделе V++.</p>
    {!premium && <p className="text-sm text-secondary px-1">Подключить V++ может владелец Vozduxan.</p>}
  </div>;
}

export function PlusInfoProvider({ children }: { children: ReactNode }) {
  const [isOpen, setIsOpen] = useState(false);
  const open = useCallback(() => setIsOpen(true), []);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (isOpen && !dialogRef.current?.open) dialogRef.current?.showModal();
  }, [isOpen]);

  const close = () => {
    dialogRef.current?.close();
    setIsOpen(false);
  };

  return <VozduxPlusInfoContext.Provider value={open}>
    {children}
    {isOpen && <dialog ref={dialogRef} aria-labelledby="vplus-info-title" className="vplus-dialog bg-surface text-ink rounded-2xl border border-line overflow-hidden shadow-xl"
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <section className="flex flex-col max-h-[inherit]">
        <header className="flex items-center justify-between px-4 py-3 border-b border-line shrink-0">
          <h2 id="vplus-info-title" className="font-semibold text-base">О V++</h2>
          <button autoFocus type="button" className="tool" aria-label="Закрыть" onClick={close}><X size={20} /></button>
        </header>
        <div className="p-3 sm:p-5 overflow-y-auto overscroll-contain"><PlusBenefits /></div>
      </section>
    </dialog>}
  </VozduxPlusInfoContext.Provider>;
}
