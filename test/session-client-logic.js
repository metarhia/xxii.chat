'use strict';

const { once } = require('node:events');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const PASSWORD = 'correct horse battery';
const MINUTE = 60 * 1000;

const load = async () => {
  const rules = await import(`${STATIC}session-rules.js`);
  const { createSessionClient } = await import(`${STATIC}session-client.js`);
  const { WORKER_CONTRACT } = await import(`${STATIC}release-contract.js`);
  return { rules, createSessionClient, contract: WORKER_CONTRACT };
};

const fakeWindow = (clock) => {
  const win = new EventTarget();
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  doc.querySelectorAll = () => [];
  doc.createElement = (tag) => ({ tag, className: '', textContent: '' });
  const children = [];
  doc.body = {
    dataset: {},
    children,
    append: (node) => children.push(node),
    replaceChildren: (...nodes) =>
      children.splice(0, children.length, ...nodes),
    querySelector: (selector) => {
      const name = selector.replace(':scope > .', '');
      return children.find(({ className }) => className === name) ?? null;
    },
  };
  win.document = doc;
  win.reloads = 0;
  win.location = { reload: () => win.reloads++ };
  win.navigator = { serviceWorker: new EventTarget() };
  win.Date = { now: () => clock.now };
  win.performance = { now: () => clock.now - clock.skew };
  return win;
};

const fakeChannel = () => {
  const posted = [];
  const target = new EventTarget();
  return {
    posted,
    postMessage: (message) => posted.push(message),
    addEventListener: (name, fn) => target.addEventListener(name, fn),
    deliver: (data) => {
      const event = new Event('message');
      event.data = data;
      target.dispatchEvent(event);
    },
  };
};

const fakeWorker = (replies, contract, expected) => {
  const calls = [];
  return {
    calls,
    replies,
    postMessage(data, [port]) {
      calls.push(data);
      if (contract === null) return;
      port.postMessage({ contract });
      if (contract !== expected) return;
      const reply = replies[data.op];
      Promise.resolve(typeof reply === 'function' ? reply(data) : reply)
        .then(
          (result) => port.postMessage({ result }),
          (error) => port.postMessage({ error }),
        )
        .finally(() => port.close());
    },
  };
};

const setup = async (t, replies, offered) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const { rules, createSessionClient, contract } = await load();
  const clock = { now: 1_000_000, skew: 0 };
  const win = fakeWindow(clock);
  const channel = fakeChannel();
  const answer = offered === undefined ? contract : offered;
  const worker = fakeWorker(replies, answer, contract);
  const client = createSessionClient({ win, channel, worker: () => worker });
  return { rules, client, clock, win, channel, worker };
};

const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
};

const sessionOf = (key, at, policy) => ({
  id: 'session-1',
  key,
  unlockedAt: at,
  lastActivity: at,
  policy,
});

test('an unprotected device opens without a lock screen', async (t) => {
  const policy = { idle: MINUTE, sleep: true };
  const { client, worker } = await setup(t, {
    status: { state: 'unprotected', derivation: null, policy },
  });
  assert.equal(await client.open(), true);
  assert.equal(client.state, 'unprotected');
  assert.deepEqual(
    worker.calls.map(({ op }) => op),
    ['status'],
  );
});

test('unlock derives the key from the stored parameters', async (t) => {
  const { rules } = await load();
  const derivation = rules.newDerivation();
  const policy = { idle: MINUTE, sleep: true };
  let received = null;
  const { client, clock } = await setup(t, {
    status: { state: 'locked', derivation, policy },
    unlock: ({ key }) => {
      received = key;
      return sessionOf(key, clock.now, policy);
    },
  });
  assert.equal(await client.open(), false);
  assert.equal(client.state, 'locked');
  let unlocked = 0;
  client.addEventListener('unlocked', () => unlocked++);
  await client.unlock(PASSWORD);
  assert.equal(client.state, 'unlocked');
  assert.equal(unlocked, 1);
  assert.equal(received.extractable, false);
  assert.deepEqual(received.usages.sort(), ['decrypt', 'encrypt']);
  const expected = await rules.deriveUnlockKey(PASSWORD, derivation);
  const iv = new Uint8Array(12);
  const bytes = new Uint8Array([1, 2, 3]);
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    expected,
    bytes,
  );
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    received,
    sealed,
  );
  assert.deepEqual(new Uint8Array(opened), bytes);
});

