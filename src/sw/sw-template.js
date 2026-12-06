/* Service worker for Comic Studio. Built from this template by vite.config.js,
 * which fills in BUILD_ID, BASE and PRECACHE. Its scope is the site's base path. */

const BUILD_ID = '__BUILD_ID__';
const BASE = '__BASE__';
/** Absolute paths of the app's own files, all under BASE. */
const PRECACHE = __PRECACHE__;
// Caches are shared by the whole origin, so name them by base path too:
// two copies of the app on one origin never delete each other's files.
const CACHE_PREFIX = `comic-studio:${BASE}:`;
const CACHE = `${CACHE_PREFIX}${BUILD_ID}`;
const PRECACHE_SET = new Set(PRECACHE);

self.addEventListener('install', (event) => {
  // Do not call skipWaiting() here: the page shows "Update available" and
  // asks the new worker to take over, so a child never loses work mid-edit.
  // cache: 'reload' skips the browser's HTTP cache, so a just-deployed
  // index.html is never paired with old files.
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;

  if (req.mode === 'navigate') {
    // Only the app page itself. Published comics (comics/...) always use the network.
    if (url.pathname !== BASE && url.pathname !== `${BASE}index.html`) return;
    // Network first, so updates are found; the cached page when offline.
    event.respondWith(fetch(req).catch(() => caches.open(CACHE).then((c) => c.match(BASE))));
    return;
  }

  const rest = url.pathname.slice(BASE.length);
  if (!(PRECACHE_SET.has(url.pathname) || rest.startsWith('assets/') || rest.startsWith('packs/'))) return;

  // Cache first for the app's files (built file names change with their content).
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req).then(
        (hit) =>
          hit ||
          fetch(req).then((res) => {
            if (res.ok && res.type === 'basic') cache.put(req, res.clone());
            return res;
          }),
      ),
    ),
  );
});
