/* Cache only the public application shell, scoped to this installation path. */
const VERSION = '0.8.1.0';
const prefix = 'lifeos-shell:' + self.registration.scope + ':';
const cacheName = prefix + VERSION;
const paths = [
  'index.html', 'finance-061.js', 'vault.js', 'vault-store.js', 'vault-ui.js', 'myday.js', 'boundaries.js', 'sync.js', 'agent.js',
  'manifest.json', 'life-icon.png', 'lifeos-icon-070-180.png', 'heebo-hebrew.woff2', 'heebo-latin.woff2',
  'lifeos-icon-070-192.png', 'lifeos-icon-070-512.png'
];
const urls = new Set(paths.map(path => new URL(path, self.registration.scope).href));
const index = new URL('index.html', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...urls].map(url => new Request(url, {cache: 'reload'})))
  ));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(prefix) && name !== cacheName) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'activate-lifeos-update') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const address = url.origin + url.pathname;
  const navigation = event.request.mode === 'navigate' &&
    (address === index || address === self.registration.scope);
  if (!navigation && !urls.has(address)) return;
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(navigation ? index : address);
    return cached || fetch(event.request);
  })());
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = {body: event.data?.text() || ''}; }
  event.waitUntil(self.registration.showNotification(data.title || 'Life OS', {
    body: data.body || 'התוכנית למחר מוכנה.', icon: 'lifeos-icon-070-192.png', lang: 'he', dir: 'rtl',
    data: {url: new URL(data.url || './', self.registration.scope).href}
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = event.notification.data?.url || self.registration.scope;
  event.waitUntil((async () => {
    for (const client of await self.clients.matchAll({type: 'window', includeUncontrolled: true})) {
      if (client.url.startsWith(self.registration.scope)) return client.focus();
    }
    return self.clients.openWindow(target);
  })());
});
