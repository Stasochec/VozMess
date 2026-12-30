import { useState } from 'react';
import type { Profile, PlusLook } from '@/types';
import { useAuthStore } from '@/store/useAuthStore';
import { useChatStore } from '@/store/useChatStore';
import { supabase } from '@/lib/supabase';
import { Banner, burst, look, PlusStatus, refreshExtras, useExtras } from '@/lib/plus';
import { record } from '@/lib/deviceVault';
import { Avatar } from '@/components/ui/Avatar';
import { VozduxPlusBadge } from '@/components/ui/Badges';

export function PlusStudio({ profile }: { profile: Profile }) {
  const [style, set] = useState<PlusLook>(look(profile));
  const storage = 'vx-looks:' + profile.id;
  type Preset = { name: string; style: PlusLook };
  const [presets, change] = useState<Preset[]>(() => JSON.parse(localStorage.getItem(storage) || '[]'));
  const update = (items: Preset[]) => {
    change(items);
    localStorage.setItem(storage, JSON.stringify(items));
  };
  const [name, label] = useState('');
  const [hours, duration] = useState(1);
  const [busy, lock] = useState(false);
  const [note, notify] = useState('');
  const extras = useExtras();
  const preview = { ...profile, plus_style: style };
  const user = profile.id;
  async function run(fn: () => Promise<void>) {
    lock(true);
    notify('');
    try {
      await fn();
    } catch (e) {
      notify(e instanceof Error ? e.message : 'Не удалось сохранить изменения.');
    } finally {
      lock(false);
    }
  }
  async function save(value: PlusLook) {
    const { data, error } = await supabase.rpc('set_plus_look', { p_style: value });
    if (error || !data) throw Error('Не удалось сохранить оформление. Проверьте подписку и соединение.');
    if (useAuthStore.getState().profile?.id !== user) return;
    useAuthStore.setState((s) => ({ profile: { ...s.profile!, plus_style: data } }));
    set(data);
    notify('Оформление сохранено');
  }
  async function upload(kind: 'avatar' | 'banner' | 'wall' | 'sound', file: File) {
    if (file.size > 3145728 || !file.size) throw Error('Выберите файл до 3 МБ.');
    if (
      kind === 'sound'
        ? !file.type.startsWith('audio/')
        : kind === 'avatar'
          ? file.type !== 'image/gif'
          : !/^image\/(png|webp|jpeg)$/.test(file.type)
    )
      throw Error('Неподходящий формат файла.');
    if (kind === 'sound' || kind === 'wall') {
      await record('vx:' + user + ':' + kind, file);
      await refreshExtras(user);
      notify('Сохранено на устройстве');
      return;
    }
    const { error } = await supabase.storage
      .from('plus-art')
      .upload(user + '/' + kind, file, { upsert: true, contentType: file.type, cacheControl: '60' });
    if (error) throw Error('Не удалось загрузить изображение.');
    await save({ ...style, [kind]: kind === 'avatar' ? 'gif' : 'custom' });
  }
  function pick(kind: 'avatar' | 'banner' | 'wall' | 'sound', title: string) {
    return (
      <label className="vx-upload">
        {title}
        <input
          className="sr-only"
          type="file"
          disabled={busy}
          accept={
            kind === 'avatar' ? 'image/gif' : kind === 'sound' ? 'audio/*' : 'image/jpeg,image/webp,image/png'
          }
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void run(() => upload(kind, file));
          }}
        />
      </label>
    );
  }
  function preferences(bubble: string, lab: boolean) {
    localStorage.setItem('vx-look:' + user, JSON.stringify({ bubble, lab }));
    useExtras.setState({ owner: user, bubble, lab });
  }
  const chips = (key: 'badge' | 'tone' | 'effect' | 'banner', values: string[][]) => (
    <div className="vx-choices">
      {values.map(([id, title]) => (
        <button
          key={id}
          type="button"
          aria-label={title}
          title={title}
          aria-pressed={style[key] === id}
          onClick={(e) => {
            set({ ...style, [key]: id });
            if (key === 'effect') burst(e.currentTarget, id);
          }}
        >
          {key === 'badge' ? (
            <VozduxPlusBadge size={22} variant={id} />
          ) : key === 'tone' ? (
            <i data-tone={id}>●</i>
          ) : (
            title
          )}
        </button>
      ))}
    </div>
  );
  return (
    <div className="vx-studio">
      <section className="vx-preview">
        <Banner profile={preview} />
        <div className="flex items-end gap-3 px-4 pb-4 relative">
          <Avatar profile={preview} src={profile.avatar_url} size="lg" name={profile.display_name} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-semibold" data-tone={style.tone}>
              <span className="truncate">{profile.display_name}</span>
              <PlusStatus profile={preview} />
              <VozduxPlusBadge variant={style.badge} />
            </div>
            <small>
              {profile.plus_number ? 'V++ #' + String(profile.plus_number).padStart(4, '0') : 'V++'}
            </small>
          </div>
        </div>
      </section>
      <fieldset disabled={busy}>
        <legend>Профиль</legend>
        {chips('banner', [
          ['plain', 'Без фона'],
          ['ember', 'Закат'],
          ['tide', 'Море'],
          ['dusk', 'Сумерки'],
        ])}
        <div className="flex gap-4 flex-wrap">
          {pick('banner', 'Свой баннер')}
          {pick('avatar', 'GIF-аватар')}
          {style.avatar && (
            <button type="button" onClick={() => set({ ...style, avatar: '' })}>
              Обычный аватар
            </button>
          )}
        </div>
        <small>До 3 МБ. Загруженное оформление профиля видно другим пользователям.</small>
        <div className="vx-row">
          Цвет имени
          {chips('tone', [
            ['default', 'Обычный'],
            ['orange', 'Мандарин'],
            ['sea', 'Мята'],
            ['blue', 'Небо'],
            ['iris', 'Ирис'],
            ['rose', 'Роза'],
          ])}
        </div>
        <div className="vx-row">
          Значок
          {chips('badge', [
            ['classic', 'Классика'],
            ['orbit', 'Орбита'],
            ['gem', 'Кристалл'],
          ])}
        </div>
        <div className="vx-row">
          Эмодзи-статус
          <select
            value={hours}
            onChange={(e) => {
              const h = Number(e.target.value);
              duration(h);
              set({ ...style, until: Math.max(style.starts || 0, Date.now()) + 3600000 * h });
            }}
          >
            {[1, 4, 24, 168].map((h) => (
              <option value={h} key={h}>
                {h === 168 ? '7 дней' : h + ' ч'}
              </option>
            ))}
          </select>
        </div>
        <div className="vx-choices">
          {['', '🎧', '🌙', '🛠️', '🔥', '🎮', '☕', '✈️', '💤', '🧡', '⚡'].map((s) => (
            <button
              type="button"
              key={s}
              aria-label={s || 'Убрать статус'}
              aria-pressed={s === style.status}
              onClick={() =>
                set({ ...style, status: s, until: Math.max(style.starts || 0, Date.now()) + 3600000 * hours })
              }
            >
              {s || '×'}
            </button>
          ))}
        </div>
        <div className="vx-row">
          Начало статуса
          <input
            aria-label="Начало статуса"
            className="min-w-0 bg-field rounded-lg p-2"
            type="datetime-local"
            value={
              style.starts
                ? new Date(style.starts - new Date(style.starts).getTimezoneOffset() * 60000)
                    .toISOString()
                    .slice(0, 16)
                : ''
            }
            onChange={(e) => {
              const starts = Date.parse(e.target.value) || 0;
              if (starts + hours * 3600000 > Date.now() + 604800000)
                return notify('Выбери начало и длительность в пределах ближайшей недели.');
              set({ ...style, starts, until: Math.max(starts, Date.now()) + hours * 3600000 });
            }}
          />
          {style.starts ? (
            <button
              type="button"
              className="text-accent"
              onClick={() => set({ ...style, starts: 0, until: Date.now() + hours * 3600000 })}
            >
              Сейчас
            </button>
          ) : null}
        </div>
        <div className="vx-row">
          Эффект отправки
          {chips('effect', [
            ['off', 'Нет'],
            ['party', '🎉'],
            ['heart', '❤️'],
            ['fire', '🔥'],
          ])}
        </div>
        <div className="vx-panel">
          <details>
            <summary>Мои стили на этом устройстве</summary>
            <div className="flex gap-2">
              <input
                placeholder="Название стиля"
                className="flex-1"
                value={name}
                maxLength={24}
                onChange={(e) => label(e.target.value)}
              />
              <button
                type="button"
                disabled={!name.trim() || presets.length >= 12}
                onClick={() => {
                  update([...presets.filter((p) => p.name !== name.trim()), { name: name.trim(), style }]);
                  label('');
                }}
              >
                Запомнить
              </button>
            </div>
            {presets.map((p) => (
              <div key={p.name} className="flex justify-between">
                <button
                  type="button"
                  onClick={() =>
                    set({
                      ...style,
                      tone: p.style.tone,
                      badge: p.style.badge,
                      banner: p.style.banner,
                      effect: p.style.effect,
                    })
                  }
                >
                  {p.name}
                </button>
                <button type="button" onClick={() => update(presets.filter((v) => v !== p))}>
                  Удалить
                </button>
              </div>
            ))}
          </details>
        </div>
        <button className="vx-save" type="button" onClick={() => void run(() => save(style))}>
          {busy ? 'Сохранение…' : 'Сохранить профиль'}
        </button>
      </fieldset>
      {note && (
        <p role="status" className="text-accent text-sm">
          {note}
        </p>
      )}
      <fieldset disabled={busy}>
        <legend>На этом устройстве</legend>
        <div className="vx-row">
          Пузырьки
          <div className="vx-choices">
            {[
              ['round', 'Классика'],
              ['soft', 'Овал'],
              ['sharp', 'Угол'],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={extras.bubble === id}
                onClick={() => preferences(id, extras.lab)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {(['wall', 'sound'] as const).map((k) => (
          <div className="vx-row" key={k}>
            {pick(k, k === 'wall' ? 'Загрузить обои' : 'Выбрать звук')}
            {extras[k] && (
              <div className="flex gap-3">
                {k === 'sound' && (
                  <button
                    type="button"
                    onClick={() => {
                      const audio = new Audio(extras.sound);
                      void audio.play().catch(() => notify('Не удалось воспроизвести файл.'));
                      setTimeout(() => audio.pause(), 4000);
                    }}
                  >
                    Слушать
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void run(async () => {
                      await record('vx:' + user + ':' + k, null);
                      await refreshExtras(user);
                    })
                  }
                >
                  Сбросить
                </button>
              </div>
            )}
          </div>
        ))}
        <small>Звук работает в открытом приложении. В фоне звук выбирает система.</small>
        <label className="vx-row">
          <span>
            Ранний доступ
            <br />
            <small>Счётчики непрочитанных в папках</small>
          </span>
          <input
            type="checkbox"
            checked={extras.lab}
            onChange={(e) => preferences(extras.bubble, e.target.checked)}
          />
        </label>
      </fieldset>
      <p className="text-sm text-secondary">
        Файлы до 45 МБ, 50 закрепов, 20 автоматических папок и анимации реакций.
      </p>
    </div>
  );
}