const unlockedClient = async (t, policy = { idle: MINUTE, sleep: true }) => {
  const key = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const replies = {
    status: { state: 'unlocked', derivation: null, policy },
    lock: {},
  };
  const context = await setup(t, replies);
  const session = sessionOf(key, context.clock.now, policy);
  replies.join = { state: 'unlocked', session };
  replies.resume = (data) => ({ ...session, lastActivity: data.lastActivity });
  assert.equal(await context.client.open(), true);
  return { ...context, key, session };
};

test('inactivity past the deadline locks and reloads', async (t) => {
  const { client, clock, win, channel, worker } = await unlockedClient(t);
  clock.now += MINUTE / 2;
  client.activity();
  clock.now += MINUTE / 2;
  assert.equal(client.check(), true);
  clock.now += MINUTE / 2 + 1;
  t.mock.timers.tick(MINUTE);
  assert.equal(win.reloads, 1);
  const lock = channel.posted.find(({ op }) => op === 'lock');
  assert.deepEqual(lock, { op: 'lock', id: 'session-1', reason: 'idle' });
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(worker.calls.at(-1).op, 'lock');
});

test('a status reply cannot undo a shorter idle time', async (t) => {
  const { client, clock, win } = await unlockedClient(t, {
    idle: 5 * MINUTE,
    sleep: true,
  });
  const reading = client.status();
  client.setPolicy({ idle: MINUTE, sleep: true });
  assert.equal((await reading).policy.idle, 5 * MINUTE);
  clock.now += MINUTE;
  t.mock.timers.tick(MINUTE);
  assert.equal(win.reloads, 1);
  assert.equal(client.state, 'locked');
});

test('a clock jump locks when sleep detection is on', async (t) => {
  const { client, clock, win } = await unlockedClient(t);
  clock.skew += 6000;
  win.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(win.reloads, 1);
  assert.equal(client.state, 'locked');
});

test('sleep detection can be turned off', async (t) => {
  const policy = { idle: 0, sleep: false };
  const { client, clock, win } = await unlockedClient(t, policy);
  clock.skew += 6000;
  clock.now += 24 * 60 * MINUTE;
  assert.equal(client.check(), true);
  assert.equal(win.reloads, 0);
});

test('activity is shared at most every ten seconds', async (t) => {
  const { client, clock, channel } = await unlockedClient(t);
  client.activity();
  clock.now += 1000;
  client.activity();
  clock.now += 10000;
  client.activity();
  const sent = channel.posted.filter(({ op }) => op === 'activity');
  assert.equal(sent.length, 2);
  channel.deliver({ op: 'activity', id: 'session-1', at: clock.now + 5 });
  clock.now += MINUTE;
  assert.equal(client.check(), true);
});

test('a resume request sends the held session', async (t) => {
  const { client, win, worker, key } = await unlockedClient(t);
  const event = new Event('message');
  event.data = { type: 'xxii:session', op: 'need-resume' };
  const resumed = once(client, 'unlocked');
  win.navigator.serviceWorker.dispatchEvent(event);
  await resumed;
  const resume = worker.calls.find(({ op }) => op === 'resume');
  assert.equal(resume.id, 'session-1');
  assert.equal(resume.key.type, key.type);
});

test('a lock from another tab reloads; a password change joins', async (t) => {
  const { client, channel, win, worker } = await unlockedClient(t);
  const joined = once(client, 'unlocked');
  channel.deliver({ op: 'rekeyed', id: 'session-1' });
  await joined;
  assert.equal(worker.calls.at(-1).op, 'join');
  channel.deliver({ op: 'lock', id: 'other', reason: 'request' });
  assert.equal(win.reloads, 0);
  channel.deliver({ op: 'lock', id: 'session-1', reason: 'request' });
  assert.equal(win.reloads, 1);
});

test('an unsupported storage starts the app to show its notice', async (t) => {
  const error = { code: 'session/unsupported', message: 'No storage' };
  const status = () => Promise.reject(error);
  const { client } = await setup(t, { status });
  assert.equal(await client.open(), true);
  assert.equal(client.state, 'unprotected');
});

