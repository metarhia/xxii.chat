import { MetacomProxy } from './metacom.js';
import { installStorageOwner, open } from './globalstorage.js';
import { bodyKeyOf } from './binary-io.js';
import { productSchema, productRecord } from './storage-schema.js';
import { createHostedRecords } from './hosted-records.js';
import { createHostedPeerStore } from './hosted-peer-store.js';
import { createKnownSignaling } from './known-signaling.js';
import { createSelectedUpstream } from './selected-upstream.js';
import { createEnrollmentMerge } from './enrollment-merge.js';
import { createHosting } from './hosted-service.js';
import { readProtectedValue } from './protected-records.js';
import { createLocalAttachments } from './local-attachments.js';
import { createLocalPreferences } from './local-preferences.js';
import { readInstallPreference } from './local-preferences.js';
import { isBlockedValue, SETTINGS_KEY, targetOf } from './personal-merge.js';
import { checkValue } from './personal-registry.js';
import { SerialTask } from './files.js';
import { WORKER_CONTRACT } from './release-contract.js';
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
import { createPairingJournal } from './pairing-journal.js';
import { createDirectService } from './direct-service.js';
import { createAuthorshipService } from './authorship-service.js';
import { createPersonalService } from './personal-service.js';
import { tagOf } from './mesh-rules.js';
import { createProtectedRelay } from './protected-relay.js';
import { createFileService, readFileSettings } from './file-service.js';
import { createFileLinks } from './protected-file-links.js';
import { createPeerTransfer } from './peer-transfer.js';
import { createBlobRelay } from './file-relay.js';
import { createRecordingSync } from './file-recordings.js';
import { programFileOf } from './recording-files.js';
import { isProtectedFileUrl, serveProtectedFile } from './file-playback.js';
import { fileUrlOf } from './file-playback.js';
import { ENTITY as FILE_ENTITY } from './file-operation.js';
import { parseScope, personalScope } from './scopes.js';
import { exportMembership, recoverAccount } from './account-recovery.js';

import { STORAGE_NAME, storageDetails } from './storage-usage.js';
import { composeServices, createOwnerLifecycle } from './owner-lifecycle.js';
import { unsupportedStorage } from './owner-lifecycle.js';
import { runStorageCommand } from './storage-commands.js';
import { createRetention } from './storage-retention.js';
import { createRetentionMarker } from './storage-retention.js';
import { watchStale } from './stale-notice.js';
import { createConflictService } from './conflict-service.js';
import { createReservationService } from './reservation-service.js';
import { forEachPage } from './query-pages.js';
import { createWorkerSession } from './worker-session.js';
import { LOCK_KEY, sessionError } from './session-rules.js';

const report = (error) => {
  console.log('Service Worker:', error.message);
};

const UPLOADED_ENTITIES = ['file', 'profile-photo'];

class FileUploader {
  #hosted = null;
  #attachments = null;
  #uplink = null;
  #server = null;
  #sync = null;
  #stored = new Map();
  #task = null;
  #stopped = false;

  constructor(hosted, attachments, uplink, sync, server) {
    this.#hosted = hosted;
    this.#attachments = attachments;
    this.#uplink = uplink;
    this.#server = server;
    this.#sync = sync;
    this.#task = new SerialTask(() => this.#uploadAll(), report);
  }

