'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { codeOf } = require('./fakes.js');
const {
  openProductStorage,
  seedProduct,
} = require('./fixtures/multi-device/storage.js');

const load = () => import('../application/static/protected-storage.js');

const USER = 'a'.repeat(64);
const AREA = `direct/${'a'.repeat(64)}_${'b'.repeat(64)}`;

test('state files are versioned and corruption fails closed', async () => {
  const { createScopeState } = await load();
  const storage = await openProductStorage();
  const state = createScopeState(storage, USER, AREA);
  assert.equal(await state.read('conversations'), null);
  await state.write('conversations', { items: [1] });
  assert.deepEqual(await state.read('conversations'), { items: [1], v: 1 });
  await seedProduct(
    storage,
    'scope-state',
    'conversations',
    `local:scope-state:${USER}:${AREA}`,
    { v: 2 },
  );
  assert.equal(await codeOf(state.read('conversations')), 'protected/corrupt');
  assert.equal(await codeOf(state.read('log')), 'protected/name');
  assert.equal(
    await codeOf(Promise.resolve().then(() => createScopeState(storage, 'x'))),
    'protected/user',
  );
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
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  gate.release();
  await first;
  assert.equal(runs, 2);
  fail = true;
  assert.equal(await codeOf(write()), 'disk');
  assert.ok(runs >= 3);
  fail = false;
  const last = write();
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  gate.release();
  await last;
});

test('state files of one area stay apart from another', async () => {
  const { createScopeState } = await load();
  const storage = await openProductStorage();
  const other = `direct/${'a'.repeat(64)}_${'c'.repeat(64)}`;
  const one = createScopeState(storage, USER, AREA);
  const two = createScopeState(storage, USER, other);
  await one.write('conversations', { n: 1 });
  await two.write('conversations', { n: 2 });
  assert.equal((await one.read('conversations')).n, 1);
  assert.equal((await two.read('conversations')).n, 2);
  const page = await storage.query({
    entity: 'scope-state',
    scope: `local:scope-state:${USER}:${AREA}`,
  });
  assert.equal(page.items.length, 1);
});

test('a write over a change of another worker is refused', async () => {
  const { createScopeState } = await load();
  const storage = await openProductStorage();
  try {
    const first = createScopeState(storage, USER, AREA);
    const second = createScopeState(storage, USER, AREA);
    await first.read('conversations');
    await second.read('conversations');
    await first.write('conversations', { entry: 'first' });
    assert.equal(
      await codeOf(second.write('conversations', { entry: 'second' })),
      'protected/changed',
    );
    assert.equal((await second.read('conversations')).entry, 'first');
    await second.write('conversations', { entry: 'second' });
    assert.equal((await first.read('conversations')).entry, 'second');
  } finally {
    await storage.close();
  }
});
