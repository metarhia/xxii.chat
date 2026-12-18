import { coded, fail, hasExactKeys, utf8 } from './canonical.js';
import { AUTH_CHANNEL, answerChallenge, channelContext } from './auth.js';
import { originAudience, readChallenge } from './auth.js';
import { isFullAt } from './account-list.js';
import { isReachable, sameHome } from './node-home.js';
import { matchesNodeKey, verifyGuestNode } from './node-trust.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { SUITE } from './suite.js';
import { queueLock } from './queue-lock.js';

const UNAVAILABLE = 'guest/unavailable';
const EVENTS = [
  'signal/message',
  'call/state',
  'call/ringing',
  'call/signal',
  'call/ended',
];
const MISMATCH = 'node/key-mismatch';

const evidencePage = (texts, after) => {
  const events = [];
  let total = 0;
  for (const text of texts.slice(after, after + 16)) {
    const size = utf8(text).length;
    if (size > 8192) fail('account/size');
    if (total + size > 65536) break;
    events.push(text);
    total += size;
  }
  return events;
};

const challengeOf = async (client, home) => {
  const nonce = crypto.randomUUID();
  const origin = home.endpoint;
  const proposal = { protocol: PROTOCOL_VERSION, suite: SUITE, origin, nonce };
  const { challenge, node } = await client.api.auth.challenge(proposal);
  const read = await readChallenge(challenge);
  const { id: sessionId, role, audience } = read.challenge;
  await verifyGuestNode({ client, home, nonce, sessionId, reply: node });
  const expected = await originAudience(origin);
  if (role !== 'server' || audience !== expected) {
    fail(MISMATCH);
  }
  return read;
};

const sameRoute = (current, entry) =>
  current?.request === entry.request &&
  current.userId === entry.userId &&
  current.deviceId === entry.deviceId &&
  current.peer === entry.peer &&
  sameHome(current.home, entry.home);

const disconnect = (node) => {
  clearTimeout(node.timer);
  const { client } = node;
  node.client = null;
  node.session = '';
  if (!client) return;
  client.close();
  for (const listener of [...node.listeners]) listener('close');
};

