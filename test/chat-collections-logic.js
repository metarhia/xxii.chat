'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./fixtures/multi-device/personal-state-fixture.js');

const STATIC = '../application/static/';

const setup = async () => {
  const collections = await import(`${STATIC}collections-store.js`);
  const { createPersonalHub } = await import(`${STATIC}personal-hub.js`);
  const hub = createPersonalHub();
  let changes = 0;
  collections.connectCollections(
    hub,
    () => hub.scope() !== '',
    () => changes++,
  );
  return { collections, hub, changes: () => changes };
};

const entry = { chat: 'general', id: 'm1', nick: 'ann', text: 'hello world' };

const toggle = (collections) => {
  const key = 'general/m1';
  const exists = collections.readSaved().has(key);
  assert.equal(collections.writeSaved(key, exists ? null : entry), true);
  return !exists;
};

test('collections require loaded personal storage', async () => {
  const { collections, hub } = await setup();
  assert.equal(collections.writeSaved('general/m1', entry), false);
  assert.equal(collections.readSaved().size, 0);
  assert.throws(() => collections.setBlocked('p1', true), {
    message: 'Could not update blocked contacts.',
    code: 'error.collections.blocked',
  });
  assert.equal(collections.isBlocked('p1'), false);
  hub.dispose();
});

test('saved items, follows, and blocks update the replica', async () => {
  const lib = await fx.load();
  const { collections, hub, changes } = await setup();
  const unit = fx.createUnit(lib);
  await hub.bind(unit);
  await fx.settle();
  await hub.refresh('saved-messages');
  await hub.refresh('followed-threads');
  assert.equal(hub.mode(), 'replica');
  assert.equal(collections.readSaved().size, 0);
  collections.setBlocked('p2', true);
  assert.equal(collections.isBlocked('p2'), true);
  collections.setBlocked('p2', false);
  assert.equal(collections.isBlocked('p2'), false);
  assert.equal(collections.isBlocked(''), false);
  assert.equal(
    collections.writeSaved('note-1', { text: 'Keep this note' }),
    true,
  );
  assert.equal(toggle(collections), true);
  assert.deepEqual(collections.readSaved().get('general/m1'), entry);
  assert.equal(toggle(collections), false);
  assert.equal(collections.readSaved().has('general/m1'), false);
  assert.equal(collections.writeFollowed('general/m1', 7), true);
  assert.deepEqual([...collections.readFollowed()], [['general/m1', 7]]);
  assert.equal(collections.writeFollowed('general/m1', null), true);
  assert.equal(collections.readFollowed().size, 0);
  await fx.settle();
  assert.equal(
    unit.device.replica.get('saved-messages:note-1').text,
    'Keep this note',
  );
  assert.ok(changes() > 0);
  hub.dispose();
});

test('a lost personal scope refuses contact blocks', async () => {
  const lib = await fx.load();
  const { collections, hub } = await setup();
  const unit = fx.createUnit(lib);
  await hub.bind(unit);
  unit.view = { state: 'off' };
  unit.events.emit('personal/state', unit.view);
  assert.throws(() => collections.setBlocked('p3', true), {
    message: 'Could not update blocked contacts.',
    code: 'error.collections.blocked',
  });
  assert.equal(collections.isBlocked('p3'), false);
  hub.dispose();
});

test('saved items beyond the first page are found by key', async () => {
  const lib = await fx.load();
  const { collections, hub } = await setup();
  const unit = fx.createUnit(lib);
  await hub.bind(unit);
  for (let i = 0; i < 300; i++) {
    const key = `general/m${i}`;
    const target = lib.merge.targetOf('saved-messages', key);
    const fields = { on: true, key, chat: 'general', id: `m${i}`, at: i + 1 };
    unit.device.replica.assign('saved-messages', target, fields);
  }
  await hub.refresh('saved-messages');
  const { saved } = collections;
  assert.equal(collections.readSaved().size, 256);
  assert.equal(saved.hasMore(), true);
  assert.equal(saved.has('general/m299'), true);
  assert.equal(saved.has('general/m1'), false);
  assert.equal(await saved.find('general/m1'), true);
  assert.equal(saved.has('general/m1'), true);
  assert.equal(await saved.more(), false);
  assert.equal(collections.readSaved().size, 300);
  hub.dispose();
});
