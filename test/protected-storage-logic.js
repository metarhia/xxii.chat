'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');
const { createMemoryStore } = require('./fakes.js');

const load = () => import('../application/static/protected-storage.js');

const USER = 'a'.repeat(64);

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const bytesOf = (text) => new TextEncoder().encode(text);

test('keys persist before use and survive a restart', async () => {
  const lib = await build.load();
  const { createKeyringFiles } = await load();
  const store = createMemoryStore();
  const alice = await build.createUser(lib, 'alice');
  const scope = lib.scopes.personalScope(alice.userId);
  const open = async () => {
    const files = createKeyringFiles(store);
    const records = await files.load();
    return lib.keyring.createKeyring({ records, ...files });
  };
  const ring = await open();
  const first = await ring.generate({ scope, owner: alice.userId });
  const second = await ring.generate({ scope, owner: alice.userId });
  const again = await open();
  assert.deepEqual(
    again.chain(scope, alice.userId),
    ring.chain(scope, alice.userId),
  );
  assert.deepEqual(again.material(first), ring.material(first));
  assert.equal(ring.size(), 2);
  assert.equal((await open()).size(), 2);
  assert.ok(second.epoch > first.epoch);
  assert.ok(store.state.files.has(`keyring/${first.keyId}`));
});

test('a key write that crashes leaves the key unknown in memory', async () => {
  const lib = await build.load();
  const { createKeyringFiles } = await load();
  const store = createMemoryStore();
  const alice = await build.createUser(lib, 'alice');
  const scope = lib.scopes.personalScope(alice.userId);
  const files = createKeyringFiles(store);
  const ring = lib.keyring.createKeyring({ ...files, records: [] });
  store.arm(0, true);
  const code = await codeOf(ring.generate({ scope, owner: alice.userId }));
  assert.equal(code, 'crash');
  assert.equal(ring.size(), 0);
  store.disarm();
  const reload = createKeyringFiles(store).load();
  assert.equal(await codeOf(reload), 'protected/corrupt');
});

test('a foreign file in the keyring directory fails closed', async () => {
  const { createKeyringFiles } = await load();
  const store = createMemoryStore();
  store.state.files.set('keyring/not-a-key', bytesOf('{}'));
  assert.equal(
    await codeOf(createKeyringFiles(store).load()),
    'protected/corrupt',
  );
});

test('the counter is reserved before use and never goes back', async () => {
  const { createStateFiles, createCounter } = await load();
  const store = createMemoryStore();
  const state = createStateFiles(store, USER);
  const counter = await createCounter(state, 4);
  const seen = [];
  for (let i = 0; i < 6; i++) seen.push(await counter.next());
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6]);
  assert.equal(counter.peek().reserved, 8);
  const restarted = await createCounter(createStateFiles(store, USER), 4);
  assert.equal(await restarted.next(), 9);
  store.arm(0);
  const crashing = await createCounter(createStateFiles(store, USER), 4);
  const code = await codeOf(crashing.next());
  assert.equal(code, 'crash');
  store.disarm();
  const after = await createCounter(createStateFiles(store, USER), 4);
  const value = await after.next();
  assert.ok(value > 9);
});

test('state files are versioned and corruption fails closed', async () => {
  const { createStateFiles } = await load();
  const store = createMemoryStore();
  const state = createStateFiles(store, USER);
  assert.equal(await state.read('log'), null);
  await state.write('log', { entries: [1] });
  assert.deepEqual(await state.read('log'), { entries: [1], v: 1 });
  store.state.files.set(`${USER}/log`, bytesOf('{"v":1'));
  assert.equal(await codeOf(state.read('log')), 'protected/corrupt');
  store.state.files.set(`${USER}/log`, bytesOf('{"v":2}'));
  assert.equal(await codeOf(state.read('log')), 'protected/corrupt');
  assert.equal(await codeOf(state.read('other')), 'protected/name');
  await state.clear();
  assert.equal(await state.read('log'), null);
});

test('the writer coalesces requests and reports failures', async () => {
  const { createWriter } = await load();
  let runs = 0;
  let fail = false;
  const gate = { release: null };
  const write = createWriter(async () => {
    runs++;
    if (fail) throw new Error('disk');
    await new Promise((resolve) => {
      gate.release = resolve;
    });
  });
  const first = write();
  await Promise.resolve();
  const second = write();
  const third = write();
  assert.equal(second, first);
  assert.equal(third, first);
  gate.release();
  await new Promise((resolve) => setImmediate(resolve));
  gate.release();
  await first;
  assert.equal(runs, 2);
  fail = true;
  assert.equal(await codeOf(write()), 'disk');
  assert.ok(runs >= 3);
  fail = false;
  const last = write();
  await new Promise((resolve) => setImmediate(resolve));
  gate.release();
  await last;
});

test('queued envelopes are bounded, deduplicated and durable', async () => {
  const { createStateFiles, createEnvelopeQueue } = await load();
  const store = createMemoryStore();
  const state = createStateFiles(store, USER);
  const queue = await createEnvelopeQueue(state, 3);
  const device = 'b'.repeat(64);
  await queue.add([
    { text: 'one', recipient: device },
    { text: 'two', recipient: device },
  ]);
  await queue.add([{ text: 'one', recipient: device }]);
  assert.equal(queue.size(), 2);
  const code = await codeOf(
    queue.add([
      { text: 'three', recipient: device },
      { text: 'four', recipient: device },
    ]),
  );
  assert.equal(code, 'protected/envelope-full');
  assert.equal(queue.size(), 2);
  const again = await createEnvelopeQueue(state, 3);
  assert.deepEqual(
    again.list().map((item) => item.text),
    ['one', 'two'],
  );
  await again.done([again.list()[0].id]);
  const last = await createEnvelopeQueue(state, 3);
  assert.deepEqual(
    last.list().map((item) => item.text),
    ['two'],
  );
  store.arm(0);
  assert.equal(
    await codeOf(last.add([{ text: 'x', recipient: device }])),
    'crash',
  );
});

test('state files of one area stay apart from user files', async () => {
  const { createStateFiles } = await load();
  const store = createMemoryStore();
  const area = `direct/${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const own = createStateFiles(store, USER);
  const scoped = createStateFiles(store, USER, area);
  await own.write('log', { n: 1 });
  await scoped.write('log', { n: 2 });
  await scoped.write('journal-0', { items: [] });
  assert.equal((await own.read('log')).n, 1);
  assert.equal((await scoped.read('log')).n, 2);
  assert.ok(store.state.files.has(`${USER}/${area}/log`));
  await scoped.clear();
  assert.equal(await scoped.read('log'), null);
  assert.equal(await scoped.read('journal-0'), null);
  assert.equal((await own.read('log')).n, 1);
});
