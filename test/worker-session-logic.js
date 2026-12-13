'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openFiles } = require('globalstorage');

const STATIC = '../application/static/';
const PASSWORD = 'correct horse battery';
const MINUTE = 60 * 1000;

const load = async () => {
  const rules = await import(`${STATIC}session-rules.js`);
  const { createWorkerSession } = await import(`${STATIC}worker-session.js`);
  const { open } = await import(`${STATIC}globalstorage.js`);
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  return { rules, createWorkerSession, open, productSchema };
};

const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];

const fakeChannel = () => {
  const posted = [];
  let listener = null;
  return {
    posted,
    postMessage: (message) => posted.push(message),
    addEventListener: (name, fn) => (listener = fn),
    deliver: (data) => listener?.({ data }),
    ops: () => posted.map(({ op }) => op),
  };
};

const fakeScope = () => {
  const alive = new Set();
  const notices = [];
  const closed = [];
  return {
    alive,
    notices,
    closed,
    clients: {
      get: async (id) => (alive.has(id) ? { id, type: 'window' } : undefined),
      matchAll: async () =>
        [...alive].map((id) => ({
          id,
          type: 'window',
          postMessage: (message) => notices.push({ id, message }),
        })),
    },
    registration: {
      getNotifications: async () => [{ close: () => closed.push(1) }],
    },
  };
};

const folder = async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-lock-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  return directory;
};

const worker = async (t, options = {}) => {
  if (!options.path) t.mock.timers.enable({ apis: ['setInterval'] });
  const { rules, createWorkerSession, open, productSchema } = await load();
  const directory = options.path ? options.path : await folder(t);
  const scope = options.scope ?? fakeScope();
  const channel = fakeChannel();
  const clock = options.clock ?? { now: 1_000_000, skew: 0 };
  const reports = [];
  let holder = null;
  let activated = 0;
  let policy = options.policy ?? null;
  const hooks = {};
  let active = null;
  let ready = null;
  const opening = new Promise((resolve) => {
    ready = resolve;
  });
  const session = createWorkerSession({
    scope,
    channel,
    current: async () => {
      await opening;
      return holder;
    },
    readPolicy: async () => policy,
    report: (error) => reports.push(error),
    now: () => clock.now,
    skew: () => clock.skew,
  });
  const files = await openFiles(directory);
  const storage = await open({
    files,
    schema: productSchema,
    validateUnlock: () => session.validate(),
  });
  if (storage.keys.state === 'unprotected') {
    await Promise.all(
      DATA_KEYS.map((id) => storage.keys.loadOrCreate(id, 'data')),
    );
  }
  let closing = null;
  const close = () => {
    closing ??= storage.close().finally(() => files.close());
    return closing;
  };
  t.after(close);
  holder = {
    storage,
    keys: storage.keys,
    activate: async () => {
      const { signal } = storage.keys.session;
      if (active === signal) return;
      await hooks.compose?.(storage);
      if (signal.aborted) throw rules.sessionError('ELOCKED', 'Locked');
      const ended = () => {
        if (!closing) session.locked();
      };
      signal.addEventListener('abort', ended, { once: true });
      active = signal;
      activated++;
    },
  };
  const accepted = [];
  const call = (op, fields = {}, client = 'tab-1') =>
    new Promise((resolve) => {
      scope.alive.add(client);
      const port = {
        postMessage: (message) => {
          if (Object.hasOwn(message, 'contract')) {
            accepted.push(message.contract);
          } else {
            resolve(message);
          }
        },
      };
      const data = { type: rules.SESSION_TYPE, op, ...fields };
      const source = { id: client, type: 'window' };
      session.handle({ data, ports: [port], source });
    });
  const ok = async (...args) => {
    const reply = await call(...args);
    assert.equal(reply.error, undefined, reply.error?.message);
    return reply.result;
  };
  const derive = async (password = PASSWORD, derivation = null) => {
    const params = derivation ?? rules.newDerivation();
    const key = await rules.deriveUnlockKey(password, params);
    return { key, derivation: params };
  };
  const early = (options.early ?? []).map(([op, fields]) => call(op, fields));
  await session.opened(holder);
  ready();
  return {
    early,
    rules,
    session,
    storage,
    close,
    path: directory,
    scope,
    channel,
    clock,
    reports,
    call,
    ok,
    derive,
    activated: () => activated,
    accepted,
    hooks,
    setPolicy: (value) => (policy = value),
  };
};