  schedule() {
    if (!this.#stopped) this.#task.schedule();
  }

  stop() {
    this.#stopped = true;
  }

  forget() {
    this.#stored.clear();
  }

  async #uploadAll() {
    const server = this.#server();
    if (!server?.active) return;
    const ready = await this.#uplink();
    if (!ready) return;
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
        .map(({ id, scope, value }) => ({ ...value, id, scope, entity }))
        .filter((file) => file.checksum);
      for (const file of known) {
        if (this.#stopped || server !== this.#server() || !server.active) {
          return;
        }
        const dest = await this.#attachments.hostedReference(file, file.scope);
        if (!dest) continue;
        const key = `${dest.namespace}/${file.id}`;
        if (this.#stored.get(key) === dest.digest) continue;
        const source = await this.#attachments.reference(file);
        if (!source) continue;
        await this.#sync.upload(dest, { source });
        this.#stored.set(key, dest.digest);
      }
      after = page.next ?? undefined;
    } while (after !== undefined && server === this.#server() && server.active);
  }
}

const lifecycle = createOwnerLifecycle({
  install: (openOwner) =>
    installStorageOwner(
      STORAGE_NAME,
      openOwner,
      (runtime, ...args) => runStorageCommand(runtime.services(), ...args),
      { target: 'service-worker' },
    ),
  open: ({ files }) => initialize(files),
  resume: (services) => services.resume(),
  report,
});
const ready = () => lifecycle.ready();
const storageState = unsupportedStorage();
const session = createWorkerSession({
  scope: self,
  current: () => storageState.guard(ready),
  readPolicy: (storage) => readInstallPreference(storage, LOCK_KEY),
  report,
});

const proxy = new MetacomProxy({
  restore: async (server) => (await ready()).restoreUpstream(server),
  ready: async () => {
    const runtime = await storageState.guard(ready);
    runtime?.start().catch(report);
  },
  localStreams: true,
  localIntrospection: true,
  protection: {
    session: 'required',
    verify: async (peer) => (await ready()).checkNode(peer),
  },
});
storageState.attach(proxy);

lifecycle.start();

const lockedError = () => sessionError('ELOCKED', 'Storage is locked');

const closeUpstream = () => {
  try {
    proxy.server?.close();
  } catch (error) {
    report(error);
  }
};

const runtimeOf = (storage, files) => {
  const marker = createRetentionMarker(storage);
  const retention = createRetention({ storage, report, marker });
  let full = null;
  let composing = null;
  let closed = false;
  const ended = () => closed || files.owner?.signal.aborted === true;

  const composeFull = async () => {
    const { signal } = storage.keys.session;
    if (signal.aborted) throw lockedError();
    const services = await composeServices({
      storage,
      proxy,
      report,
      transfer: (host) => createPeerTransfer(storage, host),
      compose: async (owned) => {
        await Promise.all(
          ['xxii-protected-bodies', 'xxii-protected-state'].map((id) =>
            storage.keys.loadOrCreate(id, 'data', { signal }),
          ),
        );
        return compose(owned);
      },
    });
    const teardown = () => {
      if (full === services) full = null;
      composing = null;
      const locking = !ended();
      if (locking) session.locked();
      services
        .close()
        .catch(report)
        .finally(() => {
          if (locking) closeUpstream();
        });
    };
    if (signal.aborted || ended()) {
      teardown();
      throw lockedError();
    }
    signal.addEventListener('abort', teardown, { once: true });
    full = services;
    return services;
  };

  const activate = async () => {
    composing ??= composeFull().catch((error) => {
      composing = null;
      throw error;
    });
    await composing;
  };

  const services = () => {
    if (full === null) throw lockedError();
    return full;
  };

  return {
    storage,
    keys: storage.keys,
    activate,
    services,
    start: () => services().start(),
    resume: async () => full?.start(),
    restoreUpstream: async (server) => services().restoreUpstream(server),
    checkNode: async (peer) => services().checkNode(peer),
    serve: session.guard(() => full, 'serve'),
    serveVideo: session.guard(() => full, 'serveVideo'),
    readAppearance: async () => (full ? full.readAppearance() : ''),
    retention,
    close: async () => {
      closed = true;
      await retention.stop();
      const pending = composing?.catch(() => null);
      const running = full === null ? await pending : full;
      full = null;
      try {
        await running?.close();
      } finally {
        await storage.close();
      }
    },
  };
};

async function initialize(files) {
  const storage = await open({
    path: STORAGE_NAME,
    files,
    schema: productSchema,
    binary: { encryption: bodyKeyOf },
    validateUnlock: session.validate,
  });
  const runtime = runtimeOf(storage, files);
  try {
    await session.opened(runtime);
  } catch (error) {
    await runtime.close().catch(report);
    throw error;
  }
  runtime.retention.start();
  return runtime;
}

async function compose(owned) {
  const { storage, host, transfer, removers, stops, lifetime } = owned;
  const register = (unit, methods) => host.register(unit, methods);
  const listen = (name, listener) => {
    proxy.on(name, listener);
    removers.push(() => proxy.off(name, listener));
  };
  let protectedFiles = null;
  const identity = createIdentityService({ storage });
  const currentNode = {
    endpoint: self.location.origin,
    desired: self.location.origin,
    auth: null,
    selection: null,
  };
  const bootstrap = createUpstreamAuth({
    identity,
    origin: self.location.origin,
    verifyNode: (...args) => currentNode.selection.verifyNode(...args),
    report,
  });

  currentNode.auth = bootstrap;
  const afterLogin = { run: () => {} };
  let announce = false;
  const upstreamReady = () => {
    if (!announce) return;
    announce = false;
    proxy.broadcast('identity/upstreamReady', {});
  };
  stops.push(() => {
    afterLogin.run = () => {};
    currentNode.auth.disconnect();
    bootstrap.disconnect();
  });
  const restoreUpstream = async (metacom) => {
    if (
      currentNode.auth !== bootstrap ||
      currentNode.desired !== self.location.origin
    ) {
      throw new Error('This node is no longer selected');
    }
    const { selection } = currentNode;
    const state = await selection.signIn(
      bootstrap,
      metacom,
      currentNode.desired,
    );
    if (state === null) throw new Error('This node was not judged');
    if (state.state === 'authenticated' && currentNode.auth === bootstrap) {
      afterLogin.run();
      upstreamReady();
    }
    return state;
  };

  let accountLifetime = new AbortController();
  const account = () => identity.api.identity();
  account.signal = () => accountLifetime.signal;
  stops.push(() => accountLifetime.abort());
  const localPreferences = createLocalPreferences({
    storage,
    proxy: host,
    account,
    report,
    onChange: (key) => {
      if (key === LOCK_KEY) session.refresh().catch(report);
    },
  });
  const conflicts = createConflictService({
    storage,
    proxy: host,
    preferences: { read: localPreferences.accountValue },
    report,
  });
  stops.push(conflicts.close);
  const reservations = createReservationService({
    storage,
    proxy: host,
    account,
    report,
  });
  stops.push(reservations.close);
  async function readAppearance() {
    const owner = await account();
    if (!owner) return '';
    const { deviceId, userId } = owner;
    const entity = 'app-settings';
    const [local, personal] = await Promise.all([
      localPreferences.appSettings(userId),
      readProtectedValue(
        storage,
        userId,
        personalScope(userId),
        targetOf(entity, SETTINGS_KEY),
        entity,
      ),
    ]);
    const latest = await account();
    if (latest?.deviceId !== deviceId || latest.userId !== userId) return '';
    const settings = { ...local, ...personal };
    return ['theme', 'textSize', 'density']
      .map((key) =>
        checkValue(entity, key, settings[key]) ? settings[key] : '',
      )
      .join(',');
  }
  const videoStore = createVideoStore({
    storage,
    proxy: host,
    account,
    report,
    transfer,
  });
  stops.push(videoStore.close);
  const recordingStore = createRecordingStore({
    storage,
    proxy: host,
    account,
    report,
  });
  stops.push(recordingStore.close);
  const studioStore = createStudioStore({
    storage,
    proxy: host,
    account,
    report,
  });
  stops.push(studioStore.close);
  const connection = () => {
    const { endpoint, desired, auth } = currentNode;
    const session = auth.state();
    if (
      lifetime.signal.aborted ||
      endpoint !== desired ||
      !proxy.server?.active ||
      session.state !== 'authenticated'
    ) {
      return null;
    }
    return {
      ...session,
      client: proxy.server,
      nodeIdentity: session.node,
      node: endpoint,
    };
  };
  const protectedRelay = createProtectedRelay(
    () => connection()?.client ?? null,
  );
  stops.push(protectedRelay.close);
  const hostedCallbacks = {
    beforeDeselect: () => Promise.resolve(false),
    onChange: () => {},
  };
  const prepareConnection = async () => {
    if (!proxy.server?.active) await proxy.open().catch(report);
    const server = proxy.server;
    if (!server?.active) return;
    let session = currentNode.auth.state();
    if (session.state === 'pending') {
      await currentNode.auth.settled();
      session = currentNode.auth.state();
    }
    if (session.state === 'authenticated') return;
    const { auth, endpoint, selection } = currentNode;
    const state = await selection.signIn(auth, server, endpoint);
    if (state?.state !== 'authenticated') return;
    queueMicrotask(() => afterLogin.run());
  };
  const hosting = createHosting({
    storage,
    proxy: host,
    account,
    connection,
    prepare: prepareConnection,
    node: () => currentNode.desired,
    allowOffline: () => !connection(),
    beforeDeselect: () => hostedCallbacks.beforeDeselect(),
    onChange: () => hostedCallbacks.onChange(),
    report,
  });
  stops.push(hosting.close);
  const hosted = createHostedRecords({
    storage,
    lease: hosting.lease,
    mayRead: hosting.mayRead,
    readAccess: hosting.readAccess,
    mayWrite: hosting.mayWrite,
    create: hosting.create,
    account,
    client: () => proxy.server,
    report,
  });
  const uplink = storage.sync;
  let activePolicy = null;
  let connecting = null;
  const retire = () => {
    activePolicy = null;
    currentNode.selection?.markStale(null);
    return uplink.detach();
  };
  const synchronize = async () => {
    const link = connection();
    if (!link) return false;
    const grant = await hosted.access();
    if (!grant || grant.signal.aborted) return false;
    const current = () =>
      connection()?.sessionId === link.sessionId && !grant.signal.aborted;
    for (let pending = connecting; pending; pending = connecting) {
      if (pending.grant === grant) return pending.task;
      await pending.task.catch(() => {});
      if (!current()) return false;
    }
    const run = async () => {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          if (!current()) return false;
          if (
            activePolicy?.grant === grant &&
            uplink.state.status === 'active'
          ) {
            await uplink.sync();
            return current();
          }
          const held = uplink.state;
          if (
            activePolicy?.grant === grant &&
            held.status === 'suspended' &&
            ['integrity', 'unverified', 'identity', 'reset'].includes(
              held.reason,
            )
          ) {
            currentNode.selection.syncState(held);
            return false;
          }
          await retire();
          if (!current()) return false;
          await link.client.load('hosting');
          const { token, policyId } = await link.client.api.hosting.grant({});
          if (!current()) return false;
          activePolicy = { grant, token };
          const result = await uplink.attach(link.client, {
            token,
            policyId,
            access: grant.permissions,
            peer: link.node + '#' + link.nodeIdentity.fingerprint,
            verify: (boundary) =>
              current() && boundary.replica === link.nodeIdentity.replica,
          });
          currentNode.selection.syncState(result);
          return result.status === 'active' && current();
        } catch (error) {
          if (!current()) return false;
          if (attempt || error.code !== 403 || !activePolicy?.token) {
            throw error;
          }
          const { token } = activePolicy;
          try {
            await link.client.api.globalstorage.boundary({ token });
          } catch (check) {
            if (check.code !== 403) throw check;
            await retire();
            continue;
          }
          throw error;
        }
      }
      return false;
    };
    const entry = { grant, task: run() };
    connecting = entry;
    try {
      return await entry.task;
    } finally {
      if (connecting === entry) connecting = null;
    }
  };
  const attachments = createLocalAttachments({
    storage,
    proxy: host,
    account,
    report,
    fetchRemote: async (file, options) => {
      const { items } = await hosted.read({ targets: [file.id] });
      const item = items.find((entry) => entry.id === file.id);
      if (
        !item ||
        item.value.checksum !== file.checksum ||
        item.value.size !== file.size
      ) {
        return false;
      }
      const synced = await synchronize();
      if (!synced) return false;
      const remote = await attachments.hostedReference(
        { ...item.value, entity: item.entity },
        item.scope,
      );
      return uplink.download(remote, options);
    },
  });
  const hostedPeers = createHostedPeerStore({
    storage,
    proxy: host,
    connection,
    access: hosted.access,
    lease: hosting.lease,
    attachments: () => attachments,
    transfer,
  });
  stops.push(hostedPeers.close);
  const uploader = new FileUploader(
    hosted,
    attachments,
    synchronize,
    uplink,
    () => proxy.server,
  );
  stops.push(() => uploader.stop());
  hostedCallbacks.beforeDeselect = synchronize;
  hostedCallbacks.onChange = () => {
    proxy.broadcast('chat/view', { reload: true });
    uploader.forget();
    uploader.schedule();
    if (connection()) synchronize().catch(report);
  };
  const selectUpstream = createSelectedUpstream({
    storage,
    proxy: host,
    identity,
    report,
    open: () => proxy.open(),
    release: async () => {
      currentNode.auth.disconnect();
      proxy.server?.close();
    },
    onAuthenticated: (client, auth, session) => {
      if (
        client === proxy.server &&
        auth === currentNode.auth &&
        connection()?.sessionId === session.sessionId
      ) {
        afterLogin.run();
        upstreamReady();
      }
    },
    onDesired: (endpoint) => {
      currentNode.desired = endpoint;
      if (endpoint !== currentNode.endpoint) {
        retire().catch(report);
        hosting.invalidate();
      }
    },
    install: async ({ client, auth, endpoint }) => {
      lifetime.signal.throwIfAborted();
      await retire();
      hosting.invalidate();
      currentNode.endpoint = currentNode.desired = endpoint;
      currentNode.auth = auth;
      proxy.replaceUpstream(client);
      afterLogin.run();
      upstreamReady();
    },
  });

  currentNode.selection = selectUpstream;
  removers.push(
    watchStale(storage, {
      stale: (state) => selectUpstream.markStale(state),
      recovered: (event) => {
        selectUpstream.markStale(null);
        conflicts.recovered(event.conflicts);
      },
    }),
  );

  const restoreHosting = async () => {
    const link = connection();
    if (!link) return;
    await hosting.restore();
    if (connection()?.sessionId !== link.sessionId) return;
    await synchronize();
    uploader.schedule();
  };

  storage.on('recover', () => {
    proxy.broadcast('chat/view', { reload: true });
    if (connection()) synchronize().catch(report);
  });
  storage.on('error', (error) => {
    if (error.code === 403 && activePolicy && !connecting && connection()) {
      synchronize().catch(report);
    } else {
      currentNode.selection.syncState(uplink.state);
      report(error);
    }
  });
  storage.on('change', async (event) => {
    if (event.origin === 'evict') return;
    const finished = event.deleted || event.delta?.meta?.state === 'done';
    if (event.entity === 'local-recording' && finished) protectedFiles?.sync();
    if (!event.scope.startsWith('hosted:')) return;
    const { origin } = event;
    if (event.deleted) {
      if (await hosting.mayRead(event.scope)) {
        proxy.broadcast('chat/view', { reload: true });
      }
      return;
    }
    const current = await storage.readRecord(event.id);
    if (!current) return;
    const row = productRecord(current);
    const allowed = await hosted.canView(row);
    if (!allowed) return;
    const { id, entity, scope, revision } = row;
    const records = [{ id, entity, scope, revision }];
    proxy.broadcast('chat/view', { records, origin });
    if (records.some(({ entity }) => UPLOADED_ENTITIES.includes(entity))) {
      uploader.schedule();
    }
  });
  listen('upstream', async ({ server, connected }) => {
    if (server !== proxy.server || connected) return;
    currentNode.auth.disconnect();
    await retire();
    hosting.invalidate();
  });

  listen('error', (error) => {
    console.log('Service Worker: metacom error:', error.message);
  });

  const clearAll = async () => {
    const owner = await account();
    if (!owner) throw new Error('Sign in before clearing chat storage');
    const synced = await synchronize();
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
    const hostedEntities = Object.keys(productSchema.entities).filter(
      (name) =>
        productSchema.entities[name].sync === 'snapshot' &&
        productSchema.entities[name].strategy === 'mutable',
    );
    const permit = (meta, data) =>
      scopes.has(meta.scope) &&
      hosted.visible(productRecord({ ...meta, data }));
    for (const entity of hostedEntities) {
      const query = { entity, limit: 32 };
      await forEachPage(storage, query, { permit, signal }, async (records) => {
        if (!records.length) return;
        await check();
        const checksums = [];
        for (const record of records) {
          const confirmed = await uplink.confirmed(record);
          if (!confirmed) continue;
          const removed = await storage.evict(record.id, {
            ...record,
            signal,
            remoteAvailable: (meta) => meta.revision === record.revision,
          });
          if (
            removed &&
            UPLOADED_ENTITIES.includes(entity) &&
            record.data?.checksum
          ) {
            checksums.push(record.data.checksum);
          }
        }
        await attachments.clear(checksums, owner);
      });
    }
    proxy.broadcast('chat/view', { reset: true });
    await synchronize();
  };

  const scans = new Map();
  stops.push(() => {
    for (const { controller } of scans.values()) controller.abort();
  });
  register('chat', {
    storageDetails: async ({ id, cancel }, { client }) => {
      const previous = scans.get(client);
      if (cancel) {
        if (previous?.id === id) previous.controller.abort();
        return null;
      }
      previous?.controller.abort();
      const controller = new AbortController();
      const stop = () => controller.abort();
      scans.set(client, { id, controller });
      client.on('close', stop);
      try {
        return await storageDetails(storage, controller.signal);
      } finally {
        client.off('close', stop);
        if (scans.get(client)?.controller === controller) scans.delete(client);
      }
    },
    query: hosted.query,
    read: hosted.read,
    assign: hosted.assign,
    flush: synchronize,
    clear: async () => {
      await clearAll();
      return true;
    },
  });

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
    const session = await currentNode.selection.signIn(
      auth,
      link.client,
      currentNode.endpoint,
    );
    if (
      session?.state === 'authenticated' &&
      auth === currentNode.auth &&
      connection()?.sessionId === session.sessionId
    ) {
      await restoreHosting();
    }
  };

  const MAX_REACHABLE = 32;

  const startDirectService = (isBlocked) => {
    let reachable = new Set();
    const service = createDirectService({
      identity,
      storage,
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
    register('direct', service.api);
    stops.push(service.stop);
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
    let reachable = new Set();
    const service = createPersonalService({
      identity,
      storage,
      isPaused: async (userId) => {
        const settings = await readFileSettings(
          storage,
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
    register('personal', service.api);
    stops.push(service.stop);
    register('peersync', {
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

  const SERVING = ['read-personal', 'store-ciphertext'];

  const startFiles = (personal, direct) => {
    const remote = createBlobRelay({
      connection: () => connection()?.client ?? null,
      storage,
      storageEnabled: protectedRelay.storageEnabled,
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
        storage,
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
    stops.push(() => mesh?.close());
    mesh = createFileLinks({
      proxy: host,
      report,
      storage,
      transfer,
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
      storage,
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
      storage,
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
    register('protectedfiles', {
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

  const startPairing = (personal, direct, settings, merge, hooks) => {
    const { onEnrolled, onChanged } = hooks;
    const pairing = createPairingService({
      identity,
      journal: createPairingJournal(storage),
      merge,
      relay: createServerRelay(
        () => proxy.server,
        () => proxy.open(),
      ),
      origin: self.location.origin,
      broadcast: (name, data) => proxy.broadcast(name, data),
      send: (message) => proxy.broadcast('link/outbound', message),
      onAdmitted: onChanged,
      onEnrolled,
    });
    stops.push(pairing.stop);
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
      onChanged,
    });
    const revoke = async (args) => {
      const done = await admin.revoke(args);
      settings.api.retire().catch(report);
      return done;
    };
    register('link', { ...pairing.api, revoke, compact: admin.compact });
    return pairing;
  };

  const startAuthorship = (direct) => {
    const peers = async (userId) => direct.active()?.peers.get(userId) ?? null;
    const service = createAuthorshipService({
      identity,
      peers,
    });
    register('authorship', service.api);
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
    storage,
    identity,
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
    proxy: host,
    storage,
    identity,
    authorize: authorizeSignal,
    prepare: direct.present,
    node: () => currentNode.endpoint,
    report,
  });
  stops.push(knownSignaling.stop);

  const accountChanged = (reason) => {
    accountLifetime.abort();
    accountLifetime = new AbortController();
    localPreferences.invalidate();
    knownSignaling.stop();
    retire().catch(report);
    hosting.invalidate();
    proxy.broadcast('chat/view', { accountChanged: true });
    personal.restart().catch(report);
    direct.restart().catch(report);
    announce = true;
    selectUpstream.accountChanged().catch(report);
    proxy.broadcast('identity/changed', { reason });
  };

  const membershipChanged = async () => {
    await anchor().catch(report);
    await publishHead().catch(report);
    await personal.membershipChanged();
    await direct.membershipChanged();
    proxy.broadcast('devices/changed', {});
  };
  const settings = createDeviceSettings({
    identity,
    personal,
    direct,
    report,
    onChanged: membershipChanged,
  });
  register('devices', {
    ...settings.api,
    recoveryExport: () => exportMembership(identity),
    recoveryRestore: async (args) => {
      const done = await recoverAccount(identity, args);
      accountChanged('recover');
      return done;
    },
  });
  register('identity', {
    ...identity.api,

    upstream: async () => currentNode.auth.state(),

    reset: async (args, context) => {
      const state = await identity.api.reset(args);
      context.broadcast('identity/state', state);
      accountChanged('reset');
      return state;
    },
  });
  const pairing = startPairing(personal, direct, settings, enrollmentMerge, {
    onEnrolled: () => accountChanged('enroll'),
    onChanged: membershipChanged,
  });

  let startup = null;
  await identity.start();
  await Promise.all([personal.start(), direct.start()]);

  const activate = async () => {
    await pairing.recover().catch(report);
    resumeMerge();
    protectedFiles.sync();
    protectedFiles.service.open().catch(report);
    const wanted = await selectUpstream.restore().catch(report);
    if (wanted?.endpoint === currentNode.endpoint) {
      await proxy.open().catch(report);
    }
    uploader.schedule();
  };
  const start = () => {
    startup ??= activate().catch((error) => {
      startup = null;
      throw error;
    });
    return startup;
  };

  const serve = async (request, url, options) => {
    if (isProtectedFileUrl(url)) {
      const conversation = url.searchParams.get('conversation') ?? undefined;
      const service = protectedFiles?.filesFor(conversation) ?? null;
      return serveProtectedFile(request, url, service, options);
    }
    if (isRecordingUrl(url)) {
      return serveRecording(request, url, recordingStore.source, options);
    }
    if (isStudioAssetUrl(url)) {
      return serveStudioAsset(request, url, studioStore.source, options);
    }
    return new Response('Not found', { status: 404 });
  };
  return {
    storage,
    recordings: recordingStore,
    start,
    restoreUpstream,
    checkNode: (peer) => selectUpstream.checkNode(peer, self.location.origin),
    serve,
    serveVideo: videoStore.serve,
    readAppearance,
  };
}

const registerCache = (check, current) =>
  proxy.register('cache', {
    check,
    current,
    features: async () => ({
      contract: WORKER_CONTRACT,
      protocol: PROTOCOL_VERSION,
    }),
  });

const serveLocal = async (...args) => (await ready()).serve(...args);
const serveVideo = async (...args) => (await ready()).serveVideo(...args);
const appearance = async () => (await ready()).readAppearance();
const onSessionMessage = (event) => session.handle(event);
const isLocked = () => session.isLocked();

export { registerCache, appearance, serveLocal, serveVideo, report };
export { onSessionMessage, isLocked };
