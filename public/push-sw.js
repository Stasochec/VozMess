self.addEventListener('push', (event) => {
  let payload;
  try {
    payload = event.data?.json();
  } catch {
    return;
  }
  if (!payload || typeof payload.chatId !== 'string') return;
  event.waitUntil(
    (async () => {
      const icon = new URL('notification-icon.png', self.registration.scope).href;
      let body = payload.body || 'Новое сообщение';
      if (body.startsWith('vx361:')) {
        const fallback = 'Новое сообщение';
        body = await Promise.race([
          Promise.resolve()
            .then(() => VozPreview.preview(body.slice(6), payload.messageId, payload.chatId))
            .catch(() => fallback),
          new Promise((resolve) => setTimeout(() => resolve(fallback), 6000)),
        ]);
      } else if (body.includes('Защищённое сообщение')) body = 'Новое сообщение';
      await self.registration.showNotification(payload.title || 'Vozduxan', {
        body,
        icon,
        badge: new URL('notification-badge.png', self.registration.scope).href,
        tag: 'vozduxan-' + payload.chatId,
        data: { chatId: payload.chatId },
      });
      if (self.navigator.setAppBadge)
        await self.navigator.setAppBadge(Math.max(0, Number(payload.count) || 0)).catch(() => {});
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const chatId = event.notification.data?.chatId;
  if (!chatId) return;
  event.waitUntil(
    (async () => {
      const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = open.find((item) => item.url.startsWith(self.registration.scope));
      if (client) {
        client.postMessage({ type: 'OPEN_CHAT', chatId });
        await client.focus();
      } else {
        const url = new URL(self.registration.scope);
        url.searchParams.set('chat', chatId);
        await self.clients.openWindow(url.href);
      }
    })(),
  );
});
