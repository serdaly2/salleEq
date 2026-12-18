// SERVICE WORKER = a script that sits between the page and the network.
// Strategy used here: "cache first" for the app shell (HTML/CSS/JS never change between releases),
// so the app opens instantly and works with no network at all.
//
// UPDATES: when you change any file, bump the number in CACHE (v1 -> v2).
// The browser sees that sw.js changed, installs the new worker, and 'activate' deletes the old cache.
const CACHE = 'salles-v2';

const FILES = [
  './', './index.html', './style.css', './app.js', './db.js', './schema.js',
  './logic.js', './util.js', './donnees.json', './manifest.json', './offline.html',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
  './vendor/sql-wasm.js', './vendor/sql-wasm.wasm',
  
];

// 1) install: pre-cache every file of the app
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)));
  self.skipWaiting();                    // do not wait for old tabs to close
});

// 2) activate: remove caches from older versions, then take control of open pages
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 3) fetch: answer from cache, else network, else the offline page
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    caches.match(e.request).then(hit =>
      hit || fetch(e.request).catch(() =>
        e.request.mode === 'navigate'
          ? caches.match('./offline.html')
          : new Response('', { status: 503 })
      )
    )
  );
});