const enable = async (w, client = 'tab-1') => {
  const { key, derivation } = await w.derive();
  const result = await w.ok('protect', { key, derivation }, client);
  return { key, derivation, result };
};

const roundTrip = async (storage) => {
  const named = await storage.keys.load('xxii-protected-state', {
    signal: AbortSignal.timeout(2000),
  });
  const iv = new Uint8Array(12);
  const algorithm = { name: 'AES-GCM', iv };
  const bytes = new TextEncoder().encode('kept');
  const { subtle } = crypto;
  const sealed = await subtle.encrypt(algorithm, named.secretKey, bytes);
  return { named, sealed, algorithm };
};

test('enable, change and disable keep the data keys', async (t) => {
  const w = await worker(t);
  assert.equal((await w.ok('status')).state, 'unprotected');
  const before = await roundTrip(w.storage);
  const { key, derivation, result } = await enable(w);
  assert.equal(result.state, 'unlocked');
  assert.equal(typeof result.session.id, 'string');
  assert.deepEqual(w.channel.ops(), ['unlocked']);
  const status = await w.ok('status');
  assert.equal(status.state, 'unlocked');
  assert.deepEqual(status.derivation, derivation);
  assert.equal(status.session.key, undefined);
  const next = await w.derive('another long password');
  const wrong = await w.call('protect', { ...next, current: next.key });
  assert.equal(wrong.error.code, 'session/wrong');
  const changed = await w.ok('protect', { ...next, current: key });
  assert.equal(changed.session.id, result.session.id);
  assert.deepEqual(w.channel.ops(), ['unlocked', 'rekeyed']);
  assert.equal((await w.ok('verify', { key })).valid, false);
  assert.equal((await w.ok('verify', { key: next.key })).valid, true);
  const off = await w.ok('protect', { key: null, current: next.key });
  assert.equal(off.state, 'unprotected');
  assert.equal(w.storage.keys.state, 'unprotected');
  const after = await roundTrip(w.storage);
  assert.equal(after.named.version, before.named.version);
  const { subtle } = crypto;
  const opened = await subtle.decrypt(
    before.algorithm,
    after.named.secretKey,
    before.sealed,
  );
  assert.equal(new TextDecoder().decode(opened), 'kept');
});

test('lock and unlock with the password', async (t) => {
  const w = await worker(t);
  const { key, derivation } = await enable(w);
  await w.ok('lock', { reason: 'request' });
  assert.equal(w.storage.keys.state, 'locked');
  assert.deepEqual(w.channel.posted.at(-1), {
    op: 'lock',
    id: w.channel.posted[0].id,
    reason: 'request',
  });
  assert.equal(w.scope.closed.length, 1);
  const status = await w.ok('status');
  assert.equal(status.state, 'locked');
  assert.equal(status.session, null);
  const other = await w.derive('not the password', derivation);
  const refused = await w.call('unlock', { key: other.key });
  assert.equal(refused.error.code, 'session/wrong');
  assert.equal(w.storage.keys.state, 'locked');
  const unlocked = await w.ok('unlock', { key });
  assert.equal(w.storage.keys.state, 'unlocked');
  assert.equal(w.activated(), 2);
  assert.equal(w.channel.posted.at(-1).op, 'unlocked');
  assert.equal(w.channel.posted.at(-1).id, unlocked.id);
  const joined = await w.ok('join', {}, 'tab-2');
  assert.equal(joined.session.id, unlocked.id);
  assert.equal(joined.session.key, key);
});

