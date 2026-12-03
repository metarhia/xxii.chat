import { MetacomProxy } from './metacom.js';
import {
  Replica,
  Uplink,
  attachBinaryWriter,
  setBinaryWriterRequest,
} from './globalstorage.js';
import { validate as validateChat } from './chat.js';
import { createHostedRecords } from './hosted-records.js';
import { createHostedPeerStore } from './hosted-peer-store.js';
import { createKnownSignaling } from './known-signaling.js';
import { createSelectedUpstream } from './selected-upstream.js';
import { createEnrollmentMerge } from './enrollment-merge.js';
import { createHosting } from './hosted-service.js';
import {
  createProtectedRecords,
  readProtectedValue,
} from './protected-records.js';
import { createLocalAttachments } from './local-attachments.js';
import { createLocalPreferences } from './local-preferences.js';
import { isBlockedValue, SETTINGS_KEY, targetOf } from './personal-merge.js';
import { checkValue } from './personal-registry.js';
import { sendBlob, readBlob, SerialTask } from './files.js';
import { VERSION_URL, UPDATE_CHANNEL, WORKER_CONTRACT } from './application.js';
import { onNotificationMessage, onNotificationClick } from './notifications.js';
import { isRecordingUrl, serveRecording } from './recording-route.js';
import { createRecordingStore } from './recording-store.js';
import { isSharedVideo, sendRange } from './video-range.js';
import { createVideoStore } from './video-store.js';
import {
  createStudioStore,
  isStudioAssetUrl,
  serveStudioAsset,
} from './studio-store.js';
import { sha256Hex } from './hash.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { createIdentityService } from './identity.js';
import { createUpstreamAuth } from './upstream-auth.js';
import { createDeviceAdmin } from './device-admin.js';
import { anchorIfDue } from './anchor-cadence.js';
import { createDeviceSettings } from './device-settings-service.js';
import { isDeviceId } from './ids.js';
import { createPairingService } from './pairing-service.js';
import { createServerRelay } from './pairing-relay.js';
import { createOpfsStore } from './identity-opfs.js';
import { createDirectService } from './direct-service.js';
import { createAuthorshipService } from './authorship-service.js';
import { createPersonalService } from './personal-service.js';
import { tagOf } from './mesh-rules.js';
import { createProtectedRelay } from './protected-relay.js';
import { createFileService, readFileSettings } from './file-service.js';
import { createFileLinks } from './protected-file-links.js';
import { createBlobRelay } from './file-relay.js';
import { createRecordingSync } from './file-recordings.js';
import { programFileOf } from './recording-files.js';
import { isProtectedFileUrl, serveProtectedFile } from './file-playback.js';
import { fileUrlOf } from './file-playback.js';
import { ENTITY as FILE_ENTITY } from './file-operation.js';
import { parseScope, personalScope, directScope } from './scopes.js';
import { exportMembership, recoverAccount } from './account-recovery.js';

