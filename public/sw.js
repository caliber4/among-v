// Lightweight offline-first Service Worker for Among V PWA builds.
const CACHE_NAME = 'among-v-cache-v4';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon.svg',
  './icon.png',
  './sfx/alarm.mp3',
  './sfx/cam.mp3',
  './sfx/click.mp3',
  './sfx/door.mp3',
  './sfx/eject.mp3',
  './sfx/elim.mp3',
  './sfx/error.mp3',
  './sfx/lose.mp3',
  './sfx/meeting.mp3',
  './sfx/pop.mp3',
  './sfx/snap.mp3',
  './sfx/step1.mp3',
  './sfx/step2.mp3',
  './sfx/task_done.mp3',
  './sfx/task_open.mp3',
  './sfx/tick.mp3',
  './sfx/vent.mp3',
  './sfx/vote.mp3',
  './sfx/win.mp3',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/health')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && !url.search) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((m) => m || new Response('Offline', { status: 503, statusText: 'Offline' })))
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((res) => {
          if (res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req).then((m) => m || new Response('', { status: 503, statusText: 'Offline' })));
    })
  );
});