test('inactivity past the deadline locks at the next key use', async (t) => {
  const w = await worker(t);
  w.setPolicy(JSON.stringify({ idle: MINUTE, sleep: true }));
  await enable(w);
  w.clock.now += MINUTE / 2;
  w.channel.deliver({
    op: 'activity',
    id: w.channel.posted[0].id,
    at: w.clock.now,
  });
  w.clock.now += MINUTE / 2;
  assert.equal(w.session.validate(), true);
  w.clock.now += MINUTE / 2;
  const { signal } = w.storage.keys.session;
  await assert.rejects(
    w.storage.keys.load('xxii-protected-state', { signal }),
    (error) => error.code === 'ELOCKED',
  );
  assert.equal(w.storage.keys.state, 'locked');
  const lock = w.channel.posted.find(({ op }) => op === 'lock');
  assert.equal(lock?.reason, 'idle');
});

test('a clock jump past the sleep limit locks', async (t) => {
  const w = await worker(t);
  await enable(w);
  w.clock.skew += w.rules.SKEW_MS + 1;
  const reply = await w.call('join', {}, 'tab-2');
  assert.equal(reply.error.code, 'ELOCKED');
  assert.equal(w.channel.posted.at(-1).reason, 'sleep');
});

test('a restarted worker resumes an open tab without a password', async (t) => {
  const first = await worker(t);
  const { key } = await enable(first);
  const { id } = first.channel.posted[0];
  await first.close();
  const clock = { now: first.clock.now + 1000, skew: 0 };
  const scope = fakeScope();
  scope.alive.add('tab-1');
  const w = await worker(t, { path: first.path, clock, scope });
  assert.equal(w.storage.keys.state, 'locked');
  const session = {
    key,
    id,
    unlockedAt: first.clock.now,
    lastActivity: first.clock.now,
  };
  const resumed = await w.ok('resume', session);
  assert.equal(resumed.id, id);
  assert.equal(w.storage.keys.state, 'unlocked');
  assert.equal(w.activated(), 1);
  const foreign = await w.call('resume', { ...session, id: 'other' }, 'tab-2');
  assert.equal(foreign.error.code, 'session/other');
  const same = await w.ok('resume', session, 'tab-2');
  assert.equal(same.id, id);
});

test('resume into a live session needs its key', async (t) => {
  const w = await worker(t);
  const { key } = await enable(w);
  const { id } = w.channel.posted[0];
  const at = w.clock.now;
  const fields = { id, unlockedAt: at, lastActivity: at };
  const bare = await w.call('resume', fields, 'tab-2');
  assert.notEqual(bare.error, undefined);
  assert.equal(bare.result, undefined);
  const other = await w.derive('not the password');
  const wrong = await w.call('resume', { ...fields, key: other.key }, 'tab-2');
  assert.equal(wrong.error.code, 'session/wrong');
  assert.equal(wrong.result, undefined);
  const right = await w.ok('resume', { ...fields, key }, 'tab-2');
  assert.equal(right.id, id);
});

test('an expired session refuses resume and locks', async (t) => {
  const w = await worker(t);
  w.setPolicy(JSON.stringify({ idle: MINUTE, sleep: true }));
  const { key } = await enable(w);
  const { id } = w.channel.posted[0];
  const at = w.clock.now;
  w.clock.now += 2 * MINUTE;
  const fields = { key, id, unlockedAt: at, lastActivity: at };
  const reply = await w.call('resume', fields, 'tab-2');
  assert.equal(reply.error.code, 'session/expired');
  assert.equal(reply.result, undefined);
  assert.equal(w.storage.keys.state, 'locked');
  assert.equal(w.channel.posted.at(-1).op, 'lock');
});