const CACHE_PREFIX = 'xxii.release-';
const META_CACHE = 'xxii.release.meta';
const RELEASE_URL = '/.release.json';
const RELEASE_KEY = '/release';
const COMPLETE_KEY = '/complete';
const CLIENTS = '/clients/';
const BINDINGS = 'xxii.release-bindings';
const NAVIGATION_MS = 3000;
const DOWNLOAD_MS = 30000;
const inflight = new Set();
let protectedFiles = null;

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
    if (!page) return offlineFallback();
    const appearance =
      path === '/watch.html'
        ? ''
        : await withDeadline(readAppearance().catch(report), NAVIGATION_MS);
    return versionedPage(page, release, appearance);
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
  #pruning = null;
  #channel = new BroadcastChannel(UPDATE_CHANNEL);
  #recordingSource;
  #studioSource;

  constructor({ recordings, studio }) {
    this.#recordingSource = recordings;
    this.#studioSource = studio;
  }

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
    const { method } = request;
    if (method !== 'GET' && method !== 'HEAD') return;
    if (request.destination === 'serviceworker') return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (isProtectedFileUrl(url)) {
      const conversation = url.searchParams.get('conversation') ?? undefined;
      const service = protectedFiles?.filesFor(conversation) ?? null;
      return void event.respondWith(serveProtectedFile(request, url, service));
    }
    if (isRecordingUrl(url)) {
      return void event.respondWith(
        serveRecording(request, url, this.#recordingSource),
      );
    }
    if (isStudioAssetUrl(url)) {
      return void event.respondWith(
        serveStudioAsset(request, url, this.#studioSource),
      );
    }
    if (method !== 'GET') return;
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

const UPLOADED_ENTITIES = ['file', 'profile-photo'];

class FileUploader {
  #hosted = null;
  #attachments = null;
  #uplink = null;
  #server = null;
  #stored = new Map();
  #task = null;

  constructor(hosted, attachments, uplink, server) {
    this.#hosted = hosted;
    this.#attachments = attachments;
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
    const server = this.#server();
    if (!server?.active) return;
    const synced = await this.#uplink.sync();
    if (!synced) return;
    await server.load('files');
    for (const entity of UPLOADED_ENTITIES) {
      if (server !== this.#server() || !server.active) return;
      await this.#uploadEntity(server, entity);
    }
  }

  async #uploadEntity(server, entity) {
    let after;
    do {
      const page = await this.#hosted.query({
        entity,
        after,
        limit: 64,
      });
      const known = page.items
        .map(({ id, value }) => ({ id, ...value }))
        .filter(
          ({ id, checksum }) => checksum && this.#stored.get(id) !== checksum,
        );
      const files = [];
      for (const file of known) {
        if (await this.#attachments.has(file)) files.push(file);
      }
      if (files.length > 0) {
        const attachments = files.map(({ id, checksum }) => ({ id, checksum }));
        const reply = await server.api.files.missing({ attachments });
        const missing = new Set(reply.missing);
        const present = new Set(reply.present);
        for (const file of files) {
          if (server !== this.#server()) return;
          if (present.has(file.id) || missing.has(file.id)) {
            if (missing.has(file.id)) await this.#upload(server, file);
            this.#stored.set(file.id, file.checksum);
          }
        }
      }
      after = page.next ?? undefined;
    } while (after !== undefined && server === this.#server() && server.active);
  }

  async #upload(server, file) {
    const blob = await this.#attachments.read(file);
    if (!blob) throw new Error('Local attachment became unavailable');
    const { checksum } = file;
    const { upload } = server.api.files;
    const attachment = file.id;
    await sendBlob(server, blob, (id) => upload({ id, checksum, attachment }));
  }
}

const identity = createIdentityService();
const bootstrap = createUpstreamAuth({
  identity,
  origin: self.location.origin,
  report,
});

const currentNode = {
  endpoint: self.location.origin,
  desired: self.location.origin,
  auth: bootstrap,
};
const afterLogin = { run: () => {} };
const restoreUpstream = async (metacom) => {
  if (
    currentNode.auth !== bootstrap ||
    currentNode.desired !== self.location.origin
  ) {
    throw new Error('This node is no longer selected');
  }
  const state = await bootstrap.restore(metacom);
  if (state.state === 'authenticated' && currentNode.auth === bootstrap) {
    afterLogin.run();
  }
  return state;
};
const proxy = new MetacomProxy({
  restore: restoreUpstream,
  localStreams: true,
  localIntrospection: true,
});
const replica = new Replica({
  path: 'xxii-storage',
  validate: ({ id, entity, scope, state }) =>
    scope.startsWith('local:') ||
    scope.startsWith('protected:') ||
    (scope.startsWith('hosted:') &&
      (Object.keys(state).length === 0 ||
        validateChat({ entity, target: id, data: state }))),
});
const account = () => identity.api.identity();
const localPreferences = createLocalPreferences({
  replica,
  proxy,
  account,
  privateStore: () => createOpfsStore(navigator.storage, 'xxii-storage'),
  report,
});
async function readAppearance() {
  const owner = await account();
  if (!owner) return '';
  const { deviceId, userId } = owner;
  const entity = 'app-settings';
  const [local, personal] = await Promise.all([
    localPreferences.appSettings(userId),
    readProtectedValue(
      replica,
      userId,
      personalScope(userId),
      targetOf(entity, SETTINGS_KEY),
    ),
  ]);
  const latest = await account();
  if (latest?.deviceId !== deviceId || latest.userId !== userId) return '';
  const settings = { ...local, ...personal };
  return ['theme', 'textSize', 'density']
    .map((key) => (checkValue(entity, key, settings[key]) ? settings[key] : ''))
    .join(',');
}
createVideoStore({ replica, proxy, account, report });
const recordingStore = createRecordingStore({
  replica,
  proxy,
  account,
  report,
});
const studioStore = createStudioStore({ replica, proxy, account, report });
const cacheManager = new CacheManager({
  recordings: recordingStore.source,
  studio: studioStore.source,
});
const connection = () => {
  const { endpoint, desired, auth } = currentNode;
  const session = auth.state();
  if (
    endpoint !== desired ||
    !proxy.server?.active ||
    session.state !== 'authenticated'
  ) {
    return null;
  }
  return { ...session, client: proxy.server, node: endpoint };
};
const protectedRelay = createProtectedRelay(() => connection()?.client ?? null);
const hostedCallbacks = {
  beforeDeselect: () => Promise.resolve(false),
  onChange: () => {},
};
const hosting = createHosting({
  replica,
  proxy,
  account,
  connection,
  node: () => currentNode.desired,
  allowOffline: () => !connection(),
  beforeDeselect: () => hostedCallbacks.beforeDeselect(),
  onChange: () => hostedCallbacks.onChange(),
  report,
});
const hosted = createHostedRecords({
  replica,
  lease: hosting.lease,
  mayRead: hosting.mayRead,
  mayWrite: hosting.mayWrite,
  create: hosting.create,
  account,
  client: () => proxy.server,
  report,
});
const attachments = createLocalAttachments({ replica, proxy, account, report });
const hostedPeers = createHostedPeerStore({
  replica,
  proxy,
  connection,
  access: hosted.access,
  lease: hosting.lease,
  attachments: () => attachments,
  report,
});
const uplink = new Uplink(replica, proxy.server, {
  unit: 'sync',
  name: 'server',
  endpoint: currentNode.endpoint,
  access: hosted.access,
});
const uploader = new FileUploader(
  hosted,
  attachments,
  uplink,
  () => proxy.server,
);
hostedCallbacks.beforeDeselect = () => uplink.sync();
hostedCallbacks.onChange = () => {
  proxy.broadcast('chat/view', { reload: true });
  uploader.forget();
  uploader.schedule();
  if (connection()) uplink.sync().catch(report);
};
const selectUpstream = createSelectedUpstream({
  replica,
  proxy,
  identity,
  report,
  onAuthenticated: (client, auth, session) => {
    if (
      client === proxy.server &&
      auth === currentNode.auth &&
      connection()?.sessionId === session.sessionId
    ) {
      afterLogin.run();
    }
  },
  onDesired: (endpoint) => {
    currentNode.desired = endpoint;
    if (endpoint !== currentNode.endpoint) {
      uplink.stop();
      hosting.invalidate();
    }
  },
  install: async ({ client, auth, endpoint, parent }) => {
    uplink.stop();
    hosting.invalidate();
    currentNode.endpoint = currentNode.desired = endpoint;
    currentNode.auth = auth;
    proxy.replaceUpstream(client);
    await uplink.switch(
      client,
      { endpoint, parent, access: hosted.access },
      () => true,
    );
    afterLogin.run();
  },
});

const restoreHosting = async () => {
  const link = connection();
  if (!link) return;
  await hosting.restore();
  if (connection()?.sessionId !== link.sessionId) return;
  uplink.start();
  await uplink.sync();
  uploader.schedule();
};

replica.on('error', report);
replica.on('change', ({ changes, origin }) => {
  const records = changes
    .filter(hosted.visible)
    .map(({ id, entity }) => ({ id, entity }));
  if (records.length === 0) return;
  proxy.broadcast('chat/view', { records, origin });
  if (records.some(({ entity }) => UPLOADED_ENTITIES.includes(entity))) {
    uploader.schedule();
  }
});
uplink.on('error', report);
proxy.on('upstream', ({ server, connected }) => {
  if (server !== proxy.server || connected) return;
  currentNode.auth.disconnect();
  uplink.stop();
  hosting.invalidate();
});

proxy.on('error', (error) => {
  console.log('Service Worker: metacom error:', error.message);
});

const clearAll = async () => {
  const owner = await account();
  if (!owner) throw new Error('Sign in before clearing chat storage');
  const synced = await uplink.sync();
  if (!synced) {
    throw new Error('Connect before clearing chat storage');
  }
  uploader.forget();
  const { scopes, signal } = hosting.lease();
  const confirm = async () => {
    signal.throwIfAborted();
    const current = await account();
    if (
      owner.userId !== current?.userId ||
      owner.deviceId !== current.deviceId
    ) {
      throw new Error('The account changed while clearing chat storage');
    }
  };
  uplink.stop();
  try {
    const read = (record) => hosted.visible(record) && scopes.has(record.scope);
    for (;;) {
      signal.throwIfAborted();
      const { records } = await replica.query({ limit: 32 }, read);
      if (records.length === 0) break;
      await replica.mutate(
        records.map(({ id, entity, scope, revision }) => ({
          id,
          entity,
          scope,
          op: 'evict-state',
          sync: false,
          expectedRevision: revision,
        })),
        { signal, confirm },
      );
      const checksums = records
        .filter(({ entity }) => UPLOADED_ENTITIES.includes(entity))
        .map(({ data }) => data?.checksum)
        .filter(Boolean);
      await attachments.clear(checksums, owner);
    }
  } finally {
    if (connection()) uplink.start();
  }
  proxy.broadcast('chat/view', { reset: true });
};

proxy.register('chat', {
  query: hosted.query,
  read: hosted.read,
  assign: hosted.assign,
  flush: () => uplink.sync(),
  clear: async () => {
    await clearAll();
    return true;
  },
});

const PAIRING_DIRECTORY = 'pairing';
const PROTECTED_DIRECTORY = 'protected';

const anchor = async () => {
  const own = await identity.api.identity();
  if (own === null) return;
  const keys = await identity.use((found) => found);
  const store = await identity.useMembership((found) => found);
  const { deviceId } = own;
  await anchorIfDue({ store, deviceId, signPrivate: keys.signPrivate });
};

const publishHead = async () => {
  const link = connection();
  if (!link) return;
  const { auth } = currentNode;
  hosting.invalidate();
  const session = await auth.restore(link.client);
  if (
    session.state === 'authenticated' &&
    auth === currentNode.auth &&
    connection()?.sessionId === session.sessionId
  ) {
    await restoreHosting();
  }
};

const openPersonalReplica = (userId) =>
  createProtectedRecords(replica, userId, personalScope(userId));

const openDirectReplica = (conversation, userId) =>
  createProtectedRecords(replica, userId, directScope(conversation));

const MAX_REACHABLE = 32;

const startDirectService = (isBlocked) => {
  const storage = navigator.storage;
  let reachable = new Set();
  const service = createDirectService({
    identity,
    locks: navigator.locks,
    files: () => ({
      keys: createOpfsStore(storage),
      state: createOpfsStore(storage, PROTECTED_DIRECTORY),
    }),
    openReplica: openDirectReplica,
    isBlocked,
    transport: protectedRelay,
    sendPeer: async (device, text) => {
      if (!reachable.has(device)) return false;
      proxy.broadcast('peersync/outbound', { device, text });
      return true;
    },
    broadcast: (name, data) => {
      proxy.broadcast(name, data);
      if (name === 'direct/state') {
        protectedFiles?.openDirectFiles().catch(report);
      }
      if (
        name === 'direct/changed' &&
        (data.reset || data.entities.includes(FILE_ENTITY))
      ) {
        protectedFiles
          ?.filesFor(data.conversation)
          ?.notify(data.reset)
          .catch(report);
      }
    },
    report,
  });
  proxy.register('direct', service.api);
  service.setReachable = (list) => {
    reachable = new Set(list);
  };
  return service;
};

let enrollmentMerge = null;
let mergeStatus = '';
const resumeMerge = () => {
  enrollmentMerge
    ?.resume()
    .then((state) => {
      const status = JSON.stringify(state);
      if (mergeStatus === status) return;
      mergeStatus = status;
      proxy.broadcast('link/merge', {});
    })
    .catch(report);
};

const startPersonal = (direct) => {
  const storage = navigator.storage;
  let reachable = new Set();
  const service = createPersonalService({
    identity,
    locks: navigator.locks,
    files: () => ({
      keys: createOpfsStore(storage),
      state: createOpfsStore(storage, PROTECTED_DIRECTORY),
    }),
    openReplica: openPersonalReplica,
    isPaused: async (userId) => {
      const settings = await readFileSettings(
        replica,
        personalScope(userId),
        userId,
      );
      return settings.profile === 'local';
    },
    transport: protectedRelay,
    sendPeer: async (device, text) => {
      if (!reachable.has(device)) return false;
      proxy.broadcast('peersync/outbound', { device, text });
      return true;
    },
    onDenied: (device) => proxy.broadcast('peersync/denied', { device }),
    broadcast: (name, data) => {
      proxy.broadcast(name, data);
      const isFilesEvent =
        name === 'personal/changed' || name === 'personal/state';
      if (isFilesEvent) {
        resumeMerge();
        protectedFiles?.service.notify(data?.reset).catch(report);
        const needsBlocks = data?.entities?.includes('blocked-contacts');
        if (name === 'personal/state' || data?.reset || needsBlocks) {
          direct.blocksChanged().catch(report);
        }
      }
    },
    report,
  });
  afterLogin.run = () => {
    service.reconnected().catch(report);
    direct?.reconnected().catch(report);
    protectedFiles?.service.kick().catch(report);
    protectedFiles?.openDirectFiles(true).catch(report);
    restoreHosting().catch(report);
    resumeMerge();
  };
  proxy.register('personal', service.api);
  proxy.register('peersync', {
    devices: async ({ devices = [], others = [] } = {}, context) => {
      const list = devices.filter(isDeviceId).slice(0, MAX_REACHABLE);
      const more = others.filter(isDeviceId).slice(0, MAX_REACHABLE);
      reachable = new Set(list);
      protectedFiles?.mesh.setReachable([...list, ...more], context.client);
      hostedPeers.setReachable([...list, ...more], context.client);
      direct?.setReachable([...list, ...more]);
      await service.devices(list).catch(report);
      await direct?.devices([...list, ...more]).catch(report);
      return { count: list.length };
    },
    frame: async ({ from, text } = {}) => {
      if (!isDeviceId(from) || typeof text !== 'string') return false;
      if (tagOf(text) !== null) return direct?.frame(from, text) ?? false;
      return service.frame(from, text);
    },
  });
  return service;
};

const RECORDINGS_SYNC_MS = 30000;
const SERVING = ['read-personal', 'store-ciphertext'];

const startFiles = (personal, direct) => {
  const remote = createBlobRelay({
    connection: () => connection()?.client ?? null,
    storageEnabled: protectedRelay.storageEnabled,
    send: sendBlob,
    read: readBlob,
  });
  let service = null;
  let mesh = null;
  const scoped = new WeakMap();
  const filesFor = (conversation) => {
    if (conversation === undefined) return service;
    const active = direct.active();
    const session = active?.sessions.get(conversation);
    if (!session || session.isBlocked()) return null;
    let found = scoped.get(session);
    if (found) return found;
    if (!session.store.isOpen()) return null;
    const { userId, deviceId, keyring } = active;
    const { scope, store, signal } = session;
    const kick = () => session.sync?.kick();
    found = createFileService({
      replica,
      scope: () => {
        const current = direct.active();
        const live = current?.sessions.get(conversation) === session;
        if (!live || session.isBlocked() || !store.isOpen()) return null;
        return { scope, store, keyring, userId, deviceId, kick, signal };
      },
      profile: async () => {
        await service.open();
        return service.settings().profile;
      },
      remote,
      mesh: {
        peer: mesh.peer,
        devices: () => session.mesh.state().map(({ deviceId }) => deviceId),
      },
      broadcast: (name, data) => proxy.broadcast(name, data),
      report,
    });
    scoped.set(session, found);
    found.notify().catch(report);
    return found;
  };
  const serviceOf = (scope) => {
    const target = parseScope(scope);
    if (target.class === 'direct') return filesFor(target.conversation);
    const active = personal.active();
    return active?.store.scope === scope && !active.paused ? service : null;
  };
  mesh = createFileLinks({
    proxy,
    report,
    blobs: {
      has: (id, scope) => serviceOf(scope)?.blobs.has(id) ?? false,
      read: async (id, flags, scope) =>
        serviceOf(scope)?.blobs.read(id, flags) ?? null,
    },
    referenced: async (scope) => serviceOf(scope)?.referenced() ?? null,
    authorize: async (device, scope) => {
      const target = parseScope(scope);
      if (target.class === 'direct') {
        const active = direct.active();
        const session = active?.sessions.get(target.conversation);
        if (!session || session.isBlocked()) return false;
        const found = await session.lookup(device);
        const current = direct.active()?.sessions.get(target.conversation);
        if (current !== session || session.isBlocked()) return false;
        const perms = found?.perms ?? [];
        return (
          perms.includes('read-direct') || perms.includes('store-ciphertext')
        );
      }
      if (!serviceOf(scope)) return false;
      return identity.useMembership(async (store) => {
        const { state, conflict } = await store.status();
        if (conflict || !serviceOf(scope)) return false;
        const perms = state.devices.get(device)?.perms ?? [];
        return SERVING.some((perm) => perms.includes(perm));
      });
    },
  });
  service = createFileService({
    replica,
    scope: () => {
      const active = personal.active();
      if (active === null || personal.state().state !== 'ready') return null;
      const { store, keyring, lifetime } = active;
      if (!store.isOpen()) return null;
      const { userId, deviceId, scope } = store;
      const kick = () => active.sync?.kick();
      return {
        scope,
        userId,
        deviceId,
        store,
        keyring,
        kick,
        signal: lifetime.signal,
      };
    },
    remote,
    mesh: {
      peer: mesh.peer,
      devices: () =>
        personal
          .active()
          ?.peers.state()
          .map(({ deviceId }) => deviceId) ?? [],
    },
    broadcast: (name, data) => proxy.broadcast(name, data),
    report,
  });
  const recordings = createRecordingSync({
    service,
    replica,
    identity: account,
    source: {
      list: async () => {
        const results = [];
        let after;
        do {
          const page = await recordingStore.list({ after, limit: 100 });
          for (const meta of page.items) {
            const id = meta.id;
            const open = async () => {
              const source = await recordingStore.source(
                id,
                programFileOf(meta.extension),
              );
              if (!source) throw new Error('Recording is not available');
              return {
                size: source.size,
                stream: () => source.read(0, source.size),
                link: source.link,
              };
            };
            results.push({ id, meta, open });
          }
          after = page.next ?? undefined;
        } while (after !== undefined);
        return results;
      },
      has: async (recording) =>
        Boolean(await recordingStore.api.meta({ recording })),
    },
    account: async () => {
      const s = await service.current();
      if (!s) return null;
      const { userId, deviceId } = s;
      s.signal.throwIfAborted();
      return { userId, deviceId };
    },
    report,
  });
  const openDirectFiles = async (reconnected = false) => {
    const active = direct.active();
    for (const session of active?.sessions.values() ?? []) {
      if (!session.store.isOpen()) continue;
      const found = scoped.get(session);
      if (found) {
        if (reconnected) found.kick().catch(report);
        continue;
      }
      const { items } = await session.store.query({
        entity: FILE_ENTITY,
        limit: 1,
      });
      if (items.length > 0) filesFor(session.conversation);
    }
  };
  const needFiles = (conversation) => {
    const found = filesFor(conversation);
    if (!found) throw new Error('files/no-access');
    return found;
  };
  const sync = () => recordings.publish().catch(report);
  proxy.register('protectedfiles', {
    state: async ({ conversation } = {}) => needFiles(conversation).state(),
    list: async ({ conversation, ...args } = {}) =>
      needFiles(conversation).list(args),
    add: async ({ stream, conversation, ...input }, context) =>
      needFiles(conversation).add({
        ...input,
        link: undefined,
        publication: undefined,
        source: context.getStream(stream),
      }),
    fetch: async ({ fileId, conversation }) =>
      needFiles(conversation).fetch({ fileId }),
    cancel: async ({ fileId, conversation }) =>
      needFiles(conversation).cancel({ fileId }),
    remove: async ({ fileId, conversation }) =>
      needFiles(conversation).remove({ fileId }),
    evict: async ({ conversation, ...args }) =>
      needFiles(conversation).evict(args),
    collect: async () => service.collect(),
    configure: async (patch) => {
      const before = await service.current();
      const changed = await service.configure(patch);
      if (before && patch?.profile !== undefined) {
        const { scope, deviceId } = before;
        await personal.setPaused(changed.profile === 'local', {
          scope,
          deviceId,
        });
      }
      if (before && (patch?.publish?.recordings || patch?.publish?.media)) {
        before.signal.throwIfAborted();
        await recordings.allow(before);
        sync();
      }
      return changed;
    },
    settings: async () => service.settings(),
    url: async ({ fileId, conversation }) => {
      const { view } = await needFiles(conversation).describe(fileId);
      const url = fileUrlOf(fileId, view.name, conversation);
      return { url, mime: view.mime };
    },
    syncRecordings: async () => recordings.publish(),
    recordings: async () => ({ items: await recordings.remote() }),
  });
  protectedFiles = {
    service,
    mesh,
    recordings,
    filesFor,
    openDirectFiles,
    sync,
  };
  return protectedFiles;
};

const startPairing = (personal, direct, settings, merge, onEnrolled) => {
  let journal = null;
  try {
    journal = createOpfsStore(navigator.storage, PAIRING_DIRECTORY);
  } catch (error) {
    report(error);
    return null;
  }
  const pairing = createPairingService({
    identity,
    journal,
    merge,
    relay: createServerRelay(() => proxy.server),
    origin: self.location.origin,
    broadcast: (name, data) => proxy.broadcast(name, data),
    send: (message) => proxy.broadcast('link/outbound', message),
    onAdmitted: async () => {
      await anchor().catch(report);
      await publishHead().catch(report);
      await personal.membershipChanged();
      await direct.membershipChanged();
      proxy.broadcast('devices/changed', {});
    },
    onEnrolled,
  });
  const admin = createDeviceAdmin({
    identity,
    targets: async ({ revoking } = {}) => {
      const targets = await personal.checkpointTargets();
      if (revoking === undefined) return targets;
      for (const session of direct.active()?.sessions.values() ?? []) {
        const target = session.checkpointTarget(revoking);
        if (target.entries.length > 0) targets.push(target);
      }
      return targets;
    },
    prune: protectedRelay.prune,
    onChanged: async () => {
      await anchor().catch(report);
      await publishHead().catch(report);
      await personal.membershipChanged();
      await direct.membershipChanged();
      proxy.broadcast('devices/changed', {});
    },
  });
  const revoke = async (args) => {
    const done = await admin.revoke(args);
    settings.api.retire().catch(report);
    return done;
  };
  proxy.register('link', { ...pairing.api, revoke, compact: admin.compact });
  return pairing;
};

const startAuthorship = (direct) => {
  const peers = async (userId) => direct.active()?.peers.get(userId) ?? null;
  const service = createAuthorshipService({
    identity,
    peers,
  });
  proxy.register('authorship', service.api);
};

let personal = null;
const direct = startDirectService((peer, userId) => {
  const current = personal?.active();
  if (current?.store.userId !== userId || current.lifetime.signal.aborted) {
    return false;
  }
  if (!current.store.isOpen()) return true;
  const target = targetOf('blocked-contacts', peer);
  return isBlockedValue(current.store.cachedBlock(target));
});
startAuthorship(direct);
personal = startPersonal(direct);
enrollmentMerge = createEnrollmentMerge({
  replica,
  identity,
  readSource: openPersonalReplica,
  personal,
});
startFiles(personal, direct);

const authorizeSignal = async (device) => {
  if (!isDeviceId(device)) return null;
  const own = await account();
  if (!own || own.deviceId === device) return null;
  const linked = await identity.useMembership(async (store) => {
    const { state, conflict } = await store.status();
    if (conflict) return false;
    const before = state.devices.get(own.deviceId);
    const peer = state.devices.get(device);
    return (
      before?.perms.includes('read-personal') &&
      peer?.perms.includes('read-personal')
    );
  });
  if (linked) return own.userId;
  const current = direct.active();
  if (current?.userId !== own.userId) return null;
  for (const session of current.sessions.values()) {
    if (session.isBlocked() || !session.store.isOpen()) continue;
    const peer = await session.lookup(device);
    if (direct.active() !== current || session.isBlocked()) return null;
    if (peer?.side.push === false && peer.perms.includes('read-direct')) {
      return session.personId;
    }
  }
  return null;
};
const knownSignaling = createKnownSignaling({
  proxy,
  identity,
  authorize: authorizeSignal,
  prepare: direct.present,
  node: () => currentNode.endpoint,
  report,
});

const accountChanged = (reason) => {
  localPreferences.invalidate();
  knownSignaling.stop();
  uplink.stop();
  hosting.invalidate();
  proxy.broadcast('chat/view', { accountChanged: true });
  personal.restart().catch(report);
  direct.restart().catch(report);
  selectUpstream
    .restore()
    .then(async (wanted) => {
      const { server } = proxy;
      if (wanted.endpoint !== currentNode.endpoint || !server?.active) return;
      const { state } = await currentNode.auth.restore(server);
      if (state === 'authenticated') {
        afterLogin.run();
        proxy.broadcast('identity/upstreamReady', {});
      }
    })
    .catch(report);
  proxy.broadcast('identity/changed', { reason });
};

const settings = createDeviceSettings({
  identity,
  personal,
  direct,
  report,
  onChanged: async () => {
    await anchor().catch(report);
    await publishHead().catch(report);
    await personal.membershipChanged();
    await direct.membershipChanged();
    proxy.broadcast('devices/changed', {});
  },
});
proxy.register('devices', {
  ...settings.api,
  recoveryExport: () => exportMembership(identity),
  recoveryRestore: async (args) => {
    const done = await recoverAccount(identity, args);
    accountChanged('recover');
    return done;
  },
});
proxy.register('identity', {
  ...identity.api,

  upstream: async () => currentNode.auth.state(),

  reset: async (args, context) => {
    const state = await identity.api.reset(args);
    context.broadcast('identity/state', state);
    accountChanged('reset');
    return state;
  },
});
const pairing = startPairing(personal, direct, settings, enrollmentMerge, () =>
  accountChanged('enroll'),
);

proxy.register('cache', {
  check: () => cacheManager.check(),
  current: () => readRelease(),
  features: async () => ({
    contract: WORKER_CONTRACT,
    protocol: PROTOCOL_VERSION,
  }),
});

setBinaryWriterRequest(async () => {
  const clients = await self.clients.matchAll({
    type: 'window',
    includeUncontrolled: true,
  });
  for (const client of clients) {
    client.postMessage({ type: 'xxii:opfs-writer-needed' });
  }
});

let startup = null;
const activate = async () => {
  await replica.open();
  await identity.start();
  await Promise.all([personal.start(), direct.start()]);
  await pairing?.recover().catch(report);
  resumeMerge();
  setInterval(protectedFiles.sync, RECORDINGS_SYNC_MS);
  protectedFiles.service.open().catch(report);
  const wanted = await selectUpstream.restore();
  if (wanted.endpoint === currentNode.endpoint) await proxy.open();
  uploader.schedule();
};
const start = () => {
  startup ??= activate().catch(report);
  return startup;
};

self.addEventListener('message', (event) => {
  event.waitUntil(start());
  if (event.data?.type === 'xxii:opfs-writer') {
    const { source, ports } = event;
    if (
      source?.type === 'window' &&
      ports.length === 1 &&
      new URL(source.url).origin === self.location.origin
    ) {
      event.waitUntil(attachBinaryWriter(ports[0]));
    }
    return;
  }
  onNotificationMessage(self, event);
});

self.addEventListener('notificationclick', (event) => {
  onNotificationClick(self, event);
});

self.addEventListener('install', (event) => cacheManager.handleInstall(event));
self.addEventListener('fetch', (event) => {
  event.waitUntil(start());
  cacheManager.handleFetch(event);
});

self.addEventListener('activate', (event) => event.waitUntil(start()));
