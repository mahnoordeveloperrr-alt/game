const CACHE = 'mismatch-v13';
const FILES = ['./', './index.html', './styles.css', './app.js', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') { self.skipWaiting(); }
});

/* New worker wipes every older cache at once, so an old app.js cannot come back. */
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Network first with cache: 'reload'. This skips the browser HTTP cache,
   so a new index.html or app.js shows up at once instead of staying stale. */
function fromNetwork(request) {
  return fetch(request, { cache: 'reload' }).then((res) => {
    if (res && res.ok && request.url.indexOf(self.location.origin) === 0) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
    }
    return res;
  });
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') { return; }
  if (e.request.url.indexOf(self.location.origin) !== 0) { return; }

  /* Page load: do not wait long on a slow network, use the cache after 6s. */
  if (e.request.mode === 'navigate') {
    e.respondWith(
      new Promise((resolve) => {
        const timer = setTimeout(() => {
          caches.match(e.request).then((hit) => {
            if (hit) { resolve(hit); }
          });
        }, 6000);
        fromNetwork(e.request)
          .then((res) => { clearTimeout(timer); resolve(res); })
          .catch(() => {
            clearTimeout(timer);
            caches.match(e.request)
              .then((hit) => hit || caches.match('./index.html'))
              .then(resolve);
          });
      })
    );
    return;
  }

  e.respondWith(
    fromNetwork(e.request).catch(() => caches.match(e.request))
  );
});
