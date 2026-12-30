import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/useAuthStore';

export function Ticket({ done }: { done: () => void }) {
  const [ticket, set] = useState<{ src: string; code: string; expires: number }>();
  const [now, tick] = useState(Date.now);
  const [attempt, retry] = useState(0);
  const [error, fail] = useState(false);
  useEffect(() => {
    let live = true;
    fail(false);
    set(undefined);
    void (async () => {
      const { data, error } = await supabase.rpc('device_check', { p_action: 'ticket' });
      if (error) throw error;
      if (!data?.code) {
        if (live) done();
        return;
      }
      const src = await (
        await import('qrcode')
      ).toDataURL('vozduxan-verify:' + data.code, { width: 256, margin: 3 });
      if (live) set({ src, code: data.code, expires: Date.parse(data.expires) });
    })().catch(() => {
      if (live) fail(true);
    });
    const timer = setInterval(() => tick(Date.now()), 1000);
    const poll = setInterval(async () => {
      const r = await supabase.rpc('voz_session_state');
      if (live && r.data === 'ok') done();
    }, 3000);
    return () => {
      live = false;
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [attempt]);
  return (
    <div className="app-shell min-h-[100dvh] grid place-items-center p-4">
      <section className="vx-panel max-w-sm text-center bg-surface text-ink rounded-2xl p-5">
        <h2 className="text-xl font-bold">Подтверди вход</h2>
        <p>На другом устройстве открой настройки безопасности → «Устройства и сеансы» и отсканируй код.</p>
        {error || (ticket && now >= ticket.expires) ? (
          <button onClick={() => retry((n) => n + 1)}>Получить новый код</button>
        ) : ticket ? (
          <>
            <img className="mx-auto w-52 rounded-xl" alt="Одноразовый код входа" src={ticket.src} />
            <p>Осталось {Math.ceil((ticket.expires - now) / 1000)} с</p>
            <code className="break-all select-all">{ticket.code}</code>
          </>
        ) : (
          <p>Получаем код…</p>
        )}
        <p className="text-secondary">
          Никому не отправляй код. Когда других активных подтверждённых сеансов нет 24 часа, можно войти
          обычным способом.
        </p>
        <button onClick={() => void useAuthStore.getState().signOut()}>Отменить вход</button>
      </section>
    </div>
  );
}

async function decode(file: File) {
  const { default: scan } = await import('jsqr');
  const img = await createImageBitmap(file);
  const c = document.createElement('canvas'),
    scale = Math.min(1, 1600 / Math.max(img.width, img.height));
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  const result = scan(ctx.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
  if (!result?.data.startsWith('vozduxan-verify:')) throw Error();
  return result.data.slice('vozduxan-verify:'.length);
}
export function DeviceCheck() {
  const [enabled, show] = useState<boolean>();
  const [code, input] = useState('');
  const [busy, lock] = useState(false);
  const [msg, note] = useState('');
  async function run(action: string) {
    lock(true);
    const { error, data } = await supabase.rpc('device_check', {
      p_action: action,
      ...(action === 'approve' ? { p_code: code.trim() } : {}),
    });
    if (error)
      note(
        action === 'approve'
          ? 'Проверь код. Он действует две минуты и только для твоего аккаунта.'
          : 'Проверка недоступна.',
      );
    else {
      show(data?.enabled === true);
      note(action === 'approve' ? 'Вход подтверждён' : '');
      input('');
    }
    lock(false);
  }
  useEffect(() => {
    void run('status');
  }, []);
  return (
    <div className="vx-panel">
      {enabled !== undefined && (
        <label className="flex items-center gap-3">
          <input
            className="accent-orange-500 size-5"
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={() => {
              if (
                confirm(
                  enabled
                    ? 'Отключить проверку для новых входов?'
                    : 'Все текущие сеансы будут считаться доверенными. Сначала заверши незнакомые сеансы. Включить?',
                )
              )
                void run(enabled ? 'disable' : 'enable');
            }}
          />
          Подтверждать новые входы по QR
        </label>
      )}
      <small className="text-secondary">
        Дополнительная проверка после пароля и 2FA, пока есть подтверждённый сеанс с активностью за последние
        сутки.
      </small>
      {enabled && (
        <>
          <label className="text-accent cursor-pointer">
            Сканировать QR с другого устройства
            <input
              type="file"
              className="sr-only"
              capture="environment"
              accept="image/*"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file)
                  void decode(file)
                    .then((v) => {
                      input(v);
                      note('');
                    })
                    .catch(() => {
                      input('');
                      note('Код не распознан. Введи его вручную.');
                    });
              }}
            />
          </label>
          <input
            placeholder="Или вставь код с экрана входа"
            aria-label="Код подтверждения устройства"
            value={code}
            maxLength={36}
            onChange={(e) => input(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !/^[a-f0-9-]{36}$/i.test(code)}
            onClick={() => {
              if (confirm('Это твой экран входа? Подтверждение откроет доступ к переписке.'))
                void run('approve');
            }}
          >
            Подтвердить мой вход
          </button>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}
