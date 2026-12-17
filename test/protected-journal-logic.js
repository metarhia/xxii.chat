'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  openProductStorage,
  recordFaults,
} = require('./fixtures/multi-device/storage.js');

const USER = 'a'.repeat(64);

const open = async (storage, chunk = 4) => {
  const { createScopeState } =
    await import('../application/static/protected-storage.js');
  const { createJournal } =
    await import('../application/static/protected-journal.js');
  const state = createScopeState(storage, USER);
  return { state, journal: await createJournal(state, { chunk }) };
};

test('records are appended across chunks and survive restart', async () => {
  const storage = await openProductStorage();
  const { journal } = await open(storage);
  await journal.append(['r0', 'r1', 'r2']);
  await journal.append(['r3', 'r4', 'r5', 'r6']);
  assert.equal(journal.count(), 7);
  const page = await journal.read(2, 3);
  assert.deepEqual(page.items, ['r2', 'r3', 'r4']);
  assert.equal(page.from, 2);
  const again = await open(storage);
  assert.equal(again.journal.count(), 7);
  const rest = await again.journal.read(5);
  assert.deepEqual(rest.items, ['r5', 'r6']);
  assert.deepEqual((await again.journal.read(7)).items, []);
});

test('an interrupted append keeps the committed prefix', async () => {
  for (const boundary of [0, 1, 2]) {
    const storage = await openProductStorage();
    const { journal } = await open(storage);
    await journal.append(['r0', 'r1', 'r2']);
    const tail = ['r3', 'r4', 'r5'];
    const faults = recordFaults(storage);
    faults.arm(boundary);
    await assert.rejects(journal.append(tail), { message: 'crash' });
    faults.disarm();
    assert.equal(journal.count(), 3);
    assert.deepEqual((await journal.read(0)).items, ['r0', 'r1', 'r2']);
    await journal.append(tail);
    const restarted = await open(storage);
    assert.deepEqual((await restarted.journal.read(0)).items, [
      'r0',
      'r1',
      'r2',
      ...tail,
    ]);
  }
});

test('a page is bounded by bytes but always holds one record', async () => {
  const { journal } = await open(await openProductStorage());
  await journal.append(['x'.repeat(100), 'y'.repeat(100), 'z'.repeat(100)]);
  const page = await journal.read(0, 10, 150);
  assert.equal(page.items.length, 1);
  const single = await journal.read(0, 10, 10);
  assert.equal(single.items.length, 1);
});

test('damaged journal files fail closed', async () => {
  const storage = await openProductStorage();
  const { journal, state } = await open(storage);
  await journal.append(['a', 'b']);
  await state.write('journal', { count: -1 });
  await assert.rejects(open(storage), { code: 'protected/corrupt' });
});
