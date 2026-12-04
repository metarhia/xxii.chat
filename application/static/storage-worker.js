import { Metacom, MetacomProxy } from './metacom.js';
import { Replica, Uplink } from './globalstorage.js';
import { validate as validateChat } from './chat.js';
import {
  createHostedRecords,
  validateHostedSyncRecord,
} from './hosted-records.js';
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
import { WORKER_CONTRACT } from './application.js';
import { isRecordingUrl, serveRecording } from './recording-route.js';
import { createRecordingStore } from './recording-store.js';
import { createVideoStore } from './video-store.js';
import {
  createStudioStore,
  isStudioAssetUrl,
  serveStudioAsset,
} from './studio-store.js';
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

import { createStorageHost } from './storage-host.js';

let protectedFiles = null;

const report = (error) => {
  console.log('Service Worker:', error.message);
};

const worker = { host: null };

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
self.clients = { matchAll: () => worker.host.request('clients') };

const proxy = new MetacomProxy({
  restore: restoreUpstream,
  localStreams: true,
  localIntrospection: true,
});
const replica = new Replica({
  path: 'xxii-storage-v2',
  validate: ({ id, entity, scope, state }) =>
    scope.startsWith('local:') ||
    scope.startsWith('protected:') ||
    (scope.startsWith('hosted:') &&
      (Object.keys(state).length === 0 ||
        validateChat({ entity, target: id, data: state }))),
});
let accountLifetime = new AbortController();
const account = () => identity.api.identity();
account.signal = () => accountLifetime.signal;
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
const hostedSync = {
  session: async () => (await hosted.access())?.permissions ?? null,
  relay: true,
  validate: validateHostedSyncRecord,
};
const uplink = new Uplink(replica, proxy.server, {
  unit: 'sync',
  name: 'server',
  endpoint: currentNode.endpoint,
  ...hostedSync,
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
      { endpoint, parent, ...hostedSync },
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
  const { scopes, signal: selection } = hosting.lease();
  const signal = AbortSignal.any([selection, account.signal()]);
  const check = async () => {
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
      await check();
      await replica.mutate(
        records.map(({ id, entity, scope, revision }) => ({
          id,
          entity,
          scope,
          op: 'evict-state',
          sync: false,
          expectedRevision: revision,
        })),
        { signal },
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
  accountLifetime.abort();
  accountLifetime = new AbortController();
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
  check: () => worker.host.request('check'),
  current: () => worker.host.request('current'),
  features: async () => ({
    contract: WORKER_CONTRACT,
    protocol: PROTOCOL_VERSION,
  }),
});

let startup = null;
let local = null;
const openLocal = async () => {
  await replica.open();
  await identity.start();
  await Promise.all([personal.start(), direct.start()]);
};
const ready = () => (local ??= openLocal());

const activate = async () => {
  await ready();
  await pairing?.recover().catch(report);
  resumeMerge();
  setInterval(protectedFiles.sync, RECORDINGS_SYNC_MS);
  protectedFiles.service.open().catch(report);
  const wanted = await selectUpstream.restore().catch(report);
  if (wanted?.endpoint === currentNode.endpoint) {
    await proxy.open().catch(report);
  }
  uploader.schedule();
};
const start = () => {
  startup ??= activate();
  return startup;
};

worker.host = createStorageHost({
  serve: async (request, url) => {
    await start();
    if (isProtectedFileUrl(url)) {
      const conversation = url.searchParams.get('conversation') ?? undefined;
      const service = protectedFiles?.filesFor(conversation) ?? null;
      return serveProtectedFile(request, url, service);
    }
    if (isRecordingUrl(url)) {
      return serveRecording(request, url, recordingStore.source);
    }
    if (isStudioAssetUrl(url)) {
      return serveStudioAsset(request, url, studioStore.source);
    }
    return new Response('Not found', { status: 404 });
  },
  appearance: async () => {
    await start();
    return readAppearance();
  },
  async connect(data, clientId, port) {
    await ready();
    proxy.attach(port, { ...data, clientId });
  },
  control(data) {
    const { type, id } = data;
    if (type === 'metacom:ping') {
      const port = proxy.port(id);
      if (!port) return false;
      port.postMessage({ type: 'metacom:pong', instance: proxy.instance });
    }
    if (type === 'metacom:disconnect') proxy.detach(id);
    if (type === 'metacom:online') Metacom.online();
    if (type === 'metacom:offline') Metacom.offline();
    return true;
  },
  start: () => start(),
  report,
});
