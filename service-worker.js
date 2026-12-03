// Arquitectura Buildless: Incrementar manualmente este número de versión.
// El cambio de bytes en este archivo fuerza al navegador a actualizar la caché PWA.
const CACHE_NAME = 'nefroped-v44'; 


const urlsToCache = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './styles.css',
  './scripts.js',
  './utils.js',
  './report-generator.js',
  './libs/sweetalert2.js',
  './libs/jspdf.js',
  './libs/filesaver.js',
  './libs/purify.js',
  './constants.js',
  './math-engine.js',
  './pdf-export.js',
  
  // Archivos de la tipografía Geist
  './fonts/geist-v4-latin-regular.woff2',
  './fonts/geist-v4-latin-500.woff2',
  './fonts/geist-v4-latin-600.woff2',
  './fonts/geist-v4-latin-700.woff2',
  
  // Archivos de FontAwesome
  './fontawesome/css/all.min.css',
  './fontawesome/webfonts/fa-solid-900.woff2',
  './fontawesome/webfonts/fa-solid-900.ttf',
  './fontawesome/webfonts/fa-regular-400.woff2',
  './fontawesome/webfonts/fa-regular-400.ttf',
  './fontawesome/webfonts/fa-v4compatibility.woff2',
  './fontawesome/webfonts/fa-v4compatibility.ttf'
];

// ── INSTALL ───────────────────────────────────────────────────────────────────
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(urlsToCache))
  );
});

// ── MESSAGE (Toast "Actualizar ahora") ────────────────────────────────────────
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// ── ACTIVATE ──────────────────────────────────────────────────────────────────
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(cacheNames => {
      return Promise.all(
        cacheNames
          .filter(name => name !== CACHE_NAME)
          .map(name => caches.delete(name))
      );
    }).then(() => self.clients.claim())
  );
});

// ── FETCH: estrategia híbrida ─────────────────────────────────────────────────
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // 1. Analytics → Network Only (nunca cachear)
if (url.hostname.includes('goatcounter') || url.hostname.includes('gc.zgo.at')) {
    event.respondWith(
        fetch(request).catch(() => new Response('', { status: 200 }))
    );
    return;
}

  // 2. Assets estáticos propios → Cache First
  const esAssetEstatico =
    request.destination === 'style' ||
    request.destination === 'script' ||
    request.destination === 'font' ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.webp') ||
    url.pathname.endsWith('.jpg');

  if (esAssetEstatico) {
    event.respondWith(
      caches.match(request).then(cached => {
        if (cached) return cached;
        return fetch(request).then(response => {
          const clone = response.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
          return response;
        });
      })
    );
    return;
  }

  // 3. HTML → Network First con fallback a caché
  if (request.destination === 'document') {
    event.respondWith(
      fetch(request).catch(() => {
        return caches.match(request).then(cached => {
          return cached || caches.match('./index.html');
        });
      })
    );
    return;
  }

  // 4. CDNs externos → Stale-While-Revalidate
  if (url.origin !== location.origin) {
    event.respondWith(
      caches.open(CACHE_NAME).then(cache => {
        return cache.match(request).then(cached => {
          const fetchPromise = fetch(request).then(response => {
            cache.put(request, response.clone());
            return response;
          });
          return cached || fetchPromise;
        });
      })
    );
    return;
  }

  // 5. Resto → Network First con fallback
  event.respondWith(
    fetch(request).then(response => {
      if (!response || response.status !== 200) return response;
      const clone = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, clone));
      return response;
    }).catch(() => {
      return caches.match(request).then(res => {
        return res || caches.match('./index.html');
      });
    })
  );
});
