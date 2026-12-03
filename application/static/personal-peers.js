const PREFIX = 'peer:';
const BROWSER_TIMERS = {
  set: (task, delay) => setTimeout(task, delay),
  clear: (id) => clearTimeout(id),
};
import { SYNC_TEXT_MAX as MAX_FRAME } from './mesh-rules.js';

const TIMEOUT = 15000;
const PAGES = 16;
const LIMIT = 32;
const ENVELOPES = 16;
const MAX_PEERS = 32;
const MAX_RECORD = 70000;
const MAX_SNAPSHOT = 129;
const MAX_CALLS = 8;
const RATE = 600;
const WINDOW = 60000;
const NAMES = ['read-personal', 'store-ciphertext', 'write-personal'];
const SERVING = ['read-personal', 'store-ciphertext'];
const ANSWERS = [
  'batch',
  'behind',
  'events',
  'announced',
  'envres',
  'error',
  'snapshot',
];

const coded = (code) => {
  const error = new Error(code);
  error.code = code;
  return error;
};

const isPosition = (value) => Number.isSafeInteger(value) && value >= 0;

const isTexts = (items, max) =>
  Array.isArray(items) &&
  items.length <= max &&
  items.every((item) => typeof item === 'string' && item.length <= MAX_RECORD);

const sourceOf = (deviceId) => PREFIX + deviceId;