test('a failed activation locks and a later unlock activates', async (t) => {
  const w = await worker(t);
  const { key } = await enable(w);
  await w.ok('lock');
  const before = w.activated();
  w.hooks.compose = () => {
    w.hooks.compose = null;
    throw new Error('compose failed');
  };
  const failed = await w.call('unlock', { key });
  assert.equal(failed.error.message, 'compose failed');
  assert.equal(w.storage.keys.state, 'locked');
  assert.equal((await w.ok('status')).session, null);
  await w.ok('unlock', { key });
  const joined = await w.ok('join', {}, 'tab-2');
  assert.equal(joined.state, 'unlocked');
  assert.equal(w.activated(), before + 1);
});

test('a lock during activation leaves no session behind', async (t) => {
  const w = await worker(t);
  const { key } = await enable(w);
  await w.ok('lock');
  w.hooks.compose = async (storage) => {
    w.hooks.compose = null;
    await storage.keys.lock();
  };
  const failed = await w.call('unlock', { key });
  assert.equal(failed.error.code, 'ELOCKED');
  assert.equal(w.storage.keys.state, 'locked');
  assert.equal((await w.ok('status')).session, null);
  const again = await w.ok('unlock', { key });
  assert.equal(typeof again.id, 'string');
  assert.equal(w.storage.keys.state, 'unlocked');
});

test('a locked session cannot be resumed', async (t) => {
  const w = await worker(t);
  const { key } = await enable(w);
  const { id } = w.channel.posted[0];
  const at = w.clock.now;
  await w.ok('lock');
  const fields = { key, id, unlockedAt: at, lastActivity: at };
  const reply = await w.call('resume', fields, 'tab-2');
  assert.equal(reply.error.code, 'session/expired');
  assert.equal(reply.result, undefined);
  assert.equal(w.storage.keys.state, 'locked');
});

test('protected responses check the participants first', async (t) => {
  const w = await worker(t);
  await enable(w);
  let running = {
    serve: async () => new Response('page'),
    serveVideo: async () => new Response('video'),
  };
  w.storage.keys.session.signal.addEventListener('abort', () => {
    running = null;
  });
  const guard = (name) => w.session.guard(() => running, name);
  assert.equal(await (await guard('serveVideo')()).text(), 'video');
  assert.equal(await (await guard('serve')()).text(), 'page');
  w.scope.alive.delete('tab-1');
  const response = await guard('serveVideo')();
  assert.equal(response.status, 423);
  assert.equal(w.storage.keys.state, 'locked');
  assert.equal((await guard('serve')()).status, 423);
});

test('a restarted worker asks open tabs to resume', async (t) => {
  const first = await worker(t);
  await enable(first);
  await first.close();
  const scope = fakeScope();
  scope.alive.add('tab-1');
  const w = await worker(t, { path: first.path, scope });
  assert.equal(w.storage.keys.state, 'locked');
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.deepEqual(scope.notices, [
    { id: 'tab-1', message: { type: 'xxii:session', op: 'need-resume' } },
  ]);
});

test('a resume past its deadline is refused', async (t) => {
  const first = await worker(t);
  first.setPolicy(JSON.stringify({ idle: MINUTE, sleep: true }));
  const { key } = await enable(first);
  const { id } = first.channel.posted[0];
  await first.close();
  const clock = { now: first.clock.now + 2 * MINUTE, skew: 0 };
  const w = await worker(t, {
    path: first.path,
    clock,
    policy: JSON.stringify({ idle: MINUTE, sleep: true }),
  });
  const at = first.clock.now;
  const session = { key, id, unlockedAt: at, lastActivity: at };
  const reply = await w.call('resume', session);
  assert.equal(reply.error.code, 'session/expired');
  assert.equal(w.storage.keys.state, 'locked');
});

