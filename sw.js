// Ηχοσκόπιο: offline cache. Online it always fetches the latest version; offline it serves the saved copy.
const CACHE = 'ixoskopio-v2';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'fonts/jetbrains-mono-latin-400-normal.woff2', 'fonts/jetbrains-mono-greek-400-normal.woff2',
  'fonts/jetbrains-mono-latin-700-normal.woff2', 'fonts/jetbrains-mono-greek-700-normal.woff2',
  'fonts/fira-sans-extra-condensed-latin-800-normal.woff2', 'fonts/fira-sans-extra-condensed-greek-800-normal.woff2'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
