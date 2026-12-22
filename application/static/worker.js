import {
  RELEASE_CACHE,
  RELEASE_URL,
  UPDATE_CHANNEL,
  VERSION_URL,
  WORKER_CONTRACT,
} from './release-contract.js';
import { onNotificationMessage, onNotificationClick } from './notifications.js';
import { applyWorkerLanguage } from './locale-worker.js';
import { isRecordingUrl } from './recording-route.js';
import { isStudioAssetUrl } from './studio-store.js';
import { isProtectedFileUrl } from './file-playback.js';
import { isWatchFileUrl } from './file-watch.js';
import { sha256Hex } from './hash.js';
import {
  registerCache,
  appearance as readAppearance,
  serveLocal,
  report,
  onSessionMessage,
  isLocked,
} from './worker-runtime.js';
import { SESSION_TYPE } from './session-rules.js';

const CACHE_PREFIX = `${RELEASE_CACHE}-`;
const META_CACHE = `${RELEASE_CACHE}.meta`;
const RELEASE_KEY = '/release';
const COMPLETE_KEY = '/complete';
const CLIENTS = '/clients/';
const BINDINGS = `${RELEASE_CACHE}-bindings`;
const NAVIGATION_MS = 3000;
const DOWNLOAD_MS = 30000;
const inflight = new Set();

const pin = (id) => {
  if (id) inflight.add(id);
};

const unpin = (id) => {
  if (id) inflight.delete(id);
};

const releaseSeen = async () => {
  const windows = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  for (const client of windows) inflight.delete(client.id);
  return windows;
};

const PAGES = new Map([
  ['/', '/chat-shell.html'],
  ['/index.html', '/chat-shell.html'],
  ['/watch.html', '/watch-shell.html'],
]);

const fetchRelease = async () => {
  const signal = AbortSignal.timeout(NAVIGATION_MS);
  const response = await fetch(RELEASE_URL, { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`Release check: HTTP ${response.status}`);
  const { id, assets } = await response.json();
  if (!/^[a-f0-9]{64}$/.test(id) || !assets?.[VERSION_URL]) {
    throw new Error('Invalid release manifest');
  }
  const bytes = new TextEncoder().encode(JSON.stringify(assets));
  const calculated = await sha256Hex(bytes);
  if (calculated !== id) throw new Error('Invalid release ID');
  return { id, assets };
};

const readRelease = async (key = RELEASE_KEY) => {
  const meta = await caches.open(META_CACHE);
  const response = await meta.match(key);
  return response ? response.json() : null;
};

const writeRelease = async (key, release) => {
  const meta = await caches.open(META_CACHE);
  await meta.put(key, Response.json(release));
};

const clientKey = (id) => CLIENTS + id;

const bind = (run) => navigator.locks.request(BINDINGS, run);

const offlineFallback = () =>
  new Response('Offline - Content not available', {
    status: 503,
    statusText: 'Service Unavailable',
    headers: { 'Content-Type': 'text/plain' },
  });

const discardIncomplete = async () => {
  for (const name of await caches.keys()) {
    if (!name.startsWith(CACHE_PREFIX)) continue;
    const complete = await caches.match(COMPLETE_KEY, { cacheName: name });
    if (!complete) {
      await caches.delete(name);
    }
  }
};

const pruneReleases = async () => {
  await releaseSeen();
  const meta = await caches.open(META_CACHE);
  const clients = await self.clients.matchAll({
    type: 'all',
    includeUncontrolled: true,
  });
  const live = new Set(clients.map((client) => client.id));
  const dead = [];
  for (const request of await meta.keys()) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith(CLIENTS)) continue;
    const id = pathname.slice(CLIENTS.length);
    if (!inflight.has(id) && !live.has(id)) dead.push(request);
  }
  const prune = () =>
    bind(async () => {
      await Promise.all(dead.map((request) => meta.delete(request)));
      const requests = await meta.keys();
      const releases = await Promise.all([
        readRelease(),
        ...requests.map((request) => readRelease(request)),
      ]);
      const used = new Set(releases.map((release) => release?.id));
      for (const name of await caches.keys()) {
        if (!name.startsWith(CACHE_PREFIX)) continue;
        if (used.has(name.slice(CACHE_PREFIX.length))) continue;
        if (await caches.match(COMPLETE_KEY, { cacheName: name })) {
          await caches.delete(name);
        }
      }
    });
  await navigator.locks.request(META_CACHE, prune);
};