test('closing every tab ends the session; reopening asks again', async (t) => {
  const w = await worker(t);
  const { key } = await enable(w);
  await w.ok('join', {}, 'tab-2');
  w.scope.alive.delete('tab-1');
  await w.session.touch();
  assert.equal(w.storage.keys.state, 'unlocked');
  w.scope.alive.delete('tab-2');
  await w.session.touch();
  assert.equal(w.storage.keys.state, 'locked');
  assert.equal(w.channel.posted.at(-1).reason, 'ended');
  const reopened = await w.call('join', {}, 'tab-3');
  assert.equal(reopened.error.code, 'ELOCKED');
  assert.equal((await w.ok('status', {}, 'tab-3')).state, 'locked');
  await w.ok('unlock', { key }, 'tab-3');
  assert.equal(w.storage.keys.state, 'unlocked');
});

test('a worker restarted while locked asks for the password', async (t) => {
  const first = await worker(t);
  const { key } = await enable(first);
  await first.ok('lock');
  await first.close();
  const w = await worker(t, { path: first.path });
  const status = await w.ok('status');
  assert.equal(status.state, 'locked');
  assert.equal(status.session, null);
  assert.equal(status.derivation.name, 'PBKDF2');
  assert.equal((await w.call('join')).error.code, 'ELOCKED');
  await w.ok('unlock', { key });
  assert.equal(w.storage.keys.state, 'unlocked');
});

test('a write of an encrypted record waits while locked', async (t) => {
  const w = await worker(t);
  const { key } = await enable(w);
  await w.storage.keys.loadOrCreate('xxii-preferences', 'data');
  const { productId, productData } = await import(`${STATIC}storage-schema.js`);
  const entity = 'local-private-preference';
  const scope = `local:preferences:${'a'.repeat(64)}`;
  const name = 'xxii:ice';
  const id = productId(entity, scope, name);
  await w.ok('lock');
  const options = { entity, scope, sync: 'local' };
  const data = productData(entity, name, { key: name, value: 'held' });
  const signal = AbortSignal.timeout(100);
  await assert.rejects(
    w.storage.set(id, data, { ...options, signal }),
    (error) => error.name === 'TimeoutError' || error.code === 'ELOCKED',
  );
  assert.equal(await w.storage.has(id), false);
  const held = w.storage.set(id, data, options);
  await w.ok('unlock', { key });
  assert.notEqual(await held, false);
  assert.equal((await w.storage.get(id)).value, 'held');
});

test('repeated wrong passwords wait before the next attempt', async (t) => {
  const w = await worker(t);
  const { derivation } = await enable(w);
  await w.ok('lock');
  const other = await w.derive('not the password', derivation);
  for (let i = 0; i < 5; i++) {
    const reply = await w.call('unlock', { key: other.key });
    assert.equal(reply.error.code, 'session/wrong');
  }
  const waiting = await w.call('unlock', { key: other.key });
  assert.equal(waiting.error.code, 'session/wait');
  assert.equal(waiting.error.retryAt > w.clock.now, true);
});

test('resume waits out the wrong-password delay', async (t) => {
  const first = await worker(t);
  const { key, derivation } = await enable(first);
  const { id } = first.channel.posted[0];
  await first.close();
  const clock = { now: first.clock.now + 1000, skew: 0 };
  const scope = fakeScope();
  scope.alive.add('tab-1');
  const w = await worker(t, { path: first.path, clock, scope });
  const other = await w.derive('not the password', derivation);
  for (let i = 0; i < 8; i++) {
    const { retryAt } = await w.ok('status');
    clock.now = Math.max(clock.now, retryAt);
    const reply = await w.call('unlock', { key: other.key });
    assert.equal(reply.error.code, 'session/wrong');
  }
  const at = first.clock.now;
  const fields = { key, id, unlockedAt: at, lastActivity: at };
  const reply = await w.call('resume', fields);
  assert.equal(reply.error.code, 'session/wait');
  assert.equal(w.storage.keys.state, 'locked');
});

