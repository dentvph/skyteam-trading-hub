// SkyTeam app service worker: makes the site installable and shows coach-post alerts.
// It deliberately caches nothing, so members always get the latest site after every update.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {}); // network as usual (needed for "Install app" in some browsers)

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data && event.data.text() }; }
  const title = data.title || 'SkyTeam Trading Hub';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(wins => wins.forEach(w => w.postMessage({ type: 'skyteam-alert', side: data.side || '', url: data.url || '' }))));
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || 'New coach post',
    icon: '/assets/app-icon-192.png',
    badge: '/assets/app-icon-192.png',
    tag: data.tag || 'skyteam',
    renotify: true,
    data: { url: data.url || '/members?tab=coaches' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const url = new URL(event.notification.data && event.notification.data.url || '/members?tab=coaches', self.location.origin).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) { if (w.url.startsWith(self.location.origin)) { await w.navigate(url); return w.focus(); } }
    return self.clients.openWindow(url);
  })());
});
