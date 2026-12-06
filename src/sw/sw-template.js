/* Service worker for Comic Studio. Built from this template by vite.config.js,
 * which fills in BUILD_ID and PRECACHE. Its scope is the site's base path. */

const BUILD_ID = '__BUILD_ID__';
const PRECACHE = __PRECACHE__;
const CACHE = `comic-studio-${BUILD_ID}`;

self.addEventListener('install', (event) => {
  // Do not call skipWaiting() here: the page shows "Update available" and
  // asks the new worker to take over, so a child never loses work mid-edit.
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k.startsWith('comic-studio-') && k !== CACHE).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    // Network first for the page itself, so updates are found; cache when offline.
    event.respondWith(
      fetch(req).catch(() => caches.match(req).then((r) => r || caches.match('./'))),
    );
    return;
  }

  // Cache first for built files (their names change when their content does).
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        }),
    ),
  );
});
