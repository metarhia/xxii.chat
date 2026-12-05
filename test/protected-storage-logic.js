'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');
const {
  openProductStorage,
  seedProduct,
  recordFaults,
} = require('./fixtures/multi-device/storage.js');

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

test('keys persist before use and survive a restart', async () => {
  const lib = await build.load();
  const { createKeyringStorage } = await load();
  const storage = await openProductStorage();
  const alice = await build.createUser(lib, 'alice');
  const scope = lib.scopes.personalScope(alice.userId);
  const open = async () => {
    const files = createKeyringStorage(storage, alice.userId);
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
  const rows = await storage.query({ entity: 'scope-key' });
  assert.ok(rows.items.some(({ data }) => data.externalId === first.keyId));
});

test('a key write that crashes leaves the key unknown in memory', async () => {
  const lib = await build.load();
  const { createKeyringStorage } = await load();
  const storage = await openProductStorage();
  const alice = await build.createUser(lib, 'alice');
  const scope = lib.scopes.personalScope(alice.userId);
  const files = createKeyringStorage(storage, alice.userId);
  const ring = lib.keyring.createKeyring({ ...files, records: [] });
  const faults = recordFaults(storage);
  faults.arm(0);
  const code = await codeOf(ring.generate({ scope, owner: alice.userId }));
  assert.equal(code, 'crash');
  assert.equal(ring.size(), 0);
  faults.disarm();
  const reload = createKeyringStorage(storage, alice.userId).load();
  assert.deepEqual(await reload, []);
});

test('an inconsistent keyring record fails closed', async () => {
  const { createKeyringStorage } = await load();
  const storage = await openProductStorage();
  await seedProduct(
    storage,
    'scope-key',
    'not-a-key',
    `local:scope-keys:${USER}`,
    {},
  );
  assert.equal(
    await codeOf(createKeyringStorage(storage, USER).load()),
    'protected/corrupt',
  );
});

test('key inventory restarts after a generation change', async () => {
  const { createKeyringStorage } = await load();
  const storage = await openProductStorage();
  const keys = createKeyringStorage(storage, USER);
  const keyId = (n) => Buffer.alloc(16, n).toString('base64url');
  const expected = Array.from({ length: 129 }, (_, n) => keyId(n));
  for (const id of expected) await keys.persist({ keyId: id });
  const query = storage.query.bind(storage);
  let changed = false;
  const cursors = [];
  storage.query = async (request) => {
    const { after } = request;
    cursors.push(after);
    assert.equal(request.scope, `local:scope-keys:${USER}`);
    assert.equal(request.entity, 'scope-key');
    if (after && !changed) {
      changed = true;
      const next = keyId(129);
      await keys.persist({ keyId: next });
      expected.push(next);
    }
    return query(request);
  };
  const found = await keys.load();
  assert.deepEqual(found.map(({ keyId }) => keyId).sort(), expected.sort());
  assert.equal(cursors.length, 4);
  assert.equal(cursors[0], undefined);
  assert.match(cursors[1], /^[a-f0-9-]{36}$/);
  assert.equal(cursors[2], undefined);
  assert.match(cursors[3], /^[a-f0-9-]{36}$/);
});

test('the counter is reserved before use and never goes back', async () => {
  const { createScopeState, createCounter } = await load();
  const storage = await openProductStorage();
  const state = createScopeState(storage, USER);
  const counter = await createCounter(state, 4);
  const seen = [];
  for (let i = 0; i < 6; i++) seen.push(await counter.next());
  assert.deepEqual(seen, [1, 2, 3, 4, 5, 6]);
  assert.equal(counter.peek().reserved, 8);
  const restarted = await createCounter(createScopeState(storage, USER), 4);
  assert.equal(await restarted.next(), 9);
  const faults = recordFaults(storage);
  faults.arm(0);
  const crashing = await createCounter(createScopeState(storage, USER), 4);
  const code = await codeOf(crashing.next());
  assert.equal(code, 'crash');
  faults.disarm();
  const after = await createCounter(createScopeState(storage, USER), 4);
  const value = await after.next();
  assert.ok(value > 9);
});

test('state files are versioned and corruption fails closed', async () => {
  const { createScopeState } = await load();
  const storage = await openProductStorage();
  const state = createScopeState(storage, USER);
  assert.equal(await state.read('log'), null);
  await state.write('log', { entries: [1] });
  assert.deepEqual(await state.read('log'), { entries: [1], v: 1 });
  await seedProduct(
    storage,
    'scope-state',
    'log',
    `local:scope-state:${USER}:personal`,
    { v: 2 },
  );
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
  const { createScopeState, createEnvelopeQueue } = await load();
  const storage = await openProductStorage();
  const state = createScopeState(storage, USER);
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
  const faults = recordFaults(storage);
  faults.arm(0);
  assert.equal(
    await codeOf(last.add([{ text: 'x', recipient: device }])),
    'crash',
  );
});

test('state files of one area stay apart from user files', async () => {
  const { createScopeState } = await load();
  const storage = await openProductStorage();
  const area = `direct/${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const own = createScopeState(storage, USER);
  const scoped = createScopeState(storage, USER, area);
  await own.write('log', { n: 1 });
  await scoped.write('log', { n: 2 });
  await scoped.write('journal-0', { items: [] });
  assert.equal((await own.read('log')).n, 1);
  assert.equal((await scoped.read('log')).n, 2);
  const page = await storage.query({
    entity: 'scope-state',
    scope: `local:scope-state:${USER}:${area}`,
  });
  assert.equal(page.items.length, 2);
  await scoped.clear();
  assert.equal(await scoped.read('log'), null);
  assert.equal(await scoped.read('journal-0'), null);
  assert.equal((await own.read('log')).n, 1);
});

test('overlapping workers retain distinct counters', async () => {
  const { createScopeState, createCounter } = await load();
  const storage = await openProductStorage();
  try {
    const first = createScopeState(storage, USER);
    const second = createScopeState(storage, USER);
    const counters = await Promise.all([
      createCounter(first, 4),
      createCounter(second, 4),
    ]);
    const claims = Array.from({ length: 40 }, (_, i) => counters[i % 2].next());
    const values = await Promise.all(claims);
    assert.equal(new Set(values).size, values.length);
    await first.read('log');
    await second.read('log');
    await first.write('log', { entry: 'first' });
    assert.equal(
      await codeOf(second.write('log', { entry: 'second' })),
      'protected/changed',
    );
    assert.equal((await second.read('log')).entry, 'first');
  } finally {
    await storage.close();
  }
});
