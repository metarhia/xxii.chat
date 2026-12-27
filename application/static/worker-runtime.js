import { Metacom, MetacomProxy } from './metacom.js';
import { installStorageOwner, open } from './globalstorage.js';
import * as globalStorage from './globalstorage.js';
import { bodyKeyOf } from './binary-io.js';
import { productSchema } from './storage-schema.js';
import { createSelectedUpstream } from './selected-upstream.js';
import { pinnedHome, pinnedName } from './node-trust.js';
import { createEnrollmentMerge } from './enrollment-merge.js';
import { readProtectedValue } from './protected-records.js';
import { createLocalAttachments } from './local-attachments.js';
import { createLocalPreferences } from './local-preferences.js';
import { readInstallPreference } from './local-preferences.js';
import { SETTINGS_KEY, targetOf } from './personal-merge.js';
import { checkValue } from './personal-registry.js';
import { chosenLanguage } from './locale.js';
import { WORKER_CONTRACT } from './release-contract.js';
import { isRecordingUrl, serveRecording } from './recording-route.js';
import { createRecordingStore } from './recording-store.js';
import { programFileOf } from './recording-files.js';
import { createRecordingSync } from './file-recordings.js';
import {
  createStudioStore,
  isStudioAssetUrl,
  serveStudioAsset,
} from './studio-store.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { createIdentityService } from './identity.js';
import { deviceName } from './identity-records.js';
import { createUpstreamAuth } from './upstream-auth.js';
import { createDeviceSettings } from './device-settings-service.js';
import { createFileRights } from './file-rights.js';
import { createPairingService } from './pairing-service.js';
import { createServerRelay } from './pairing-relay.js';
import { createPairingJournal } from './pairing-journal.js';
import { createGuestRoutes } from './mesh-routes.js';
import { createDirectService } from './direct-service.js';
import { createPersonalSync, personalNode } from './personal-sync.js';
import { b64u, coded } from './canonical.js';
import { createRelayUnit } from './relay-unit.js';
import { createProtectedRelay } from './protected-relay.js';
import { createChatLists } from './chat-lists.js';
import { createListAccounts } from './list-accounts.js';
import { createChatPeers } from './chat-peers.js';
import { createNodeHistory } from './node-history.js';
import { createFileService } from './file-service.js';
import { createFileLinks } from './protected-file-links.js';
import { createPeerTransfer } from './peer-transfer.js';
import { createNodeBlobs } from './node-blobs.js';
import { isProtectedFileUrl, serveProtectedFile } from './file-playback.js';
import { isWatchFileUrl, serveWatchFile } from './file-watch.js';
import { createPending, createShares } from './file-shares.js';
import { directScope, personalScope } from './scopes.js';
import { isDirectScope, pairOfScope } from './scopes.js';
import { pairFor } from './pair.js';
import { exportAccount, recoverAccount } from './account-recovery.js';
import { reviewBackup } from './account-recovery.js';

import { STORAGE_NAME, storageDetails } from './storage-usage.js';
import { composeServices, createOwnerLifecycle } from './owner-lifecycle.js';
import { NODE_UNITS, unsupportedStorage } from './owner-lifecycle.js';
import { runStorageCommand } from './storage-commands.js';
import { createRetention } from './storage-retention.js';
import { createRetentionMarker } from './storage-retention.js';
import { watchStale } from './stale-notice.js';
import { createConflictService } from './conflict-service.js';
import { createWorkerSession } from './worker-session.js';
import { LOCK_KEY, lockedError } from './session-rules.js';
import { createAccountSync } from './account-sync.js';
import { createAccountWriter } from './account-writer.js';

const report = (error) => {
  console.log('Service Worker:', error.message);
};

const RECORDINGS_DELAY_MS = 30000;
const LANGUAGE_KEY = 'xxii:language';
const FOLLOWED = 'subscriptions';
const FOLLOWED_PAGE = 64;
const FOLLOWED_TARGETS = 256;

