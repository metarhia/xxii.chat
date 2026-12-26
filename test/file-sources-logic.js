'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');

const ROUTE = { chat: 'c', operation: 'o', blob: 'b' };
const BYTES = new TextEncoder().encode('chunk');
const ID = createHash('sha256').update(BYTES).digest('hex');

const coded = (code, fields = {}) =>
  Object.assign(new Error(code), { code, ...fields });

const load = () => import('../application/static/file-sources.js');

const peerOf = (answer, asked = []) => ({
  get: async (route, id, signal) => {
    asked.push({ route, id });
    return typeof answer === 'function' ? answer(signal) : answer;
  },
});

test('a request under way is shared until its last caller', async () => {
  const { createSources } = await load();
  const gate = Promise.withResolvers();
  let calls = 0;
  let stopped = null;
  const node = async (route, id, { signal }) => {
    calls++;
    signal.addEventListener('abort', () => (stopped = signal.reason));
    await gate.promise;
    return BYTES;
  };
  const get = createSources({ node });
  const one = new AbortController();
  const two = new AbortController();
  const first = get(ROUTE, ID, { signal: one.signal, wait: 0 });
  const second = get(ROUTE, ID, { signal: two.signal });
  one.abort(coded('left'));
  await assert.rejects(first, { code: 'left' });
  assert.equal(stopped, null);
  gate.resolve();
  assert.deepEqual(await second, BYTES);
  assert.equal(calls, 1);
  const late = new AbortController();
  const hold = Promise.withResolvers();
  const quiet = createSources({
    node: async (route, id, { signal }) => {
      signal.addEventListener('abort', () => hold.resolve(signal.reason));
      return new Promise(() => {});
    },
  });
  const alone = quiet(ROUTE, ID, { signal: late.signal, wait: 0 });
  late.abort(coded('gone'));
  await assert.rejects(alone, { code: 'gone' });
  assert.equal((await hold.promise).code, 'gone');
});

test('with a buffer viewers go first, at the start the node', async () => {
  const { createSources } = await load();
  const order = [];
  const node = async () => {
    order.push('node');
    return BYTES;
  };
  const peer = peerOf(() => {
    order.push('peer');
    return BYTES;
  });
  const get = createSources({ node, peers: () => [peer] });
  assert.deepEqual(await get(ROUTE, ID, {}), BYTES);
  assert.deepEqual(order, ['peer']);
  assert.deepEqual(await get(ROUTE, ID, { wait: 0 }), BYTES);
  assert.deepEqual(order, ['peer', 'node']);
});

test('a busy, limited or empty node still lets viewers give', async () => {
  const { createSources } = await load();
  const asked = [];
  const peer = peerOf(BYTES, asked);
  const busy = async (route, id, { signal, onWait }) => {
    onWait();
    signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  };
  const nodes = [
    busy,
    async () => {
      throw coded('chats/rate');
    },
    async () => null,
  ];
  for (const node of nodes) {
    const get = createSources({ node, peers: () => [peer] });
    assert.deepEqual(await get(ROUTE, ID, { wait: 0 }), BYTES);
  }
  assert.equal(asked.length, 3);
  const limited = createSources({
    node: async () => {
      throw coded('chats/rate');
    },
    peers: () => [peerOf(null)],
  });
  await assert.rejects(limited(ROUTE, ID, { wait: 0 }), {
    code: 'chats/rate',
  });
  const away = createSources({
    node: async () => {
      throw coded('sync/offline', { away: true });
    },
  });
  await assert.rejects(away(ROUTE, ID, {}), { code: 'file/unavailable' });
});

test('a hurried request returns to a viewer without the node', async () => {
  const { createSources } = await load();
  let asked = 0;
  const peer = {
    get: async (route, id, signal) => {
      if (++asked > 1) return BYTES;
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });
    },
  };
  const get = createSources({ node: async () => null, peers: () => [peer] });
  const patient = get(ROUTE, ID, {});
  const urgent = get(ROUTE, ID, { wait: 0 });
  assert.deepEqual(await Promise.all([patient, urgent]), [BYTES, BYTES]);
  assert.equal(asked, 2);
});

test('bytes of another digest are refused and named', async () => {
  const { createSources } = await load();
  const refused = [];
  const liar = {
    ...peerOf(new TextEncoder().encode('other')),
    refuse: (route, id) => refused.push(id),
  };
  const get = createSources({
    node: async () => BYTES,
    peers: () => [liar],
  });
  assert.deepEqual(await get(ROUTE, ID, {}), BYTES);
  assert.deepEqual(refused, [ID]);
});

test('a request left by all callers is not handed on', async () => {
  const { createSources } = await load();
  let calls = 0;
  const node = (route, id, { signal }) =>
    new Promise((resolve, reject) => {
      calls++;
      const timer = setTimeout(() => resolve(BYTES), 20);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        setTimeout(() => reject(signal.reason), 5);
      });
    });
  const get = createSources({ node });
  const left = new AbortController();
  const first = get(ROUTE, ID, { signal: left.signal, wait: 0 });
  left.abort(coded('seek'));
  await assert.rejects(first, { code: 'seek' });
  const again = await get(ROUTE, ID, { wait: 0 });
  assert.deepEqual(again, BYTES);
  assert.equal(calls, 2);
});

test('a refusal of one entry is not given to another', async () => {
  const { createSources } = await load();
  const denied = { ...ROUTE, operation: 'erased' };
  const node = async (route) => {
    await sleep(10);
    if (route === denied) throw coded('protected/missing');
    return BYTES;
  };
  const get = createSources({ node });
  const first = get(denied, ID, { wait: 0 });
  const second = get(ROUTE, ID, { wait: 0 });
  await assert.rejects(first, { code: 'protected/missing' });
  assert.deepEqual(await second, BYTES);
  const same = get(denied, ID, { wait: 0 });
  const twin = get({ ...denied }, ID, { wait: 0 });
  await assert.rejects(same, { code: 'protected/missing' });
  await assert.rejects(twin, { code: 'protected/missing' });
});