const createPersonalPeers = (options) => {
  const { store, keys, queue, membership, members, send } = options;
  const {
    onData = () => {},
    onDenied = () => {},
    onBehind = () => {},
  } = options;
  const { report = () => {}, now = Date.now, initial = 'replay' } = options;
  const { tag = null, names = NAMES, serving = SERVING } = options;
  const { timers = BROWSER_TIMERS } = options;
  const sessions = new Map();
  let counter = 0;
  let isClosed = false;

  const own = { members, membership, push: true };

  const lookup =
    options.lookup ??
    (async (deviceId) => {
      const { state } = await (await members()).status();
      const entry = state.devices.get(deviceId);
      return entry === undefined ? null : { perms: entry.perms, side: own };
    });

  const check = async (deviceId, isServing) => {
    const found = await lookup(deviceId);
    if (found === null) throw coded('peer/denied');
    const wanted = isServing ? serving : names;
    if (!wanted.some((name) => found.perms.includes(name))) {
      throw coded('peer/denied');
    }
    return found.side;
  };

  const transmit = (session, frame) => {
    if (isClosed || sessions.get(session.id) !== session) return false;
    const text = JSON.stringify(tag === null ? frame : { s: tag, ...frame });
    return send(session.id, text);
  };

  const request = (session, frame) =>
    new Promise((resolve, reject) => {
      if (session.calls.size >= MAX_CALLS) {
        reject(coded('peer/busy'));
        return;
      }
      const n = ++counter;
      const timer = timers.set(() => {
        session.calls.delete(n);
        reject(coded('peer/timeout'));
      }, TIMEOUT);
      session.calls.set(n, { resolve, reject, timer });
      const refused = (error) => {
        if (!session.calls.delete(n)) return;
        timers.clear(timer);
        reject(error);
      };
      Promise.resolve()
        .then(() => transmit(session, { ...frame, n }))
        .then((sent) => {
          if (sent === false) refused(coded('peer/closed'));
        }, refused);
    });

  const reply = (session, n, frame) => transmit(session, { ...frame, n });

  const fail = (session, n, error) => {
    const code = error?.code ?? 'peer/error';
    if (typeof error?.code !== 'string') report(error);
    return reply(session, n, { t: 'error', code });
  };

  const rated = (session) => {
    const time = now();
    if (time - session.start >= WINDOW) {
      session.start = time;
      session.served = 0;
    }
    session.served++;
    if (session.served > RATE) throw coded('peer/rate');
  };

  const serve = {
    pull: async (session, frame) => {
      await check(session.id, true);
      const { after, limit = LIMIT } = frame;
      if (!isPosition(after) || !isPosition(limit)) throw coded('peer/shape');
      const page = await store.serve(after, Math.min(limit, LIMIT));
      if (after < page.horizon) {
        return reply(session, frame.n, { t: 'behind', horizon: page.horizon });
      }
      const { from, items, count, horizon } = page;
      return reply(session, frame.n, {
        t: 'batch',
        from,
        items,
        count,
        horizon,
      });
    },
    history: async (session, frame) => {
      await check(session.id, true);
      const page = await membership.serve({
        after: frame.after,
        limit: frame.limit,
      });
      return reply(session, frame.n, { t: 'events', ...page });
    },
    announce: async (session, frame) => {
      const side = await check(session.id, false);
      if (!isTexts(frame.events, 64)) throw coded('peer/shape');
      const done = await side.membership.learn(frame.events);
      return reply(session, frame.n, { t: 'announced', learned: done.learned });
    },
    snap: async (session, frame) => {
      await check(session.id, true);
      const found = store.snapshotText(frame.i);
      if (found === null) throw coded('peer/none');
      return reply(session, frame.n, { t: 'snapshot', ...found });
    },
    env: async (session, frame) => {
      await check(session.id, false);
      if (!isTexts(frame.items, ENVELOPES)) throw coded('peer/shape');
      const items = frame.items.map((text, seq) => ({ seq, text }));
      const results = await keys.accept(items);
      const statuses = results.map((item) => item.status);
      if (statuses.includes('accepted')) {
        await store.retry('key');
        onData({ keys: true });
        void session.kick();
      }
      return reply(session, frame.n, { t: 'envres', results: statuses });
    },
  };

  const settle = (session, frame) => {
    const call = session.calls.get(frame.n);
    if (call === undefined) return;
    session.calls.delete(frame.n);
    timers.clear(call.timer);
    if (frame.t === 'error') call.reject(coded(`${frame.code}`));
    else call.resolve(frame);
  };

  const remoteOf = (session) => ({
    history: async (args) => {
      const { after = 0, limit } = args ?? {};
      const found = await request(session, { t: 'history', after, limit });
      return found;
    },
    announce: (args) =>
      request(session, { t: 'announce', events: args.events }),
  });

  const syncMembership = async (session, side) => {
    const { hello } = session;
    const mine = await (await side.members()).status();
    if (hello.head === mine.head) return;
    await side.membership.exchange(remoteOf(session), side.push);
  };

  const sendEnvelopes = async (session) => {
    const mine = queue
      .list(1024)
      .filter((item) => item.recipient === session.id);
    for (let at = 0; at < mine.length; at += ENVELOPES) {
      const batch = mine.slice(at, at + ENVELOPES);
      const texts = batch.map((item) => item.text);
      const found = await request(session, { t: 'env', items: texts });
      if (!Array.isArray(found.results)) throw coded('peer/shape');
      const done = [];
      batch.forEach((item, index) => {
        const status = found.results[index];
        if (status === 'accepted' || status === 'duplicate') done.push(item.id);
      });
      await queue.done(done);
    }
  };

  const fetchSnapshot = async (session) => {
    session.tried = true;
    const texts = [];
    let total = 1;
    for (let i = 0; i < total; i++) {
      const found = await request(session, { t: 'snap', i });
      const isShape =
        typeof found.text === 'string' &&
        found.text.length <= MAX_RECORD &&
        isPosition(found.total) &&
        found.total >= 1 &&
        found.total <= MAX_SNAPSHOT;
      if (!isShape) throw coded('peer/shape');
      total = found.total;
      texts.push(found.text);
    }
    const source = sourceOf(session.id);
    const done = await store.importSnapshot(texts, source);
    session.behind = 0;
    onData({ keys: false });
    return done;
  };

  const wantsSnapshot = (session) => {
    const hasSnap = session.hello.snap > 0;
    const isFresh = store.cursor(sourceOf(session.id)) === 0;
    const isEmpty = store.journal().count === 0;
    return initial === 'snapshot' && hasSnap && isFresh && isEmpty;
  };

  const pullRecords = async (session) => {
    if (!session.tried && keys.state().keys > 0 && wantsSnapshot(session)) {
      await fetchSnapshot(session);
    }
    const source = sourceOf(session.id);
    for (let page = 0; page < PAGES; page++) {
      if (keys.state().keys === 0) return;
      const after = store.cursor(source);
      const found = await request(session, { t: 'pull', after, limit: LIMIT });
      if (found.t === 'behind') {
        session.behind = found.horizon;
        if (!session.tried && session.hello.snap > 0) {
          await fetchSnapshot(session);
          continue;
        }
        onBehind({ deviceId: session.id, horizon: found.horizon });
        return;
      }
      const isShape = isTexts(found.items, LIMIT) && isPosition(found.from);
      if (!isShape || found.from > after) throw coded('peer/shape');
      session.behind = 0;
      if (found.items.length === 0) return;
      const skip = after - found.from;
      const items = found.items.slice(skip).map((text, index) => ({
        text,
        position: after + index,
      }));
      if (items.length === 0) return;
      const before = store.stats().applied;
      await store.receive(items, source);
      if (store.stats().applied > before) onData({ keys: false });
      if (store.cursor(source) >= found.count) return;
    }
    session.again = true;
  };

  const cycle = async (session) => {
    if (session.hello === null) return;
    const side = await check(session.id, false);
    await syncMembership(session, side);
    await sendEnvelopes(session);
    await pullRecords(session);
  };

  const detach = (deviceId, denied = false) => {
    const session = sessions.get(deviceId);
    if (session === undefined) return;
    sessions.delete(deviceId);
    for (const call of session.calls.values()) {
      timers.clear(call.timer);
      call.reject(coded('peer/closed'));
    }
    session.calls.clear();
    if (denied) onDenied(deviceId);
  };

  const run = (session) => {
    if (session.running !== null) {
      session.again = true;
      return session.running;
    }
    session.running = (async () => {
      for (;;) {
        session.again = false;
        try {
          await cycle(session);
        } catch (error) {
          if (sessions.get(session.id) !== session) return;
          if (error?.code === 'peer/denied') detach(session.id, true);
          else if (typeof error?.code !== 'string') report(error);
          session.last = error?.code ?? 'peer/error';
          return;
        }
        const isLive = !isClosed && sessions.get(session.id) === session;
        if (!session.again || !isLive) return;
      }
    })().finally(() => {
      session.running = null;
    });
    return session.running;
  };

  const hello = async (session, force = false) => {
    const { head } = await (await members()).status();
    if (sessions.get(session.id) !== session) return false;
    const { count, horizon } = store.journal();
    const snap = store.snapshotInfo()?.count ?? 0;
    const text = `${head}:${count}:${horizon}:${snap}`;
    if (!force && session.sent === text) return true;
    session.sent = text;
    const frame = { t: 'hello', head, count, horizon, snap };
    const isSent = await transmit(session, frame);
    if (isSent === false) session.sent = '';
    return isSent;
  };

  const attach = async (deviceId) => {
    if (isClosed) return false;
    const previous = sessions.get(deviceId);
    if (previous) {
      if (previous.hello === null) await hello(previous, true);
      return false;
    }
    if (sessions.size >= MAX_PEERS) return false;
    try {
      await check(deviceId, false);
    } catch {
      onDenied(deviceId);
      return false;
    }
    if (isClosed || sessions.has(deviceId) || sessions.size >= MAX_PEERS) {
      return false;
    }
    const session = {
      id: deviceId,
      calls: new Map(),
      hello: null,
      running: null,
      again: false,
      behind: 0,
      tried: false,
      sent: '',
      last: '',
      start: now(),
      served: 0,
      kick: () => run(session),
    };
    sessions.set(deviceId, session);
    await hello(session);
    return true;
  };

  const parse = (text) => {
    if (typeof text !== 'string' || text.length > MAX_FRAME) return null;
    try {
      const frame = JSON.parse(text);
      const isFrame = typeof frame === 'object' && frame !== null;
      if (!isFrame || typeof frame.t !== 'string') return null;
      if ((frame.s ?? null) !== tag) return null;
      delete frame.s;
      return frame;
    } catch {
      return null;
    }
  };

  const receive = async (deviceId, text) => {
    const session = sessions.get(deviceId);
    const frame = parse(text);
    if (session === undefined || frame === null) return false;
    if (frame.t === 'hello') {
      const { head, count, horizon, snap = 0 } = frame;
      const isShape =
        typeof head === 'string' &&
        isPosition(count) &&
        isPosition(horizon) &&
        isPosition(snap);
      if (!isShape) return false;
      const first = session.hello === null;
      session.hello = { head, count, horizon, snap };
      session.tried = false;
      if (first) await hello(session, true);
      await run(session);
      return true;
    }
    if (ANSWERS.includes(frame.t)) {
      settle(session, frame);
      return true;
    }
    const handler = serve[frame.t];
    if (handler === undefined || !isPosition(frame.n)) return false;
    try {
      rated(session);
      await handler(session, frame);
    } catch (error) {
      if (sessions.get(deviceId) !== session) return false;
      await fail(session, frame.n, error);
      if (error?.code === 'peer/denied' && sessions.get(deviceId) === session) {
        detach(deviceId, true);
      }
    }
    return true;
  };

  const announceAll = async () => {
    for (const session of [...sessions.values()]) {
      await hello(session).catch(report);
    }
  };

  const recheck = async () => {
    for (const session of [...sessions.values()]) {
      const { id } = session;
      try {
        await check(id, false);
      } catch {
        if (sessions.get(id) === session) detach(id, true);
      }
    }
  };

  const close = () => {
    isClosed = true;
    for (const id of [...sessions.keys()]) detach(id);
  };

  return {
    attach,
    detach: (deviceId) => detach(deviceId),
    receive,
    announce: announceAll,
    recheck,
    close,
    state: () =>
      [...sessions.values()].map((session) => ({
        deviceId: session.id,
        cursor: store.cursor(sourceOf(session.id)),
        behind: session.behind,
        last: session.last,
      })),
  };
};

export { PREFIX, sourceOf, createPersonalPeers };
