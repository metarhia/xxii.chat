import { MetacomProxy } from './metacom.js';
import { Replica, SyncService, Uplink, fsi } from './globalstorage.js';
import { validate, seed, isPair, directUnit, filesOf } from './chat.js';
import { readFile, localFiles, clearFiles } from './files.js';
import { sendBlob, SerialTask, isFileLog } from './files.js';
import { VERSION_URL, UPDATE_CHANNEL, WORKER_CONTRACT } from './application.js';
import { onNotificationMessage, onNotificationClick } from './notifications.js';
import { isRecordingUrl, serveRecording } from './recording-route.js';
import { isSharedVideo, sendRange } from './video-range.js';
import { sha256Hex } from './hash.js';

const CACHE_PREFIX = 'xxii.release-';
const META_CACHE = 'xxii.release.meta';
const RELEASE_URL = '/.release.json';
const RELEASE_KEY = '/release';
const COMPLETE_KEY = '/complete';
const CLIENTS = '/clients/';
const BINDINGS = 'xxii.release-bindings';
const LEGACY_PREFIX = 'xxii-';
const DIRECT_PATH = 'dm';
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

const report = (error) => {
  console.log('Service Worker:', error.message);
};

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
  const dead = [];
  for (const request of await meta.keys()) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith(CLIENTS)) continue;
    const id = pathname.slice(CLIENTS.length);
    if (inflight.has(id)) continue;
    const client = await self.clients.get(id);
    if (!client) dead.push(request);
  }
  const prune = () =>
    bind(async () => {
      await Promise.all(dead.map((request) => meta.delete(request)));
      const current = await readRelease();
      const used = new Set([current?.id]);
      for (const request of await meta.keys()) {
        const release = await readRelease(request);
        used.add(release?.id);
      }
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

const versionedPage = async (response, { id, version }) => {
  const html = await response.text();
  const encoded = encodeURIComponent(version);
  const attrs = `content="${encoded}" data-release="${id}"`;
  const tag = `<meta name="xxii-version" ${attrs}>`;
  const body = html.replace('<head>', `<head>${tag}`);
  const headers = new Headers(response.headers);
  headers.delete('Content-Length');
  headers.delete('Content-Encoding');
  return new Response(body, { headers });
};

const dropLegacy = async () => {
  const windows = await releaseSeen();
  const current = await readRelease();
  if (current?.contract !== WORKER_CONTRACT || inflight.size) return;
  const name = CACHE_PREFIX + current.id;
  const complete = await caches.match(COMPLETE_KEY, { cacheName: name });
  if (!complete) return;
  for (const client of windows) {
    const bound = await readRelease(clientKey(client.id));
    if (bound?.id !== current.id) return;
  }
  const names = await caches.keys();
  const stale = names.filter((cache) => cache.startsWith(LEGACY_PREFIX));
  await Promise.all(stale.map((cache) => caches.delete(cache)));
};

const navigate = async (event, checking) => {
  const id = event.resultingClientId;
  pin(id);
  try {
    await withDeadline(checking, NAVIGATION_MS);
    const { request, resultingClientId } = event;
    const release = await bind(async () => {
      const current = await readRelease();
      if (current && resultingClientId) {
        await writeRelease(clientKey(resultingClientId), current);
      }
      return current;
    });
    if (!release) return offlineFallback();
    const path = new URL(request.url).pathname;
    const page = await caches.match(PAGES.get(path), {
      cacheName: CACHE_PREFIX + release.id,
    });
    return page ? versionedPage(page, release) : offlineFallback();
  } finally {
    unpin(id);
    dropLegacy().catch(report);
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
    dropLegacy().catch(report);
  }
};

class CacheManager {
  #checking = null;
  #pruning = null;
  #channel = new BroadcastChannel(UPDATE_CHANNEL);

  check() {
    this.#checking ??= this.#runCheck().finally(() => {
      this.#checking = null;
    });
    return this.#checking;
  }

  #runCheck() {
    return navigator.locks.request(META_CACHE, () => this.#check());
  }

  async #check() {
    await discardIncomplete();
    const [current, manifest] = await Promise.all([
      readRelease(),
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
    if (request.method !== 'GET') return;
    if (request.destination === 'serviceworker') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (isRecordingUrl(url)) {
      return void event.respondWith(serveRecording(request, url));
    }
    if (isSharedVideo(url)) {
      return void event.respondWith(sendRange(event, url));
    }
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

class FileUploader {
  #replica = null;
  #uplink = null;
  #server = null;
  #stored = new Set();
  #task = null;

  constructor(replica, uplink, server) {
    this.#replica = replica;
    this.#uplink = uplink;
    this.#server = server;
    this.#task = new SerialTask(() => this.#uploadAll(), report);
  }

  schedule() {
    this.#task.schedule();
  }

  forget() {
    this.#stored.clear();
  }

  async #uploadAll() {
    if (!this.#server.active) return;
    const attached = Array.from(filesOf(this.#replica).values());
    const unknown = attached.filter((file) => !this.#stored.has(file.checksum));
    const files = await localFiles(unknown);
    if (files.length === 0) return;
    await Promise.all([this.#uplink.flush(), this.#server.load('files')]);
    const checksums = files.map((file) => file.checksum);
    const reply = await this.#server.api.files.missing({ checksums });
    const missing = new Set(reply);
    for (const file of files) {
      if (missing.has(file.checksum)) await this.#upload(file);
      this.#stored.add(file.checksum);
    }
  }

  async #upload(file) {
    const blob = await readFile(file);
    if (!blob) return;
    const { checksum } = file;
    const { upload } = this.#server.api.files;
    await sendBlob(this.#server, blob, (id) => upload({ id, checksum }));
  }
}

const cacheManager = new CacheManager();
const proxy = new MetacomProxy();

const replica = new Replica({ path: 'chat', validate });
const service = new SyncService(replica, { unit: 'chat', name: 'tab' });
const server = { unit: 'sync', name: 'server' };
const uplink = new Uplink(replica, proxy.server, server);

const uploader = new FileUploader(replica, uplink, proxy.server);

replica.on('error', report);
replica.on('log', (event) => {
  if (isFileLog(event)) uploader.schedule();
});
uplink.on('error', report);
uplink.start();
proxy.server.on('open', () => uploader.schedule());

proxy.on('error', (error) => {
  console.log('Service Worker: metacom error:', error.message);
});

const directs = new Map();

const openDirect = async (pair) => {
  if (!isPair(pair)) throw new Error('Invalid direct chat');
  const existing = directs.get(pair);
  if (existing) return existing.open();
  const path = `${DIRECT_PATH}/${pair}`;
  const direct = new Replica({ path, validate });
  const unit = directUnit(pair);
  const directService = new SyncService(direct, { unit, name: 'tab' });
  direct.on('error', report);
  directs.set(pair, direct);
  proxy.register(unit, directService.api);
  proxy.broadcast('chat/direct', { pair });
  return direct.open();
};

const restoreDirects = async () => {
  const names = await fsi.list(DIRECT_PATH);
  const pairs = names.filter(isPair);
  await Promise.all(pairs.map(openDirect));
};

const restoring = restoreDirects().catch(report);

const clearAll = async () => {
  uploader.forget();
  const clearing = [replica.clear(), clearFiles()];
  for (const direct of directs.values()) clearing.push(direct.clear());
  await Promise.all(clearing);
  seed(replica);
};

proxy.register('chat', {
  ...service.api,

  username: async ({ username }, context) => {
    context.broadcast('chat/username', username);
    return true;
  },

  directs: async () => {
    await restoring;
    return Array.from(directs.keys());
  },

  openDirect: async ({ pair }) => {
    await openDirect(pair);
    return true;
  },

  clear: async () => {
    await clearAll();
    return true;
  },
});

proxy.register('cache', {
  check: () => cacheManager.check(),
  current: () => readRelease(),
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'xxii:activate') {
    event.waitUntil(self.skipWaiting());
    return;
  }
  onNotificationMessage(self, event);
});

self.addEventListener('notificationclick', (event) => {
  onNotificationClick(self, event);
});

self.addEventListener('install', (event) => cacheManager.handleInstall(event));
self.addEventListener('fetch', (event) => cacheManager.handleFetch(event));

const activate = async () => {
  try {
    await dropLegacy();
    console.log('Service Worker: Activated successfully');
  } catch (error) {
    console.error('Service Worker: Activation failed:', error);
  }
};

self.addEventListener('activate', (event) => {
  console.log('Service Worker: Activating...');
  event.waitUntil(activate());
});

const start = async () => {
  await replica.open();
  seed(replica);
  uploader.schedule();
};

start().catch(report);

proxy.open().catch((error) => {
  console.log('Service Worker: server is unreachable:', error.message);
});