const createContactNodes = (options) => {
  const { identity, route, connect, idle = 30000, backoff = 1000 } = options;
  const { report = () => {}, positions = new Map() } = options;
  const nodes = new Map();

  const get = (conversation) => {
    let node = nodes.get(conversation);
    if (!node) {
      node = {
        conversation,
        serial: queueLock(),
        realtime: queueLock(),
        login: queueLock(),
        pending: new Set(),
        listeners: new Set(),
        code: '',
        retry: 0,
        delay: backoff,
      };
      nodes.set(conversation, node);
    }
    return node;
  };

  const release = (node) => {
    if (node.listeners.size || node.pending.size) return;
    clearTimeout(node.timer);
    node.timer = setTimeout(
      () => {
        if (nodes.get(node.conversation) !== node) return;
        disconnect(node);
        if (!node.repeat) nodes.delete(node.conversation);
      },
      Math.max(idle, node.retry - Date.now()),
    );
    node.timer.unref?.();
  };

  const hold = (id, listener = () => {}) => {
    if (!route(id)) fail(UNAVAILABLE);
    const node = get(id);
    clearTimeout(node.timer);
    node.listeners.add(listener);
    return () => {
      if (node.listeners.delete(listener)) release(node);
    };
  };

  const room = (endpoint) => {
    const open = [...nodes.values()].filter((node) => node.client);
    const same = open.filter((node) => node.home.endpoint === endpoint);
    if (same.length < 4 && open.length < 16) return;
    const pool = same.length >= 4 ? same : open;
    const free = pool.find(
      (node) => !node.listeners.size && !node.pending.size,
    );
    if (!free) fail('guest/busy');
    disconnect(free);
    nodes.delete(free.conversation);
  };

  const lost = (node, code) => {
    node.code = code;
    node.retry = Date.now() + node.delay;
    node.delay = Math.min(60000, node.delay * 2);
    disconnect(node);
    release(node);
  };

  const refused = (node, client, error) => {
    const code = error.code ?? error.message;
    const ended = !client.active || code === UNAVAILABLE || code === MISMATCH;
    if (node.client === client && ended) lost(node, code);
    throw error;
  };

  const connected = (node, client) => {
    if (!client?.active || node.client !== client || !node.session) return null;
    if (identity.snapshot().state !== 'ready') return null;
    const current = route(node.conversation);
    if (!sameRoute(current, node.entry) || current.pending) return null;
    return client;
  };

  const open = async (node, home, check) => {
    const { endpoint } = home;
    room(endpoint);
    node.home = home;
    let matched = null;
    const verify = async (peer) => {
      matched = await matchesNodeKey(peer, home);
      return matched;
    };
    const client = connect(endpoint.replace(/^http/, 'ws'), {
      protection: { session: 'required', verify },
      callTimeout: 10000,
    });
    node.client = client;
    client.on('error', report);
    client.on('close', () => {
      if (node.client !== client) return;
      lost(node, matched === false ? MISMATCH : UNAVAILABLE);
    });
    try {
      await client.open();
    } catch (error) {
      if (matched === false) {
        fail(MISMATCH);
      }
      throw error;
    }
    if (!matched) fail(MISMATCH);
    await check(client);
    await client.load(
      'auth',
      'protected',
      'chats',
      'blob',
      'globalstorage',
      'call',
      'signal',
    );
    await check(client);
    node.challenge = await challengeOf(client, home);
    await check(client);
    options.onKey?.(node.conversation, true);
    node.until = Date.now() + node.challenge.challenge.ttl;
    for (const event of EVENTS) {
      const [unit, name] = event.split('/');
      client.api[unit]?.on(name, (data) => {
        if (!connected(node, client)) return;
        for (const listener of node.listeners) listener(event, data);
      });
    }
    return client;
  };

  const prepare = async (node, entry, method, args) => {
    const { userId, deviceId, conversation, request, home, peer } = entry;
    const { endpoint, replica } = home;
    if (!isReachable(endpoint, entry.here)) fail(UNAVAILABLE);
    const intro = method === 'protected/introduce';
    const login = !intro && method !== 'auth/evidence';
    const { state, texts } = await identity.useAccount((store) => ({
      state: store.state(),
      texts: store.texts(),
    }));
    if (state.userId !== userId || !isFullAt(state, deviceId, Infinity)) {
      fail(UNAVAILABLE);
    }
    const { seq, head } = state;
    const check = async (client) => {
      const latest = await identity.useAccount((store) => store.state());
      const owner = await identity.api.identity();
      const current = route(conversation, intro);
      if (
        latest.head !== head ||
        identity.snapshot().state !== 'ready' ||
        owner?.userId !== userId ||
        owner.deviceId !== deviceId ||
        !node.pending.has(entry) ||
        !sameRoute(current, entry) ||
        (login && current.pending) ||
        (client && (node.client !== client || !client.active))
      ) {
        fail(UNAVAILABLE);
      }
      return owner;
    };
    await check();
    const key = [userId, endpoint, home.fingerprint, replica].join(' ');
    let after = positions.get(key) ?? 0;
    if (intro && node.repeat) after = 0;
    if (!login && !intro && after === seq) return true;
    const session = login ? request + head : '';
    if (
      node.client &&
      (!sameHome(node.home, home) ||
        (node.session && node.session !== session) ||
        (!node.session && node.until <= Date.now()))
    ) {
      disconnect(node);
    }
    const client = node.client ? node.client : await open(node, home, check);
    const auth = client.api.auth;
    const address = { conversation, userId };
    while (after < seq) {
      const events = evidencePage(texts, after);
      if (!events.length) fail('account/missing');
      const proof = intro && args.token ? { token: args.token } : { request };
      await check(client);
      const page = { ...address, after, events };
      const done = await auth
        .evidence({ ...page, ...proof })
        .catch(async (error) => {
          if (!proof.token || error.code !== UNAVAILABLE) throw error;
          await check(client);
          return auth.evidence({ ...page, request });
        });
      await check(client);
      if (done !== true) fail(UNAVAILABLE);
      after += events.length;
      positions.set(key, after);
    }
    if (intro) return { client, check };
    if (!login) return true;
    if (!node.session) {
      const { challenge, challengeId } = node.challenge;
      const context = channelContext(challengeId);
      const channel = await client.exportBinding(AUTH_CHANNEL, context);
      const { descriptor } = await check(client);
      const guest = { conversation, peer, replica, seq, head };
      const given = await identity.use((keys) =>
        answerChallenge({
          challenge,
          keys,
          descriptor,
          userId,
          channel,
          guest,
        }),
      );
      await check(client);
      const result = await auth.authenticate({ response: given.text });
      if (
        !hasExactKeys(result, ['sessionId']) ||
        result.sessionId !== challenge.id
      ) {
        fail(UNAVAILABLE);
      }
      await check(client);
      node.entry = entry;
      node.session = session;
    }
    return { client, check };
  };

  const login = async (node, entry, method, args) => {
    if (!node.pending.has(entry)) fail(UNAVAILABLE);
    const fresh = args?.token && node.repeat && node.repeat !== entry.request;
    if (!fresh && node.retry > Date.now()) throw coded(node.code);
    node.retry = 0;
    try {
      const result = await prepare(node, entry, method, args);
      node.delay = backoff;
      node.code = '';
      return result;
    } catch (error) {
      const code = error.code ?? UNAVAILABLE;
      if (code === MISMATCH && node.pending.has(entry)) {
        options.onKey?.(node.conversation, false);
      }
      if (method === 'protected/introduce' && code === UNAVAILABLE) {
        node.repeat = entry.request;
      }
      if (!node.retry && node.pending.has(entry) && code !== 'guest/busy') {
        lost(node, code);
      }
      throw error;
    }
  };

  const invoke = async (node, entry, method, args) => {
    const ready = await node.login(() => login(node, entry, method, args));
    if (ready === true) return true;
    const { client, check } = ready;
    const [unit, name] = method.split('/');
    try {
      await check(client);
      const result = await client.api[unit][name](args);
      await check(client);
      if (method === 'protected/introduce') {
        if (result !== true) fail(UNAVAILABLE);
        node.repeat = '';
      }
      return result;
    } catch (error) {
      const code = error.code ?? error.message;
      if (method === 'protected/introduce' && code === UNAVAILABLE) {
        node.repeat = entry.request;
      }
      return refused(node, client, error);
    }
  };

  const schedule = async (conversation, method, args) => {
    const current = route(conversation, method === 'protected/introduce');
    if (!current) fail(UNAVAILABLE);
    const entry = { ...current };
    const node = get(conversation);
    node.pending.add(entry);
    clearTimeout(node.timer);
    const fast = method === 'signal/send' || method.startsWith('call/');
    const run = fast ? node.realtime : node.serial;
    try {
      return await run(() => invoke(node, entry, method, args));
    } finally {
      node.pending.delete(entry);
      release(node);
    }
  };

  const upload = async (id, task) => {
    const node = nodes.get(id);
    const client = node?.client;
    const connection = () => connected(node, client);
    if (!connection()) fail(UNAVAILABLE);
    const done = hold(id);
    try {
      return await task(connection);
    } catch (error) {
      return refused(node, client, error);
    } finally {
      done();
    }
  };

  const state = (conversation) => {
    const node = nodes.get(conversation);
    return {
      connected: Boolean(node?.client?.active),
      code: node?.code ?? '',
      retry: node?.retry ?? 0,
    };
  };

  const close = (conversation) => {
    for (const [id, node] of nodes) {
      if (conversation && id !== conversation) continue;
      nodes.delete(id);
      node.pending.clear();
      disconnect(node);
      node.listeners.clear();
    }
  };

  return {
    call: schedule,
    upload,
    hold,
    evidence: (id) => schedule(id, 'auth/evidence'),
    introduce: (id, args) => schedule(id, 'protected/introduce', args),
    state,
    close,
  };
};

export { createContactNodes, evidencePage };