const languageLook = (stored) => {
  const languages = globalThis.navigator?.languages ?? [];
  return ['', '', '', chosenLanguage(stored ?? '', languages)].join(',');
};

const followedChats = (items) =>
  items
    .map((item) => item.value)
    .filter((value) => value?.on === true)
    .map((value) => value.key);

const PAIRS = 'direct-pairs';

const pairIn = async (personal, userId, conversation) => {
  if (personal?.state().userId !== userId) return null;
  const target = targetOf(PAIRS, conversation);
  const page = await personal.api.query({ entity: PAIRS, target });
  const value = page.items[0]?.value;
  if (value?.on !== true) return null;
  const { request, accept, policy = '' } = value;
  return { request, accept, policy };
};

const vouchIn = async (personal, userId, conversation, pair) => {
  if (personal?.state().userId !== userId) throw coded('personal/changed');
  const target = targetOf(PAIRS, conversation);
  const fields = { on: true, key: conversation, ...pair };
  const mutation = pair ? { fields } : { gone: true };
  await personal.api.mutate({ entity: PAIRS, target, ...mutation });
};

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
  forwards: (unit) => NODE_UNITS.has(unit),
  protection: {
    session: 'required',
    verify: async (peer) => (await ready()).checkNode(peer),
  },
});
storageState.attach(proxy);

