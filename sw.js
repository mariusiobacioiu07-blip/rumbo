// Guarda la app para que abra sin conexión. Sube VERSION con cada cambio publicado.
const VERSION = 'rumbo-4';
const FILES = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css', 'data/cp.json', 'assets/furgoneta.webp', 'assets/icon-192.png',
  'js/app.js', 'js/db.js', 'js/geo.js', 'js/icons.js', 'js/layout.js', 'js/map.js', 'js/maps.js', 'js/model.js', 'js/parser.js', 'js/text.js', 'js/version.js',
  'vendor/Sortable.min.js', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css',
];

self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));

self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('rumbo-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  ),
);

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // mapas y consultas: siempre por red
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
