// Service worker: installable PWA + offline shell for page navigations.
// API calls and Socket.IO are never cached — the server is always the source of truth.
// v3: precache the app shell on install so a cold offline visit still loads the landing page.
const CACHE = 'krida-v3';
const MAX_ASSETS = 80;
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/favicon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (url) => {
      try {
        const r = await fetch(url, { cache: 'no-cache' });
        if (r.ok) await c.put(url, r.clone());
      } catch { /* offline during install is fine */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

async function trim(c) {
  const keys = await c.keys(); // insertion order: oldest first
  for (let i = 0; i < keys.length - MAX_ASSETS; i++) await c.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return;
  // Page loads: always revalidate; if offline (or static host 404 for a deep link), serve the shell.
  if (e.request.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const r = await fetch(e.request, { cache: 'no-cache' });
        if (r.status !== 404) {
          const c = await caches.open(CACHE);
          if (r.ok) await c.put('/index.html', r.clone()).catch(() => undefined);
          return r;
        }
        const shell = await fetch('/index.html', { cache: 'no-cache' });
        return shell.ok ? new Response(shell.body, { status: 200, headers: shell.headers }) : r;
      } catch {
        const cached = await caches.match('/index.html') || await caches.match('/');
        if (cached) return cached;
        return new Response('You are offline. Reconnect to join or host a game.', {
          status: 503,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
    })());
    return;
  }
  if (url.pathname.startsWith('/assets/') || SHELL.includes(url.pathname)) {
    e.respondWith(caches.open(CACHE).then(async (c) => {
      const hit = await c.match(e.request);
      if (hit) {
        // Stale-while-revalidate for hashed assets and shell files.
        e.waitUntil(fetch(e.request).then(async (r) => {
          if (r.ok) { await c.put(e.request, r.clone()); await trim(c); }
        }).catch(() => undefined));
        return hit;
      }
      try {
        const r = await fetch(e.request);
        if (r.ok) { await c.put(e.request, r.clone()); e.waitUntil(trim(c)); }
        return r;
      } catch (err) {
        const fallback = await c.match(e.request);
        if (fallback) return fallback;
        throw err;
      }
    }));
  }
});
