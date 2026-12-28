self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { return; }
  if (!payload || typeof payload.chatId !== 'string') return;
  event.waitUntil((async () => {
    const icon = new URL('pwa-192x192.png', self.registration.scope).href;
    await self.registration.showNotification(payload.title || 'Vozduxan', {
      body: payload.body || 'Новое сообщение', icon, badge: icon,
      tag: 'vozduxan-' + payload.chatId, data: { chatId: payload.chatId },
    });
    if (self.navigator.setAppBadge) await self.navigator.setAppBadge(Math.max(0, Number(payload.count) || 0)).catch(() => {});
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const chatId = event.notification.data?.chatId;
  if (!chatId) return;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const client = open.find(item => item.url.startsWith(self.registration.scope));
    if (client) {
      client.postMessage({ type: 'OPEN_CHAT', chatId });
      await client.focus();
    } else {
      const url = new URL(self.registration.scope);
      url.searchParams.set('chat', chatId);
      await self.clients.openWindow(url.href);
    }
  })());
});
