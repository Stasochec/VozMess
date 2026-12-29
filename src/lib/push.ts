import { supabase } from './supabase';

export function supportsPush() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function registration() {
  if (!supportsPush()) throw new Error('Фоновые уведомления недоступны в этом браузере. На iPhone установите приложение на экран «Домой».');
  const worker = await navigator.serviceWorker.getRegistration();
  if (!worker?.active) throw new Error('Приложение ещё устанавливается. Обновите страницу и повторите попытку.');
  return worker;
}

export async function isPushEnabled() {
  if (!supportsPush()) return false;
  const worker = await navigator.serviceWorker.getRegistration();
  const subscription = await worker?.pushManager.getSubscription();
  if (!subscription) return false;
  const { data, error } = await supabase.rpc('has_push_subscription', { p_endpoint: subscription.endpoint });
  return !error && data === true;
}

async function saveSubscription(subscription: PushSubscription, preview: boolean) {
  const keys = subscription.toJSON().keys;
  const { error } = await supabase.rpc('register_push', {
    p_endpoint: subscription.endpoint, p_p256dh: keys?.p256dh, p_auth: keys?.auth, p_preview: preview,
  });
  if (error) throw new Error('Не удалось сохранить разрешение на сервере.');
}

export async function enablePush(preview: boolean) {
  if (!supportsPush()) throw new Error('Web Push недоступен.');
  if (await Notification.requestPermission() !== 'granted') throw new Error('Разрешите уведомления в настройках браузера.');
  const worker = await registration();
  const { data: key, error } = await supabase.rpc('get_push_public_key');
  if (error || !key) throw new Error('Сервис уведомлений ещё запускается. Попробуйте позже.');
  let subscription = await worker.pushManager.getSubscription();
  if (!subscription) {
    const decoded = atob(key.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(key.length / 4) * 4, '='));
    subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(decoded, character => character.charCodeAt(0)) });
  }
  await saveSubscription(subscription, preview);
}

export async function disablePush() {
  if (!supportsPush()) return;
  const worker = await navigator.serviceWorker.getRegistration();
  const subscription = await worker?.pushManager.getSubscription();
  if (!subscription) return;
  await supabase.rpc('unregister_push', { p_endpoint: subscription.endpoint });
  await subscription.unsubscribe();
}

export async function updatePushPreview(preview: boolean) {
  if (!await isPushEnabled()) return;
  const worker = await registration();
  const subscription = await worker.pushManager.getSubscription();
  if (subscription) await saveSubscription(subscription, preview);
}