test('the wrong-password delay survives a worker restart', async (t) => {
  const first = await worker(t);
  const { derivation } = await enable(first);
  await first.ok('lock');
  const other = await first.derive('not the password', derivation);
  for (let i = 0; i < 6; i++) {
    const { retryAt } = await first.ok('status');
    first.clock.now = Math.max(first.clock.now, retryAt);
    await first.call('unlock', { key: other.key });
  }
  const { retryAt } = await first.ok('status');
  assert.equal(retryAt > first.clock.now, true);
  await first.close();
  const clock = { now: first.clock.now, skew: 0 };
  const w = await worker(t, { path: first.path, clock });
  assert.equal((await w.ok('status')).retryAt, retryAt);
  const { key } = await w.derive(PASSWORD, derivation);
  const waiting = await w.call('unlock', { key });
  assert.equal(waiting.error.code, 'session/wait');
  clock.now = retryAt;
  await w.ok('unlock', { key });
  assert.equal((await w.ok('status')).retryAt, 0);
});

test('the first attempt after a restart waits out the delay', async (t) => {
  const first = await worker(t);
  const { derivation } = await enable(first);
  await first.ok('lock');
  const other = await first.derive('not the password', derivation);
  for (let i = 0; i < 6; i++) {
    const { retryAt } = await first.ok('status');
    first.clock.now = Math.max(first.clock.now, retryAt);
    await first.call('unlock', { key: other.key });
  }
  await first.close();
  const { key } = await first.derive(PASSWORD, derivation);
  const clock = { now: first.clock.now, skew: 0 };
  const early = [['unlock', { key }]];
  const w = await worker(t, { path: first.path, clock, early });
  const [reply] = await Promise.all(w.early);
  assert.equal(reply.error?.code, 'session/wait');
  assert.equal(w.storage.keys.state, 'locked');
});

test('a restored delay is capped and the password then works', async (t) => {
  const first = await worker(t);
  const { key } = await enable(first);
  await first.ok('lock');
  const { productId } = await import(`${STATIC}storage-schema.js`);
  const target = { entity: 'installation', scope: 'local:installation' };
  const id = productId(target.entity, target.scope, 'unlock');
  const data = { failures: 6, retryAt: Number.MAX_SAFE_INTEGER };
  await first.storage.set(id, data, target);
  await first.close();
  const clock = { now: first.clock.now, skew: 0 };
  const w = await worker(t, { path: first.path, clock });
  const { MAX_DELAY_MS } = w.rules;
  assert.equal((await w.ok('status')).retryAt, clock.now + MAX_DELAY_MS);
  assert.equal((await w.call('unlock', { key })).error.code, 'session/wait');
  clock.now += MAX_DELAY_MS;
  const unlocked = await w.ok('unlock', { key });
  assert.equal(typeof unlocked.id, 'string');
  assert.equal(w.storage.keys.state, 'unlocked');
});

test('a malformed delay record counts as no failures', async (t) => {
  const first = await worker(t);
  const { key } = await enable(first);
  await first.ok('lock');
  const { productId } = await import(`${STATIC}storage-schema.js`);
  const target = { entity: 'installation', scope: 'local:installation' };
  const id = productId(target.entity, target.scope, 'unlock');
  await first.storage.set(id, { failures: -1, retryAt: 'later' }, target);
  await first.close();
  const clock = { now: first.clock.now, skew: 0 };
  const w = await worker(t, { path: first.path, clock });
  assert.equal((await w.ok('status')).retryAt, 0);
  await w.ok('unlock', { key });
});

test('only window clients and known operations are served', async (t) => {
  const w = await worker(t);
  const messages = [];
  await w.session.handle({
    data: { type: 'xxii:session', op: 'status' },
    ports: [{ postMessage: (message) => messages.push(message) }],
    source: { id: 'worker', type: 'worker' },
  });
  const { WORKER_CONTRACT } = await import(`${STATIC}release-contract.js`);
  assert.deepEqual(messages[0], { contract: WORKER_CONTRACT });
  assert.equal(messages[1].error.code, 'session/client');
  w.accepted.length = 0;
  const unknown = await w.call('drop');
  assert.equal(unknown.error.code, 'session/error');
  assert.deepEqual(w.accepted, [WORKER_CONTRACT]);
});
