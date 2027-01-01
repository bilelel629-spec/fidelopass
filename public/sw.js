const CACHE_NAME = 'fidelopass-v13';
const APP_SHELL = [
  '/app',
  '/app/scan',
  '/favicon.png',
  '/manifest.json',
];

function fetchAndCache(request) {
  return fetch(request).then((response) => {
    if (request.method === 'GET' && response.ok) {
      const clone = response.clone();
      caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
    }
    return response;
  });
}

function staleWhileRevalidate(request) {
  return caches.open(CACHE_NAME).then((cache) =>
    cache.match(request).then((cached) => {
      const network = fetch(request).then((response) => {
        if (response.ok) cache.put(request, response.clone());
        return response;
      });
      return cached ?? network;
    })
  );
}

// ── Installation : mise en cache de l'app shell ──────────────────────────────
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL))
  );
  self.skipWaiting();
});

// ── Activation : nettoyage des anciens caches ────────────────────────────────
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// ── Fetch : API fraîche, scanner mobile rapide ───────────────────────────────
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Ni les appels API ni les installateurs ne sont mis en cache
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/telechargements/')) {
    return; // laisse passer sans interception
  }

  if (request.method === 'GET' && url.origin === self.location.origin) {
    const isScannerShell = url.pathname === '/app/scan';
    const isBuiltAsset = url.pathname.startsWith('/_astro/');
    if (isScannerShell || isBuiltAsset) {
      event.respondWith(staleWhileRevalidate(request));
      return;
    }
  }

  event.respondWith(
    fetchAndCache(request).catch(() =>
      caches.match(request).then((cached) => cached ?? new Response('Offline', { status: 503 }))
    )
  );
});

// ── Push notifications ────────────────────────────────────────────────────────
// Web Push natif : le backend envoie un JSON simple, puis le service worker
// construit toujours la notification pour garder un rendu stable.
self.addEventListener('push', (event) => {
  let title = 'Fidelopass';
  let body = 'Nouvelle notification';
  let icon = '/favicon.png';
  let url = '/';

  try {
    if (event.data) {
      const raw = event.data.json();
      // Compatibilité : l'ancien payload data-only utilisait raw.data.
      const d = raw.data ?? raw;
      title = d.title ?? title;
      body = d.body ?? body;
      icon = d.icon || '/favicon.png';
      url = d.url ?? '/';
    }
  } catch {
    if (event.data) body = event.data.text();
  }

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon,
      badge: '/favicon.png',
      tag: 'fidelopass-' + Date.now(),
      renotify: false,
      data: { url },
    })
  );
});

// ── Clic sur notification ─────────────────────────────────────────────────────
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url ?? '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      const existing = windowClients.find((c) => c.url === target && 'focus' in c);
      if (existing) return existing.focus();
      return clients.openWindow(target);
    })
  );
});
