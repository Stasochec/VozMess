import { useEffect, useState } from 'react';
import { disablePush, enablePush, isPushEnabled, supportsPush, updatePushPreview } from '@/lib/push';

export function PushSettings({ preview }: { preview: boolean }) {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    void isPushEnabled()
      .then(setEnabled)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (enabled)
      void updatePushPreview(preview).catch(() =>
        setError('Не удалось изменить предпросмотр фоновых уведомлений.'),
      );
  }, [preview, enabled]);
  return (
    <div className="p-4 rounded-2xl bg-field border border-line space-y-2">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold text-sm">Фоновые уведомления</h3>
          <p className="text-xs text-secondary mt-1">
            Даже при закрытом приложении. Предпросмотр расшифровывается на этом устройстве.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-label="Фоновые уведомления"
          aria-checked={enabled}
          disabled={busy || !supportsPush()}
          className={'shrink-0 w-11 h-6 rounded-full p-0.5 ' + (enabled ? 'bg-brand-500' : 'bg-zinc-600')}
          onClick={async () => {
            setBusy(true);
            setError('');
            try {
              if (enabled) await disablePush();
              else await enablePush(preview);
              setEnabled(!enabled);
            } catch (error) {
              setError(error instanceof Error ? error.message : 'Не удалось изменить уведомления.');
            } finally {
              setBusy(false);
            }
          }}
        >
          <span
            className={
              'block w-5 h-5 bg-white rounded-full transition-transform ' + (enabled ? 'translate-x-5' : '')
            }
          />
        </button>
      </div>
      {!supportsPush() && (
        <p className="text-xs text-secondary">
          На iPhone с iOS 16.4 и новее откройте сайт в Safari, нажмите «Поделиться» → «На экран Домой», затем
          запустите Vozduxan с иконки и включите уведомления. В других браузерах требуется поддержка Web Push.
        </p>
      )}
      {enabled && (
        <button
          className="text-sm text-accent py-2"
          onClick={async () => {
            try {
              const worker = await navigator.serviceWorker.ready;
              await worker.showNotification('Vozduxan', {
                body: 'Проверка показа уведомлений на этом устройстве',
                tag: 'vozduxan-test',
                    icon: new URL('notification-icon.png', worker.scope).href,
                    badge: new URL('notification-badge.png', worker.scope).href,
              });
            } catch {
              setError('Проверьте разрешения на уведомления в системе.');
            }
          }}
        >
          Проверить показ уведомлений
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-500">
          {error}
        </p>
      )}
    </div>
  );
}