const storeAsset = async (cache, url, integrity, signal) => {
  if (!/^\/[\w.-]+$/.test(url) || !/^sha256-[\w+/]{43}=$/.test(integrity)) {
    throw new Error(`Invalid release asset: ${url}`);
  }
  const response = await fetch(url, { cache: 'no-store', integrity, signal });
  if (!response.ok) throw new Error(`Asset ${url}: HTTP ${response.status}`);
  await cache.put(url, response);
};

const installShell = async ({ id, assets }) => {
  const name = CACHE_PREFIX + id;
  let cache = await caches.open(name);
  const complete = await cache.match(COMPLETE_KEY);
  if (complete) {
    const stored = await complete.json();
    if (stored?.contract === WORKER_CONTRACT) return stored;
    await caches.delete(name);
    cache = await caches.open(name);
  }
  try {
    const signal = AbortSignal.timeout(DOWNLOAD_MS);
    const stores = Object.entries(assets).map(([url, integrity]) =>
      storeAsset(cache, url, integrity, signal),
    );
    const missing = (await Promise.allSettled(stores)).find(
      (result) => result.status === 'rejected',
    );
    if (missing) throw missing.reason;
    const manifest = await cache.match(VERSION_URL);
    const { version } = await manifest.json();
    const chat = await cache.match('/chat-shell.html');
    const watch = await cache.match('/watch-shell.html');
    if (typeof version !== 'string' || !version || !chat || !watch) {
      throw new Error('Incomplete release');
    }
    const release = { id, version, contract: WORKER_CONTRACT };
    await cache.put(COMPLETE_KEY, Response.json(release));
    return release;
  } catch (error) {
    await caches.delete(name);
    throw error;
  }
};

const withDeadline = (task, duration) => {
  let timer = null;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, duration);
  });
  return Promise.race([task, deadline]).finally(() => clearTimeout(timer));
};

const versionedPage = async (response, { id, version }, appearance = '') => {
  const html = await response.text();
  const encoded = encodeURIComponent(version);
  const attrs = `content="${encoded}" data-release="${id}"`;
  const tag = `<meta name="xxii-version" ${attrs}>`;
  const theme = appearance
    ? `<meta name="xxii-appearance" content="${appearance}">`
    : '';
  const body = html.replace('<head>', `<head>${tag}${theme}`);
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  headers.delete('Content-Encoding');
  return new Response(body, { headers });
};

let looking = null;

const lookOf = async () => {
  const look = await readAppearance();
  applyWorkerLanguage((look ?? '').split(',')[3] ?? '');
  return look;
};

const readLook = () => {
  looking ??= lookOf().finally(() => {
    looking = null;
  });
  return looking;
};

const navigate = async (event, checking) => {
  const id = event.resultingClientId;
  const { request, resultingClientId } = event;
  const path = new URL(request.url).pathname;
  const appearance = withDeadline(readLook().catch(report), NAVIGATION_MS);
  pin(id);
  try {
    await withDeadline(checking, NAVIGATION_MS);
    const release = await bind(async () => {
      const current = await readRelease();
      if (current && resultingClientId) {
        await writeRelease(clientKey(resultingClientId), current);
      }
      return current;
    });
    if (!release) return offlineFallback();
    const page = await caches.match(PAGES.get(path), {
      cacheName: CACHE_PREFIX + release.id,
    });
    if (!page) return offlineFallback();
    return versionedPage(page, release, await appearance);
  } finally {
    unpin(id);
  }
};

