// App-shell cache. Bump CACHE whenever the shell changes — the old cache is
// dropped on activate, so the phone can't get stuck on a stale build.
const CACHE = 'tasks-v11';

const SHELL = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './logic.js',
  './people.js',
  './store.js',
  './sync.js',
  './desk.js',
  './dash.js',
  './push.js',
  './desk.css',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/badge-96.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Never touch the API. Task data has its own durability story (the pending
  // queue in localStorage); a cached API response would be actively harmful.
  if (url.origin !== self.location.origin) return;
  if (e.request.method !== 'GET') return;

  // Stale-while-revalidate: instant on a cold subway platform, still fresh
  // by the next launch.
  e.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const cached = await cache.match(e.request, { ignoreSearch: true });
      const network = fetch(e.request)
        .then((res) => {
          if (res && res.ok) cache.put(e.request, res.clone());
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});

// --- notifications -------------------------------------------------------------
// The data repo's clerk sends { title, body, tab, tag }. Every message is shown:
// a phone stops delivering to an app that receives one and shows nothing.

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data ? e.data.text() : '' };
  }
  const tab = ['updates', 'tasks'].includes(d.tab) ? d.tab : 'decisions';
  e.waitUntil(
    self.registration.showNotification(String(d.title || 'Tandem'), {
      body: String(d.body || ''),
      tag: d.tag ? String(d.tag) : undefined,
      icon: './icons/icon-192.png',
      badge: './icons/badge-96.png',
      data: { tab },
    })
  );
});

// A tap opens the desk on the tab the message named (or Tasks, for a task): in the app if it is
// already open, in a new window of it otherwise.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const asked = e.notification.data && e.notification.data.tab;
  const tab = ['updates', 'tasks'].includes(asked) ? asked : 'decisions';
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => c.url.startsWith(self.registration.scope));
      if (open && 'focus' in open) {
        open.postMessage({ desk: tab });
        return open.focus();
      }
      return self.clients.openWindow(`./?desk=${tab}`);
    })
  );
});