const own = self.serviceWorker;
own?.addEventListener('statechange', () => {
  if (own.state === 'redundant') lifecycle.retire().catch(report);
});
lifecycle.start();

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
      if (!ended()) session.locked();
      services.close().catch(report);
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
    readAppearance: async () => {
      if (full) return full.readAppearance();
      if (ended()) return '';
      return languageLook(await readInstallPreference(storage, LANGUAGE_KEY));
    },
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
  const listen = (emitter, name, listener) => {
    emitter.on(name, listener);
    removers.push(() => emitter.off(name, listener));
  };
  const name = deviceName(self.navigator?.userAgent);
  const identity = createIdentityService({ storage, name });
  const currentNode = {
    endpoint: self.location.origin,
    desired: self.location.origin,
    auth: null,
    selection: null,
  };
  const afterLogin = { run: () => {} };
  const routes = createGuestRoutes();
  const chatWiring = { lists: null, peers: null, direct: null };
  let announce = false;
  let clock = null;
  const upstreamReady = () => {
    if (!announce) return;
    announce = false;
    proxy.broadcast('identity/upstreamReady', {});
  };
  const renew = (client, reason) => {
    const { auth, selection, endpoint } = currentNode;
    if (client !== proxy.server) return;
    chatWiring.direct?.nodes.close();
    chatWiring.direct?.serving(false).catch(report);
    chatWiring.lists?.blocksChanged().catch(report);
    chatWiring.peers?.recheck().catch(report);
    if (reason !== 'admission') return;
    const renewed = (state) => {
      if (state?.state !== 'authenticated' || auth !== currentNode.auth) return;
      announce = true;
      afterLogin.run();
      upstreamReady();
    };
    selection.signIn(auth, client, endpoint).then(renewed).catch(report);
  };
  const bootstrap = createUpstreamAuth({
    identity,
    origin: self.location.origin,
    verifyNode: (...args) => currentNode.selection.verifyNode(...args),
    onClosed: renew,
    report,
  });

  currentNode.auth = bootstrap;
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
  async function readAppearance() {
    const languages = globalThis.navigator?.languages ?? [];
    const [installed, owner] = await Promise.all([
      readInstallPreference(storage, LANGUAGE_KEY),
      account(),
    ]);
    if (!owner) return languageLook(installed);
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
    const look = ['theme', 'textSize', 'density'].map((key) =>
      checkValue(entity, key, settings[key]) ? settings[key] : '',
    );
    const stored = [installed, settings.language].find((tag) =>
      checkValue(entity, 'language', tag),
    );
    return [...look, chosenLanguage(stored ?? '', languages)].join(',');
  }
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
  // The storage of the node, from the description it signed and the
  // device pinned: the copies of its lists are kept under it
  const nodeName = async () => {
    const live = connection()?.nodeIdentity?.replica;
    if (typeof live === 'string') return live;
    const owner = await account();
    if (owner === null) return '';
    return pinnedName(storage, currentNode.desired, owner.userId);
  };
  const accountHooks = { changed: () => {} };
  const accountSync = createAccountSync({
    useAccount: identity.useAccount,
    client: () => connection()?.client ?? null,
    onChanged: () => accountHooks.changed(),
    report,
    origin: self.location.origin,
  });
  const nodeHistory = createNodeHistory({
    storage,
    localAuthor: (chat, author) => chatWiring.direct.isLocal(chat, author),
    connection: () => {
      const found = connection();
      if (found === null) return null;
      const name = found.nodeIdentity?.replica ?? '';
      const device = chatWiring.lists?.local()?.deviceId;
      return { client: found.client, address: found.node, name, device };
    },
    recover: recoverLists,
    library: globalStorage,
    broadcast: (name, data) => proxy.broadcast(name, data),
    signKey: async () => {
      const keys = await identity.use(async (found) => found);
      const publicKey = b64u(keys.signPublic);
      return { privateKey: keys.signPrivate, publicKey };
    },
    report,
  });
  stops.push(nodeHistory.close);
  register('nodehistory', nodeHistory.api);
  const listAccounts = createListAccounts({
    storage,
    account,
    useAccount: identity.useAccount,
    useKeys: identity.use,
    client: () => connection()?.client ?? null,
    broadcast: (name, data) => proxy.broadcast(name, data),
    report,
  });
  stops.push(listAccounts.close);
  register('accounts', { state: (args) => listAccounts.state(args) });
  const protectedRelay = createProtectedRelay(
    () => connection()?.client ?? null,
  );
  const protectedUnit = createRelayUnit('protected', 'sync/offline');
  for (const name of ['invite', 'withdraw', 'policy']) {
    protectedRelay[name] = async (args) => {
      const link = connection();
      const unit = await protectedUnit(link?.client);
      if (connection()?.sessionId !== link.sessionId) {
        throw coded('sync/offline');
      }
      return unit[name](args);
    };
  }
  stops.push(protectedRelay.close);
  createLocalAttachments({ storage, proxy: host, account, report });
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
    onClosed: renew,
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
      if (endpoint !== currentNode.desired) chatWiring.direct?.nodes.close();
      currentNode.desired = endpoint;
    },
    install: async ({ client, auth, endpoint }) => {
      lifetime.signal.throwIfAborted();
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

  listen(storage, 'refused', (entry) => {
    if (entry.code !== 'ECLOCK') return;
    clock = { code: entry.code, time: entry.time };
    proxy.broadcast('storage/clock', clock);
  });
  listen(storage, 'recover', () => {
    proxy.broadcast('chat/view', { reload: true });
  });
  listen(storage, 'error', report);
  listen(proxy, 'upstream', ({ server, connected }) => {
    if (server !== proxy.server || connected) return;
    currentNode.auth.disconnect();
    chatWiring.direct?.nodes.close();
  });

  listen(proxy, 'error', (error) => {
    console.log('Service Worker: metacom error:', error.message);
  });

  const scans = new Map();
  stops.push(() => {
    for (const { controller } of scans.values()) controller.abort();
  });
  const chatRecords = {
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
  };

  const publishHead = async () => {
    const link = connection();
    if (!link) return;
    const { auth, endpoint } = currentNode;
    await currentNode.selection.signIn(auth, link.client, endpoint);
  };

  const MAX_REACHABLE = 32;

  const fileWiring = { files: null, recordings: null };

  const startDirectService = (blocks) => {
    const service = createDirectService({
      createNodes: routes.createNodes,
      identity,
      storage,
      accounts: listAccounts.accounts,
      readList: accountSync.readList,
      signal: AbortSignal.any([lifetime.signal, storage.keys.session.signal]),
      session: () => connection()?.sessionId ?? '',
      home: async (userId, deviceId) => {
        const link = connection();
        if (!link) return pinnedHome(storage, currentNode.desired, userId);
        if (link.userId !== userId || link.deviceId !== deviceId) return null;
        return { endpoint: link.node, ...link.nodeIdentity };
      },
      connect: (url, options) => Metacom.create(url, options),
      ...blocks,
      onBlocked: async () => {
        await chatWiring.lists?.blocksChanged();
        await chatWiring.peers?.recheck();
      },
      transport: protectedRelay,
      broadcast: (name, data) => {
        proxy.broadcast(name, data);
        if (name === 'direct/state') {
          chatWiring.lists?.requestsChanged().catch(report);
        }
      },
      report,
    });
    chatWiring.direct = service;
    register('direct', { ...service.api, ...routes.api(service.nodes) });
    stops.push(service.stop);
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

  // The own device as the personal list signs and reads with it
  const personalAccount = async () => {
    const own = await account();
    if (own === null) return null;
    const keys = await identity.use(async (found) => found);
    const state = await identity.useAccount(async (store) => store.state());
    return {
      userId: own.userId,
      deviceId: own.deviceId,
      state,
      signPrivate: keys.signPrivate,
      seed: (number) => listAccounts.seedOf(number),
    };
  };

  const personalFiles = {
    seal: (...args) => fileWiring.files.seal(...args),
    stage: (...args) => fileWiring.files.stage(...args),
    copy: (...args) => fileWiring.files.copy(...args),
    release: (...args) => fileWiring.files.release(...args),
  };

  // Followed open chats are the personal collection `subscriptions`
  const followingOf = (unit) => {
    const page = async (after) => {
      const args = { entity: FOLLOWED, after, limit: FOLLOWED_PAGE };
      const found = await unit.api.query(args);
      return { chats: followedChats(found.items), next: found.next };
    };
    const has = async (chat) => {
      const target = targetOf(FOLLOWED, chat);
      const found = await unit.api.query({ entity: FOLLOWED, target });
      return followedChats(found.items).includes(chat);
    };
    return { page, has };
  };

  // A chat followed now is read at once; a long change reads all of them
  const followedNow = async (unit, ids = []) => {
    const lists = chatWiring.lists;
    const targets = ids.filter((id) => id.startsWith(`${FOLLOWED}:`));
    if (!lists || targets.length === 0) return;
    if (targets.length > FOLLOWED_TARGETS) {
      await lists.followedChanged();
      return;
    }
    const found = await unit.api.query({ entity: FOLLOWED, targets });
    await lists.followedChanged(followedChats(found.items));
  };

  const startPersonal = (direct) => {
    const service = createPersonalSync({
      storage,
      node: personalNode(() => connection()?.client ?? null),
      nodeName,
      account: personalAccount,
      files: personalFiles,
      recordOf: () => nodeHistory.newest(),
      broadcast: (name, data) => {
        proxy.broadcast(name, data);
        const isState = name === 'personal/state';
        if (!isState && name !== 'personal/changed') return;
        const isReady = isState && data?.state === 'ready';
        const has = (entity) => data?.entities?.includes(entity) ?? false;
        resumeMerge();
        if (isState || has('accepted-groups') || has('contacts')) {
          chatWiring.lists?.requestsChanged().catch(report);
        }
        if (isState || has('blocked-contacts')) {
          direct.blocksChanged().catch(report);
        }
        if (isReady || has(PAIRS)) direct.pairsChanged().catch(report);
        if (has(FOLLOWED)) followedNow(service, data.ids).catch(report);
        if (isReady) {
          chatWiring.lists?.blocksChanged().catch(report);
          chatWiring.lists?.followedChanged().catch(report);
        }
      },
      report,
    });
    const resumeChats = async () => {
      const link = connection();
      if (!link) return;
      await link.client.load('admission');
      if (connection()?.sessionId !== link.sessionId) return;
      const { state } = await link.client.api.admission.state();
      await direct.start();
      if (connection()?.sessionId !== link.sessionId) return;
      await direct.serving(state === 'accepted', link.userId);
      if (connection()?.sessionId !== link.sessionId) return;
      direct.reconnected().catch(report);
      chatWiring.lists?.reconnected().catch(report);
      chatWiring.peers?.recheck().catch(report);
    };
    afterLogin.run = () => {
      accountSync.connected().catch(report);
      service.reconnected().catch(report);
      resumeChats().catch(report);
      nodeHistory.connected().catch(report);
      resumeMerge();
    };
    register('personal', service.api);
    stops.push(service.stop);
    return service;
  };

  const fileRightsOf = (direct, blobsOf) =>
    createFileRights({
      local: () => chatWiring.lists?.local() ?? null,
      lists: () => chatWiring.lists?.peer ?? null,
      peerOf: (userId, device) => listAccounts.peerDevice(userId, device),
      isBlocked: direct.isPeerBlocked,
      isPending: (entry) => blobsOf().isPending(entry),
    });

  const startShares = (own, files, nodeBlobs) => {
    const localScope = async () => {
      const owner = await account();
      return `local:file-shares:${owner?.userId ?? ''}`;
    };
    const shares = createShares({
      personal: {
        sourceOf: own.sourceOf,
        mutate: own.api.mutate,
        query: own.api.query,
      },
      files: { copy: (scope, file) => files.copy(scope, file) },
      node: { link: nodeBlobs.link, unlink: nodeBlobs.unlink },
      pending: createPending({ storage, scope: localScope }),
      scope: async () => own.state().scope,
    });
    const RECORDINGS = 'recordings';
    const targetOfRecording = (recording) => {
      if (typeof recording !== 'string') throw coded('files/invalid');
      return targetOf(RECORDINGS, recording);
    };
    const blobOf = (recording) =>
      shares.blobOf(RECORDINGS, targetOfRecording(recording));
    listen(proxy, 'upstream', ({ connected }) => {
      if (connected) shares.flush().catch(report);
    });
    return {
      share: async ({ recording }) => {
        const target = targetOfRecording(recording);
        const source = await own.sourceOf(RECORDINGS, target);
        if (source) return shares.create(RECORDINGS, target);
        const kept = await fileWiring.recordings?.keep(recording);
        if (!kept) throw coded('files/missing');
        return null;
      },
      sharedLink: ({ hash }) => shares.show(hash),
      sharedLinks: async ({ recording }) => {
        const blob = await blobOf(recording);
        return blob ? shares.linksOf(blob) : [];
      },
      unshare: ({ hash }) => shares.withdraw(hash),
      unshareAll: async ({ recording }) => {
        const blob = await blobOf(recording);
        return blob ? shares.withdrawFile(blob) : 0;
      },
    };
  };

  const startFiles = (direct, own) => {
    const blobsOf = () => fileWiring.files.blobs;
    const served = {
      has: (entry, id) => blobsOf().has(entry, id),
      read: (entry, id) => blobsOf().read(entry, id),
      isPending: (entry) => blobsOf().isPending(entry),
    };
    const links = createFileLinks({
      proxy: host,
      authorize: fileRightsOf(direct, blobsOf),
      blobs: served,
      storage,
      transfer,
      report,
    });
    stops.push(() => links.close());
    const nodeBlobs = createNodeBlobs({
      connection: () => connection()?.client ?? null,
      guest: () => (proxy.server?.active ? proxy.server : null),
      storage,
      report,
    });
    const devices = () =>
      links.devices().map((device) => ({
        get: (route, id, signal) => links.peer.get(device, route, id, signal),
      }));
    const files = createFileService({
      storage,
      account,
      keyOf: async (chat, operation, blob) => {
        const isOwn = chat === own.state().scope;
        const lists = chatWiring.lists;
        if (isOwn) return own.keyOf(chat, operation, blob);
        return lists?.fileKeyOf?.(chat, operation, blob) ?? null;
      },
      isStored: async (chat, operation) => {
        if (chat === own.state().scope) return true;
        const seq = await chatWiring.lists?.peer.seqOf(chat, operation);
        return typeof seq === 'number';
      },
      nodeBlobs,
      peers: devices,
      broadcast: (name, data) => proxy.broadcast(name, data),
      report,
    });
    register('protectedfiles', {
      ...files.api,
      ...startShares(own, files, nodeBlobs),
      configure: async (patch) => {
        const settings = await files.api.configure(patch);
        if (patch?.publish) fileWiring.recordings?.publish().catch(report);
        return settings;
      },
    });
    fileWiring.files = files;
    return { files, links, nodeBlobs };
  };

  const recordingOf = (meta) => ({
    id: meta.id,
    meta,
    open: async () => {
      const file = programFileOf(meta.extension);
      const source = await recordingStore.source(meta.id, file);
      if (!source) throw coded('recordings/unavailable');
      return { size: source.size, stream: () => source.read(0, source.size) };
    },
  });

  const startRecordings = (personal, files) => {
    const recordings = createRecordingSync({
      personal: personal.api,
      files: { hold: files.hold, settings: files.api.settings },
      storage,
      source: {
        list: async (args) => {
          const page = await recordingStore.list(args);
          return { items: page.items.map(recordingOf), next: page.next };
        },
        entry: async (recording) => {
          const meta = await recordingStore.api.meta({ recording });
          return meta ? recordingOf(meta) : null;
        },
      },
      account,
      identity: account,
      report,
    });
    listen(storage, 'change', (event) => recordings.changed(event));
    const missed = () => recordings.publish().catch(report);
    const timer = setTimeout(missed, RECORDINGS_DELAY_MS);
    stops.push(() => clearTimeout(timer));
    fileWiring.recordings = recordings;
  };

  const signer = async () => {
    const own = await account();
    if (own === null) throw coded('auth/required');
    const keys = await identity.use(async (found) => found);
    const state = await identity.useAccount(async (store) => store.state());
    return { state, deviceId: own.deviceId, signPrivate: keys.signPrivate };
  };

  // R1: groups of strangers wait for `accepted-groups`; a contact is an
  // open direct chat or a kept contact
  const requestsOf = (direct, unit) => {
    const valueIn = async (entity, key) => {
      const target = targetOf(entity, key);
      const page = await unit.api.query({ entity, target });
      return page.items[0]?.value ?? null;
    };
    const acceptedOf = async (chat) => {
      const value = await valueIn('accepted-groups', chat);
      return value?.on === true ? value.since : 0;
    };
    const isContact = async (userId) => {
      const own = await account();
      await unit.readBlock(userId, own?.userId);
      if (unit.isBlocked(userId, own?.userId)) return false;
      const pair = pairFor(own?.userId ?? '', userId);
      const isDirect =
        pair !== '' && direct.mode(directScope(pair)) !== 'blocked';
      if (isDirect) return true;
      const value = await valueIn('contacts', userId);
      return value?.on === true;
    };
    return { acceptedOf, isContact };
  };

  // A block holds only the direct chat: a group key leaves no member out
  // The own picture for `profile` entries, from the personal list; none
  // is written while the list is read or when files stay on the device
  const ownProfileOf = (files, own) => async () => {
    const expected = own.state();
    if (expected.state !== 'ready') return null;
    const settings = await files.api.settings();
    if (settings.profile === 'local') return null;
    const target = targetOf('profile', SETTINGS_KEY);
    const { items } = await own.api.query({
      entity: 'profile',
      target,
      expected,
    });
    const { avatar, operation } = items[0].value ?? {};
    if (!avatar) return { file: null, from: null };
    if (!operation) return null;
    return { file: avatar, from: { chat: expected.scope, operation } };
  };

  const blocksOf = (direct, own) => async (chat) => {
    if (!isDirectScope(chat)) return '';
    if (own.state().state !== 'ready') return 'keys/none';
    return direct.blockOfChat(chat);
  };

  const startChats = (direct, files, requests, own, nodeBlobs) => {
    const lists = createChatLists({
      storage,
      broadcast: (name, data) => proxy.broadcast(name, data),
      client: () => connection()?.client ?? null,
      nodeName,
      account,
      signer,
      personalHead: () => own.reconnected().catch(report),
      following: followingOf(own),
      files,
      changed: (chat) => chatWiring.peers?.changed(chat),
      direct: (item) => chatWiring.peers?.direct(item),
      remote: direct.remote,
      nodes: direct.nodes,
      place: (item, guest) => {
        if (!guest) return files.place(item, nodeBlobs);
        return direct.nodes.upload(pairOfScope(item.chat), (connection) => {
          const target = createNodeBlobs({ storage, connection, report });
          return files.place(item, target);
        });
      },
      recordOf: () => nodeHistory.newest(),
      blockOf: blocksOf(direct, own),
      ownProfile: ownProfileOf(files, own),
      requests,
      accounts: listAccounts.accounts,
      pairOf: listAccounts.pairOf,
      report,
    });
    const peers = createChatPeers({
      local: () => lists.local(),
      peerDevice: listAccounts.peerDevice,
      isBlocked: direct.isPeerBlocked,
      lists: lists.peer,
      send: (device, text) => {
        proxy.broadcast('peerchat/outbound', { device, text });
      },
      reach: (scope) => proxy.broadcast('peerchat/reach', { scope }),
      online: () => connection()?.client?.active === true,
      report,
    });
    chatWiring.lists = lists;
    chatWiring.peers = peers;
    stops.push(() => {
      peers.close();
      lists.close().catch(report);
      chatWiring.lists = null;
      chatWiring.peers = null;
    });
    return lists;
  };

  const registerPeerChat = (links) => {
    register('peerchat', {
      devices: async (args, context) => {
        const given = Array.isArray(args?.devices) ? args.devices : [];
        const listed = given.slice(0, MAX_REACHABLE);
        links.setReachable(listed, context.client);
        routes.linked(context.client, listed);
        return chatWiring.peers?.devices({ devices: listed }) ?? 0;
      },
      frame: async (args) => chatWiring.peers?.frame(args) ?? false,
    });
  };

  const startPairing = (settings, merge, hooks) => {
    const { onEnrolled, onChanged, writer } = hooks;
    const pairing = createPairingService({
      identity,
      writer,
      readList: accountSync.readList,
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
    const revoke = async (args) => {
      const done = await writer.remove(args);
      settings.api.retire().catch(report);
      return done;
    };
    register('link', { ...pairing.api, revoke });
    return pairing;
  };

  let personal = null;
  const direct = startDirectService({
    isBlocked: (peer, userId) => personal?.isBlocked(peer, userId) ?? false,
    isBlockKnown: (peer, userId) =>
      personal?.isBlockKnown(peer, userId) ?? false,
    readBlock: (peer, userId) => personal?.readBlock(peer, userId),
    blocksReady: () => personal?.state().state === 'ready',
    readPair: (userId, id) => pairIn(personal, userId, id),
    writePair: (userId, id, pair) => vouchIn(personal, userId, id, pair),
  });
  personal = startPersonal(direct);
  enrollmentMerge = createEnrollmentMerge({
    storage,
    identity,
    personal,
  });
  const { files, links, nodeBlobs } = startFiles(direct, personal);
  startRecordings(personal, files);
  const requests = requestsOf(direct, personal);
  const chatLists = startChats(direct, files, requests, personal, nodeBlobs);
  async function recoverLists(name, progress, save) {
    if (!progress.personal) {
      await personal.recover(name, progress, save);
      progress = { personal: true };
      await save(progress);
    }
    await chatLists.recover(name, progress, save);
  }

  const page = (args, context) => {
    const chat = args?.chat;
    if (isDirectScope(chat ?? '') && !direct.has(chat)) {
      throw new Error('Not a chat of this account');
    }
    nodeHistory.opened(chat);
    return chatLists.api.page(args, context);
  };
  const send = async (args, context) => {
    const sent = await chatLists.api.send(args, context);
    personal.sent(args.chat).catch(report);
    return sent;
  };
  register('chat', { ...chatRecords, ...chatLists.api, page, send });
  registerPeerChat(links);

  const accountChanged = (reason) => {
    accountLifetime.abort();
    accountLifetime = new AbortController();
    localPreferences.invalidate();
    proxy.broadcast('chat/view', { accountChanged: true });
    personal.restart().catch(report);
    direct.restart().catch(report);
    chatLists.restart().catch(report);
    chatWiring.peers?.recheck().catch(report);
    announce = true;
    selectUpstream.accountChanged().catch(report);
    proxy.broadcast('identity/changed', { reason });
  };

  const membershipChanged = async () => {
    const notified = direct.membershipChanged().catch(report);
    await publishHead().catch(report);
    await personal.membershipChanged();
    await notified;
    await chatLists.membershipChanged().catch(report);
    await chatWiring.peers?.recheck().catch(report);
    proxy.broadcast('devices/changed', {});
  };
  const accountWriter = createAccountWriter({
    identity,
    append: accountSync.append,
    onChanged: membershipChanged,
  });
  accountHooks.changed = () => membershipChanged().catch(report);
  const settings = createDeviceSettings({
    identity,
    personal,
    writer: accountWriter,
    report,
  });
  register('devices', {
    ...settings.api,
    recoveryExport: () => exportAccount(identity),
    recoveryReview: (args) =>
      reviewBackup({ read: accountSync.recoverReader, args }),
    recoveryRestore: async (args) => {
      const { send, recoverReader: read } = accountSync;
      const done = await recoverAccount({ identity, send, read, args });
      accountChanged('recover');
      return done;
    },
  });
  register('identity', {
    ...identity.api,

    upstream: async () => {
      const state = await currentNode.auth.state();
      return { ...state, clock };
    },

    reset: async (args, context) => {
      const state = await identity.api.reset(args);
      context.broadcast('identity/state', state);
      accountChanged('reset');
      return state;
    },
  });
  const pairing = startPairing(settings, enrollmentMerge, {
    onEnrolled: () => accountChanged('enroll'),
    onChanged: membershipChanged,
    writer: accountWriter,
  });

  let startup = null;
  await identity.start();
  await Promise.all([personal.start(), direct.start()]);
  await chatLists.start();

  const activate = async () => {
    await pairing.recover().catch(report);
    resumeMerge();
    const wanted = await selectUpstream.restore().catch(report);
    if (wanted?.endpoint === currentNode.endpoint) {
      await proxy.open().catch(report);
    }
  };
  const start = () => {
    startup ??= activate().catch((error) => {
      startup = null;
      throw error;
    });
    return startup;
  };

  const watchLocal = async (page, request, options) => {
    if (!page.chat) return null;
    const { chat, operation, blob } = page;
    const route = { chat, operation, blob, name: '', mime: '', size: 0 };
    return files.serveLocal(route, request, options).catch(() => null);
  };

  const serve = async (request, url, options) => {
    if (isProtectedFileUrl(url)) {
      return serveProtectedFile(request, url, files, options);
    }
    if (isWatchFileUrl(url)) {
      const { waitUntil } = options;
      const local = (page, asked, { contentType }) =>
        watchLocal(page, asked, { contentType, waitUntil });
      const args = { ...options, nodeBlobs, local, watch: files.watch };
      return serveWatchFile(request, url, args);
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
const appearance = async () => (await ready()).readAppearance();
const onSessionMessage = (event) => session.handle(event);
const isLocked = () => session.isLocked();

export { registerCache, appearance, serveLocal, report };
export { onSessionMessage, isLocked };