const respond = async ({ request, clientId, resultingClientId }) => {
  pin(clientId);
  pin(resultingClientId);
  try {
    const select = async () => {
      const bound = clientId ? await readRelease(clientKey(clientId)) : null;
      let release = bound;
      if (!release) release = await readRelease();
      if (release && resultingClientId) {
        await writeRelease(clientKey(resultingClientId), release);
      }
      return { bound, release };
    };
    const { bound, release } = await (resultingClientId
      ? bind(select)
      : select());
    if (release) {
      const options = {
        cacheName: CACHE_PREFIX + release.id,
        ignoreSearch: true,
      };
      const cached = await caches.match(request, options);
      if (cached) return cached;
      if (bound) return offlineFallback();
    }
    const signal = AbortSignal.timeout(NAVIGATION_MS);
    return await fetch(request, { signal }).catch(offlineFallback);
  } finally {
    unpin(clientId);
    unpin(resultingClientId);
  }
};

class CacheManager {
  #checking = null;
  #following = null;
  #pruning = null;
  #channel = new BroadcastChannel(UPDATE_CHANNEL);

  check() {
    this.#checking ??= this.#runCheck().finally(() => {
      this.#checking = null;
    });
    return this.#checking;
  }

  recheck() {
    if (!this.#checking) return this.check();
    this.#following ??= this.#checking
      .catch(() => null)
      .then(() => {
        this.#following = null;
        return this.check();
      });
    return this.#following;
  }

  #runCheck() {
    return navigator.locks.request(META_CACHE, () => this.#check());
  }

  async #check() {
    const [current, manifest] = await Promise.all([
      discardIncomplete().then(() => readRelease()),
      fetchRelease(),
    ]);
    const same = manifest.id === current?.id;
    if (same && current.contract === WORKER_CONTRACT) {
      const cacheName = CACHE_PREFIX + current.id;
      if (await caches.match(COMPLETE_KEY, { cacheName })) return current;
    }
    const release = await installShell(manifest);
    await bind(() => writeRelease(RELEASE_KEY, release));
    this.#channel.postMessage(release);
    return release;
  }

  handleInstall(event) {
    const install = async () => {
      try {
        await this.check();
      } catch (error) {
        console.log(`Service Worker: ${error.message}`);
        throw error;
      }
    };
    event.waitUntil(install());
  }

  handleFetch(event) {
    const { request } = event;
    const { method } = request;
    if (request.destination === 'serviceworker') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (method !== 'GET' && method !== 'HEAD' && !isWatchFileUrl(url)) return;
    if (
      isProtectedFileUrl(url) ||
      isWatchFileUrl(url) ||
      isRecordingUrl(url) ||
      isStudioAssetUrl(url)
    ) {
      return void event.respondWith(
        serveLocal(request, url, {
          clientId: event.clientId,
          waitUntil: (task) => event.waitUntil(task),
        }),
      );
    }
    if (method !== 'GET') return;
    if (request.mode === 'navigate' && PAGES.has(url.pathname)) {
      const checking = this.check().catch((error) => {
        report(error);
        return null;
      });
      event.waitUntil(checking);
      this.#pruning ??= checking
        .then(pruneReleases)
        .catch(report)
        .finally(() => {
          this.#pruning = null;
        });
      event.waitUntil(this.#pruning);
      return void event.respondWith(navigate(event, checking));
    }
    event.respondWith(respond(event));
  }
}

const cacheManager = new CacheManager();
readLook().catch(() => applyWorkerLanguage());
registerCache(
  () => cacheManager.recheck(),
  () => readRelease(),
);

self.addEventListener('message', (event) => {
  if (event.data?.type === SESSION_TYPE) {
    event.waitUntil(onSessionMessage(event));
    return;
  }
  onNotificationMessage(self, event, isLocked);
});

self.addEventListener('notificationclick', (event) => {
  onNotificationClick(self, event);
});

self.addEventListener('install', (event) => cacheManager.handleInstall(event));
self.addEventListener('fetch', (event) => cacheManager.handleFetch(event));