test('a registered busy check counts as activity', async (t) => {
  const { client, clock, channel } = await unlockedClient(t);
  let busy = true;
  client.keepAlive(() => busy);
  clock.now += 20000;
  t.mock.timers.tick(10000);
  const sent = channel.posted.filter(({ op }) => op === 'activity');
  assert.deepEqual(sent.at(-1), {
    op: 'activity',
    id: 'session-1',
    at: clock.now,
  });
  busy = false;
  clock.now += 20000;
  t.mock.timers.tick(10000);
  const after = channel.posted.filter(({ op }) => op === 'activity');
  assert.equal(after.length, sent.length);
});

test('a lock covers the page and reads locked before the reload', async (t) => {
  const { client, win } = await unlockedClient(t);
  let seen = null;
  win.location.reload = () => {
    const { body } = win.document;
    seen = {
      state: client.state,
      locked: body.dataset.locked,
      cover: body.children.map(({ className }) => className),
    };
  };
  client.lock('request');
  assert.deepEqual(seen, {
    state: 'locked',
    locked: '',
    cover: ['lock-screen'],
  });
  client.lock('request');
  assert.equal(win.document.body.children.length, 1);
});

const OLD_WORKER = {
  code: 'session/incompatible',
  message: 'Incompatible service worker.',
};

test('a worker on another contract is incompatible', async (t) => {
  const policy = { idle: MINUTE, sleep: true };
  const status = { state: 'unprotected', derivation: null, policy };
  const { contract } = await load();
  const { client } = await setup(t, { status }, contract - 1);
  await assert.rejects(client.open(), OLD_WORKER);
});

test('a worker that never answers is incompatible', async (t) => {
  const policy = { idle: MINUTE, sleep: true };
  const status = { state: 'unprotected', derivation: null, policy };
  const { client } = await setup(t, { status }, null);
  const opening = client.open();
  t.mock.timers.tick(10 * 1000);
  await settle();
  t.mock.timers.tick(10 * 1000);
  await assert.rejects(opening, OLD_WORKER);
});

test('a worker silent once is asked again before giving up', async (t) => {
  const policy = { idle: MINUTE, sleep: true };
  const status = { state: 'unprotected', derivation: null, policy };
  const { client, worker } = await setup(t, { status });
  const post = worker.postMessage;
  let ignored = 0;
  worker.postMessage = (data, ports) => {
    if (ignored++ === 0) return;
    post.call(worker, data, ports);
  };
  const opening = client.open();
  t.mock.timers.tick(10 * 1000);
  assert.equal(await opening, true);
  assert.equal(client.state, 'unprotected');
  assert.equal(ignored, 2);
});

test('a page that cancelled its lock reload never takes a key', async (t) => {
  const { client, channel, win, worker } = await unlockedClient(t);
  win.document.body.append({ className: 'app' });
  client.lock('request');
  assert.deepEqual(
    win.document.body.children.map(({ className }) => className),
    ['lock-screen'],
  );
  const calls = worker.calls.length;
  channel.deliver({ op: 'unlocked', id: 'session-2' });
  const event = new Event('message');
  event.data = { type: 'xxii:session', op: 'need-resume' };
  win.navigator.serviceWorker.dispatchEvent(event);
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(client.state, 'locked');
  assert.deepEqual(
    worker.calls.slice(calls).map(({ op }) => op),
    [],
  );
  client.lock('request');
  assert.equal(client.state, 'locked');
  assert.equal(win.reloads, 2);
  assert.equal(win.document.body.children.length, 1);
});

test('a resume told to wait tries again at the retry time', async (t) => {
  const { client, win, worker, clock, session } = await unlockedClient(t);
  const retryAt = clock.now + 5000;
  let refused = 0;
  worker.replies.resume = async (data) => {
    if (refused++ === 0) {
      throw { code: 'session/wait', message: 'Try again later', retryAt };
    }
    return { ...session, lastActivity: data.lastActivity };
  };
  const event = new Event('message');
  event.data = { type: 'xxii:session', op: 'need-resume' };
  win.navigator.serviceWorker.dispatchEvent(event);
  await settle();
  assert.equal(refused, 1);
  clock.now = retryAt;
  t.mock.timers.tick(5000);
  await settle();
  assert.equal(refused, 2);
  assert.equal(client.state, 'unlocked');
  const resumes = worker.calls.filter(({ op }) => op === 'resume');
  assert.equal(resumes.length, 2);
});
