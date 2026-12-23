// App-shell cache. Bump CACHE (and BUILD in version.js) whenever the shell
// changes — the old cache is dropped on activate, so the phone can't get
// stuck on a stale build.
const CACHE = 'tasks-v37';
// Not an app-shell cache: kept across builds, read by desk.js.
const PUSH_LOG = 'push-log';
const PUSH_LOG_KEY = './__push-log';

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
  './graphs.js',
  './waste.js',
  './push.js',
  './refresh.js',
  './desk.css',
  './version.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/badge-96.png',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's own HTTP cache (GitHub Pages lets it
  // keep a file ten minutes), which could otherwise fill the new cache with
  // the old build's files: the phone showed an old version on 9 Dec.
  e.waitUntil(caches.open(CACHE)
    .then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PUSH_LOG).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);

  // Never touch the API. Task data has its own durability story (the pending
  // queue in localStorage); a cached API response would be actively harmful.
  if (url.origin !== self.location.origin) return;
  if (e.request.method !== 'GET') return;
  // Which build Pages serves now is asked of the network alone (pull to refresh).
  if (url.pathname.endsWith('/version.json')) return;

  // Network first, so an open app is the build GitHub serves now; the cache
  // only when there is no network, or it takes more than 4 seconds.
  e.respondWith(caches.open(CACHE).then((cache) => {
    const net = fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res && res.ok) cache.put(e.request, res.clone());
      return res;
    });
    const cached = () => cache.match(e.request, { ignoreSearch: true });
    const slow = new Promise((resolve) => setTimeout(resolve, 4000)).then(cached);
    return Promise.race([net.catch(cached), slow.then((hit) => hit || net)])
      .then((res) => res || net)
      .catch(() => cached().then((hit) => hit || Response.error()));
  }));
});

// --- notifications -------------------------------------------------------------
// The data repo's clerk sends { title, body, tab, tag }, which is shown, or
// { withdraw: [tag, ...] } once what those notifications told of is settled
// (answered, closed, read, done), which closes them and shows nothing (Gur,
// 11 Dec 2026: four answered decisions stayed in his shade for hours). The
// clerk sends a withdraw only to browsers that allow a message that shows
// nothing now and then (not Apple's); the app also closes them when opened.

self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data ? e.data.text() : '' };
  }
  if (Array.isArray(d.withdraw)) {
    const tags = new Set(d.withdraw.map(String));
    e.waitUntil(self.registration.getNotifications()
      .then((list) => list.forEach((n) => { if (tags.has(n.tag)) n.close(); }))
      .catch(() => {}));
    return;
  }
  const tab = ['updates', 'tasks'].includes(d.tab) ? d.tab : 'decisions';
  // Every push that reaches this phone is logged here, shown or not, so the
  // app can tell "nothing arrived" from "arrived but not shown" (10 Dec: Gur's
  // phone showed nothing while the push service took every message).
  const log = (shown, error) => Promise.resolve()
    .then(() => caches.open(PUSH_LOG))
    .then((c) => c.put(PUSH_LOG_KEY, new Response(JSON.stringify({ at: new Date().toISOString(), tag: String(d.tag || ''), shown, error: error || '' }))))
    .catch(() => {});
  e.waitUntil(
    self.registration.showNotification(String(d.title || 'Tandem'), {
      body: String(d.body || ''),
      tag: d.tag ? String(d.tag) : undefined,
      // A new message with a tag already in the shade still rings, not only replaces it.
      renotify: !!d.tag,
      icon: './icons/icon-192.png',
      badge: './icons/badge-96.png',
      data: { tab },
    }).then(() => log(true), (err) => log(false, String(err && err.message || err)))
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
