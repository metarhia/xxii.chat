'use strict';

const CACHE = 'xxii-legacy';

const SHELL = `<!doctype html>
<meta charset="utf-8">
<title>Legacy XXII</title>
<main><p id="legacy">Legacy release ready</p></main>
`;

const manifest = JSON.stringify({ version: 'legacy' });

const installRelease = async () => {
  const cache = await caches.open(CACHE);
  const html = {
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  };
  const meta = { headers: { 'Content-Type': 'application/json' } };
  await cache.put('/legacy/shell.html', new Response(SHELL, html));
  await cache.put('/legacy/manifest.json', new Response(manifest, meta));
  await self.skipWaiting();
};

self.addEventListener('install', (event) => {
  event.waitUntil(installRelease());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

const cached = async (path) => {
  const hit = await caches.match(path);
  if (hit) return hit;
  return new Response('Offline', { status: 503 });
};

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const path = new URL(request.url).pathname;
  if (request.mode === 'navigate') {
    event.respondWith(cached('/legacy/shell.html'));
    return;
  }
  if (path === '/legacy/shell.html' || path === '/legacy/manifest.json') {
    event.respondWith(cached(path));
  }
});
