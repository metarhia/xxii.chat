import { fail } from './canonical.js';
import { fieldsOf, userFieldOf } from './authorship-rules.js';
import {
  createAccept,
  createRequest,
  peerOfRecord,
  readRecord,
  verifyRecord,
} from './conversation-record.js';
import { createDirectSession } from './direct-session.js';
import { conversationIdOf, isRandomId, isUserId, peersOf } from './ids.js';
import { createKeyring } from './keyring.js';
import { createMembershipCache } from './membership-cache.js';
import { createMembershipSync } from './membership-sync.js';
import { chainOf, learnChain, proofOf } from './membership-proof.js';
import { tagOf } from './mesh-rules.js';
import { defaultValidate } from './personal-service.js';
import {
  createKeyringFiles,
  createStateFiles,
  holdLock,
  createWriter,
} from './protected-storage.js';

const LOCK_PREFIX = 'xxii:direct:';
const MAX_SESSIONS = 64;
const MAX_INCOMING = 64;
const MAX_PAGES = 16;
const MESSAGE = 'message';
const QUIET = new Set(['sync/offline', 'auth/required']);

const codeOf = (error) => error?.code ?? error?.message ?? 'direct/error';

const createDirectService = (options) => {
  const { identity, locks, files, openReplica } = options;
  const { validate = defaultValidate, broadcast = () => {} } = options;
  const { isBlocked = () => false } = options;
  const { report = () => {}, transport = null, timers, now } = options;
  const { sendPeer = async () => false } = options;
  let status = { state: 'off', code: '' };
  let active = null;
  let started = null;
  let tail = Promise.resolve();

  const serial = (task) => {
    const next = tail.then(task, task);
    tail = next.catch(() => {});
    return next;
  };

  const viewOf = (entry) => {
    const session = active?.sessions.get(entry.conversation);
    return {
      conversation: entry.conversation,
      peer: entry.personId,
      state: entry.state,
      sent: entry.request.sent && (entry.accept?.sent ?? true),
      keys: session?.keys.state().keys ?? 0,
      sync: session?.sync?.state().state ?? 'idle',
      code: session?.sync?.state().code ?? '',
      queued: session?.queue.size() ?? 0,
      outbox: session?.store.stats().outbox ?? null,
      blocked: session?.isBlocked() ?? false,
    };
  };

  const view = () => {
    if (active === null) return { ...status };
    const conversations = [...active.table.values()].map(viewOf);
    const { userId, deviceId } = active;
    return { ...status, userId, deviceId, conversations, last: active.last };
  };

  const publish = (next = status) => {
    status = next;
    broadcast('direct/state', view());
  };

  const ready = () => {
    if (status.state !== 'ready' || active === null) {
      fail(status.code || `direct/${status.state}`);
    }
    return active;
  };

  const saveTable = createWriter(async () => {
    if (active === null) return;
    const items = [...active.table.values()].map((entry) => ({
      conversation: entry.conversation,
      peer: entry.personId,
      state: entry.state,
      request: entry.request,
      accept: entry.accept,
      chain: entry.chain ?? null,
    }));
    await active.state.write('conversations', { items });
  });

  const resolveOf = (current) => async (id) => {
    if (id === current.userId) return current.members();
    return current.peers.get(id);
  };

  const persistChain = async (entry) => {
    const store = await active.peers.get(entry.personId);
    if (store === null) return;
    entry.chain = await chainOf(entry.genesis, store);
    await saveTable();
  };

  const isPublished = (entry) =>
    entry.accept !== null && entry.accept.sent && entry.request.sent;

  const openSession = async (entry) => {
    const current = active;
    const { sessions } = current;
    if (sessions.has(entry.conversation) || sessions.size >= MAX_SESSIONS) {
      return;
    }
    if (!isPublished(entry)) return;
    const { conversation, personId } = entry;
    const replica = await openReplica(conversation, current.userId);
    if (active !== current) return;
    const session = await createDirectSession({
      conversation,
      personId,
      userId: current.userId,
      deviceId: current.deviceId,
      runtime: current.runtime,
      keyring: current.keyring,
      files: current.files,
      replica,
      members: current.members,
      peers: current.peers,
      validate,
      isBlocked: (peer) => isBlocked(peer, current.userId),
      transport,
      isStarter: () =>
        entry.request.by === current.deviceId ||
        entry.accept?.by === current.deviceId,
      report,
      send: sendPeer,
      notify: () => {
        if (active === current) publish();
      },
      onChanged: async (event) => {
        if (active !== current) return;
        if (event.entities.length === 0 && !event.reset) {
          await persistChain(entry);
        }
        if (active === current) broadcast('direct/changed', event);
      },
      timers,
      now,
    });
    sessions.set(conversation, session);
    await session.open();
  };

  const knownPeer = async (personId, genesis) => {
    const { peers } = active;
    if (peers.has(personId)) {
      const store = await peers.get(personId);
      return store !== null;
    }
    if (typeof genesis !== 'string') return false;
    const learned = await learnChain(peers, { genesis, events: [] });
    return learned.userId === personId;
  };

  const fetchPeer = async (personId) => {
    const current = active;
    if (transport === null || transport.history === undefined) return false;
    let genesis = current.genesis.get(personId);
    if (!current.peers.has(personId)) {
      const first = await transport.history({
        user: personId,
        after: 0,
        limit: 0,
      });
      genesis = first.genesis;
    }
    const isKnown = await knownPeer(personId, genesis);
    if (!isKnown) return false;
    current.genesis.set(personId, genesis);
    const history = (args) => transport.history({ ...args, user: personId });
    const sync = createMembershipSync({
      members: async () => current.peers.get(personId),
    });
    await sync.exchange({ history }, false);
    return true;
  };

  const metaOf = (verified) => ({
    text: verified.text,
    by: verified.deviceId,
    digest: verified.digest,
    sent: true,
  });

  const entryOf = (personId, request, accept) => ({
    conversation: conversationIdOf(active.userId, personId),
    personId,
    state: accept === null ? 'requested' : 'open',
    request,
    accept,
    genesis: active.genesis.get(personId),
    chain: null,
  });

  const verifyItem = async (item, personId) => {
    const current = active;
    const resolve = resolveOf(current);
    const body = readRecord(item.request, 'request');
    const isMine = body.userId === current.userId;
    const request = await verifyRecord({
      text: item.request,
      kind: 'request',
      resolve,
      allowRevoked: isMine,
    });
    let accept = null;
    if (item.accept !== null) {
      const verified = await verifyRecord({
        text: item.accept,
        kind: 'accept',
        resolve,
        request,
        allowRevoked: true,
      });
      accept = metaOf(verified);
    }
    const wanted = peerOfRecord(request, current.userId);
    if (wanted !== personId) fail('direct/peer');
    return { request: metaOf(request), accept, isMine };
  };

  const learnItem = async (item) => {
    const current = active;
    const { conversation } = item;
    const { low, high } = peersOf(conversation);
    const personId = low === current.userId ? high : low;
    const known = current.table.get(conversation);
    if (
      known !== undefined &&
      (known.accept !== null || item.accept === null)
    ) {
      if (item.request === known.request.text) known.request.sent = true;
      return false;
    }
    const hasPeer = await fetchPeer(personId);
    if (!hasPeer) return false;
    const found = await verifyItem(item, personId);
    const incoming = [...current.table.values()].filter(
      (entry) => entry.state === 'incoming',
    );
    if (!found.isMine && found.accept === null) {
      if (incoming.length >= MAX_INCOMING) return false;
    }
    const entry = entryOf(personId, found.request, found.accept);
    if (!found.isMine && found.accept === null) entry.state = 'incoming';
    if (known !== undefined) Object.assign(known, entry);
    else current.table.set(conversation, entry);
    const stored = current.table.get(conversation);
    await persistChain(stored);
    if (stored.accept !== null) await openSession(stored);
    return true;
  };

  const sendRecord = async (kind, record) => {
    if (record === null || record.sent) return;
    const { genesisText, members } = active;
    const proof = await proofOf(genesisText, await members());
    const reply = await transport[kind]({ text: record.text, proof });
    if (['stored', 'duplicate'].includes(reply?.status)) record.sent = true;
  };

  const pushRecords = async () => {
    for (const entry of [...active.table.values()]) {
      if (entry.state !== 'incoming') {
        await sendRecord('request', entry.request);
      }
      await sendRecord('accept', entry.accept);
      if (entry.state === 'open') await openSession(entry);
    }
    await saveTable();
  };

  const forgetDropped = (seen) => {
    let dropped = 0;
    for (const entry of [...active.table.values()]) {
      const isGone = !seen.has(entry.conversation) && entry.state !== 'open';
      if (!isGone || !entry.request.sent) continue;
      active.table.delete(entry.conversation);
      dropped++;
    }
    return dropped;
  };

  const pullList = async () => {
    const seen = new Set();
    let changed = 0;
    let after = 0;
    let isComplete = false;
    for (let page = 0; page < MAX_PAGES && !isComplete; page++) {
      const reply = await transport.conversations({ after });
      for (const item of reply.items) {
        seen.add(item.conversation);
        try {
          if (await learnItem(item)) changed++;
        } catch (error) {
          report(error);
        }
      }
      after += reply.items.length;
      isComplete = reply.items.length === 0 || after >= reply.total;
    }
    if (isComplete) changed += forgetDropped(seen);
    return changed;
  };

  const syncConversations = () =>
    serial(async () => {
      if (active === null || transport === null) return 0;
      if (!transport.available()) return 0;
      try {
        await pushRecords();
        const learned = await pullList();
        await saveTable();
        active.last = '';
        if (learned > 0) publish();
        return learned;
      } catch (error) {
        if (active !== null) active.last = codeOf(error);
        if (!QUIET.has(codeOf(error))) report(error);
        return 0;
      }
    });

  const restoreItem = async (item) => {
    const current = active;
    if (item.chain !== null) {
      const learned = await learnChain(current.peers, item.chain);
      current.genesis.set(learned.userId, item.chain.genesis);
    }
    const { peer: personId } = item;
    const resolve = resolveOf(current);
    const request = await verifyRecord({
      text: item.request.text,
      kind: 'request',
      resolve,
      allowRevoked: true,
    });
    const entry = { ...item, personId, genesis: current.genesis.get(personId) };
    entry.request = { ...item.request, digest: request.digest };
    current.table.set(item.conversation, entry);
    if (entry.accept !== null) await openSession(entry);
  };

  const restore = async () => {
    const stored = await active.state.read('conversations');
    for (const item of stored?.items ?? []) {
      try {
        await restoreItem(item);
      } catch (error) {
        report(error);
      }
    }
  };

  const mayRead = async (deviceId) =>
    identity.useMembership(async (members) => {
      const { state } = await members.status();
      return (
        state.devices.get(deviceId)?.perms.includes('read-direct') === true
      );
    });

  const build = async (published) => {
    const { userId, deviceId, genesis } = published;
    const allowed = await mayRead(deviceId);
    if (!allowed) {
      publish({ state: 'no-access', code: 'direct/no-access' });
      return;
    }
    const release = await holdLock(locks, LOCK_PREFIX + userId);
    try {
      const { keys: keyStore, state: stateStore } = files();
      const keyFiles = createKeyringFiles(keyStore);
      const keyring = createKeyring({
        records: await keyFiles.load(),
        ...keyFiles,
      });
      const runtime = await identity.use(async (keys) => keys);
      const members = () => identity.useMembership(async (store) => store);
      const state = createStateFiles(stateStore, userId, 'direct');
      active = {
        userId,
        deviceId,
        genesisText: genesis,
        genesis: new Map(),
        runtime,
        keyring,
        members,
        files: stateStore,
        state,
        peers: createMembershipCache({ max: MAX_SESSIONS * 2 }),
        table: new Map(),
        sessions: new Map(),
        last: '',
        release,
      };
      await restore();
      publish({ state: 'ready', code: '' });
      if (transport !== null) {
        active.off = transport.onConversation?.(() => syncConversations());
      }
      syncConversations().catch(report);
    } catch (error) {
      release();
      active = null;
      throw error;
    }
  };

  const boot = async () => {
    publish({ state: 'starting', code: '' });
    try {
      await identity.start();
      const { state, code } = identity.snapshot();
      if (state !== 'ready') {
        publish({ state: 'unavailable', code: code || 'identity/off' });
        return;
      }
      await build(await identity.api.identity());
    } catch (error) {
      report(error);
      active = null;
      publish({ state: 'failed', code: codeOf(error) });
    }
  };

  const start = () => {
    started ??= serial(boot);
    return started;
  };

  const stop = async () => {
    const closing = active;
    active = null;
    started = null;
    if (closing === null) return;
    try {
      closing.off?.();
      const sessions = Array.from(closing.sessions.values());
      const closed = await Promise.allSettled(
        sessions.map((one) => one.close()),
      );
      for (const result of closed) {
        if (result.status === 'rejected') report(result.reason);
      }
    } finally {
      closing.release();
    }
  };

  const restart = () =>
    serial(async () => {
      await stop();
      started = boot();
      return started;
    });

  const conversationOf = (args) => {
    const { conversation, peer, expected } = args ?? {};
    const current = ready();
    if (expected !== undefined) {
      const { userId, deviceId } = current;
      if (expected?.userId !== userId || expected.deviceId !== deviceId) {
        fail('direct/changed');
      }
    }
    if (conversation !== undefined) return conversation;
    if (!isUserId(peer)) fail('direct/peer');
    return conversationIdOf(current.userId, peer);
  };

  const sessionOf = (args) => {
    const current = ready();
    const session = current.sessions.get(conversationOf(args));
    if (session === undefined) fail('direct/closed');
    return session;
  };

  const entryFor = (args) => {
    const entry = ready().table.get(conversationOf(args));
    if (entry === undefined) fail('direct/unknown');
    return entry;
  };

  const request = async (args) => {
    const current = ready();
    const { peer } = args ?? {};
    if (!isUserId(peer) || peer === current.userId) fail('direct/peer');
    const conversation = conversationIdOf(current.userId, peer);
    if (current.table.has(conversation)) fail('direct/exists');
    const state = (await (await current.members()).status()).state;
    const made = await createRequest({
      state,
      deviceId: current.deviceId,
      signPrivate: current.runtime.signPrivate,
      peer,
    });
    const record = { text: made.text, by: current.deviceId, sent: false };
    record.digest = made.digest;
    const entry = entryOf(peer, record, null);
    current.table.set(conversation, entry);
    await saveTable();
    publish();
    await syncConversations();
    return viewOf(entry);
  };

  const accept = async (args) => {
    const current = ready();
    const entry = entryFor(args);
    if (entry.state !== 'incoming') fail('direct/state');
    const state = (await (await current.members()).status()).state;
    const made = await createAccept({
      state,
      deviceId: current.deviceId,
      signPrivate: current.runtime.signPrivate,
      request: {
        body: { userId: entry.personId, peer: current.userId },
        digest: entry.request.digest,
      },
    });
    entry.accept = { text: made.text, by: current.deviceId, sent: false };
    entry.accept.digest = made.digest;
    entry.state = 'open';
    await saveTable();
    publish();
    await syncConversations();
    return viewOf(entry);
  };

  const decline = async (args) => {
    const current = ready();
    const entry = entryFor(args);
    if (entry.state === 'open') fail('direct/state');
    current.table.delete(entry.conversation);
    await saveTable();
    publish();
    const { conversation } = entry;
    await transport?.drop?.({ conversation }).catch((error) => {
      if (!QUIET.has(codeOf(error))) report(error);
    });
    return { conversation };
  };

  const mutate = async (args, shape = {}) => {
    const session = sessionOf(args);
    const { entity, target, fields } = { ...args, ...shape };
    await session.keys.refresh();
    const { items } = await session.store.query({ target });
    const record = items[0]?.value;
    const authored = record?.[userFieldOf(entity)] === session.store.userId;
    const named = authored
      ? { ...fieldsOf(entity, record), ...fields }
      : fields;
    const deps = isRandomId(record?.op) ? [record.op] : [];
    const done = await session.store.commit({
      entity,
      target,
      fields: named,
      opField: shape.opField,
      deps,
    });
    session.sync?.kick();
    return done;
  };

  const existing = async (args) => {
    const session = sessionOf(args);
    const { items } = await session.store.query({ target: args.id });
    const record = items[0]?.value;
    if (record === undefined || record === null) fail('direct/unknown');
    return record;
  };

  const setBlocked = async (args, value) => {
    const entry = entryFor(args);
    if (entry.state !== 'open') fail('direct/state');
    const changed = await sessionOf(args).setBlocked(value);
    if (changed) publish();
    return viewOf(entry);
  };

  const api = {
    state: async () => view(),
    list: async () => view().conversations ?? [],
    request,
    accept,
    decline,
    block: async (args) => setBlocked(args, true),
    unblock: async (args) => setBlocked(args, false),
    query: async (args) => sessionOf(args).store.query(args),
    mutate: async (args) => {
      if (args?.entity === 'receipt') fail('direct/reserved');
      return mutate(args);
    },
    post: async (args) =>
      mutate(args, { entity: MESSAGE, target: args?.id, opField: 'op' }),
    edit: async (args) => {
      await existing(args);
      return mutate(args, { entity: MESSAGE, target: args.id, opField: 'op' });
    },
    remove: async (args) => {
      const record = await existing(args);
      const fields = { content: '', deleted: args.deleted ?? Date.now() };
      if (record.pinned) fields.pinned = false;
      const shape = { entity: MESSAGE, target: args.id, fields, opField: 'op' };
      return mutate(args, shape);
    },
    delivery: async (args) => {
      const opIds = Array.isArray(args?.opIds) ? args.opIds : [];
      return sessionOf(args).receipts(opIds);
    },
    read: async (args) => {
      const opIds = Array.isArray(args?.opIds) ? args.opIds : [];
      const session = sessionOf(args);
      await session.keys.refresh();
      await session.markRead(opIds);
      session.sync?.kick();
      return { count: opIds.length };
    },
  };

  const blocksChanged = async () => {
    if (active === null) return;
    for (const session of active.sessions.values()) {
      await session.syncBlock().catch(report);
    }
    publish();
  };

  const membershipChanged = async () => {
    const current = active;
    if (current === null) {
      if (status.state === 'no-access') restart().catch(report);
      return;
    }
    const allowed = await mayRead(current.deviceId);
    if (active !== current) return;
    if (!allowed) {
      publish({ state: 'no-access', code: 'direct/no-access' });
      restart().catch(report);
      return;
    }
    for (const session of current.sessions.values()) {
      await session.changed().catch(report);
    }
    await syncConversations();
  };

  const present = async (personId, client) => {
    const current = active;
    if (!current || !isUserId(personId)) return false;
    if (current.userId === personId) return true;
    const conversation = conversationIdOf(current.userId, personId);
    const entry = current.table.get(conversation);
    const session = current.sessions.get(conversation);
    if (!entry?.accept || !session || session.isBlocked()) return false;
    const peerStore = await current.peers.get(personId);
    const peerGenesis = current.genesis.get(personId);
    if (!peerStore || !peerGenesis) return false;
    const own = await proofOf(current.genesisText, await current.members());
    const other = await proofOf(peerGenesis, peerStore);
    if (active !== current || session.isBlocked()) return false;
    const request = entry.request.text;
    const accept = entry.accept.text;
    const initiated = readRecord(request, 'request').userId === current.userId;
    await client.load('protected');
    if (active !== current || session.isBlocked()) return false;
    const reply = await client.api.protected.admit({
      request,
      accept,
      from: initiated ? own : other,
      to: initiated ? other : own,
    });
    return (
      active === current &&
      !session.isBlocked() &&
      (reply?.status === 'stored' || reply?.status === 'duplicate')
    );
  };

  const reconnected = async () => {
    const current = active;
    if (current === null) return;
    await syncConversations();
    if (active !== current) return;
    for (const session of current.sessions.values()) {
      session.sync?.reconnected();
    }
  };

  const devices = async (list) => {
    if (status.state !== 'ready' || active === null) return;
    const wanted = new Set(list);
    for (const session of active.sessions.values()) {
      const { mesh } = session;
      for (const { deviceId } of mesh.state()) {
        if (!wanted.has(deviceId)) mesh.detach(deviceId);
      }
      for (const deviceId of wanted) await mesh.attach(deviceId);
    }
  };

  const frame = async (deviceId, text) => {
    if (status.state !== 'ready' || active === null) return false;
    const found = tagOf(text);
    const session = found === null ? null : active.sessions.get(found);
    return session?.mesh.receive(deviceId, text) ?? false;
  };

  return {
    api,
    devices,
    frame,
    start,
    stop,
    restart,
    membershipChanged,
    blocksChanged,
    reconnected,
    present,
    syncConversations,
    state: view,
    active: () => active,
  };
};

export { LOCK_PREFIX, createDirectService };
