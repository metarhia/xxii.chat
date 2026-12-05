'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const hidden = import('../application/static/hidden.js');

const ME = 'p-me';
const OTHER = 'p-alex';

const createReplica = (records) => {
  const entries = new Map(Object.entries(records));
  return {
    keys: (entity) =>
      Array.from(entries.keys()).filter(
        (id) => entries.get(id).entity === entity,
      ),
    get: (id) => entries.get(id),
  };
};

test('a removed contact returns on a newer message from them', async () => {
  const { isReturning } = await hidden;
  const pair = `${ME}_${OTHER}`;
  const message = (author, timestamp, extra = {}) => ({
    entity: 'message',
    chat: pair,
    author,
    timestamp,
    ...extra,
  });
  const check = (records, at) =>
    isReturning(createReplica(records), pair, ME, at);
  assert.equal(check({ a: message(OTHER, 5) }, 10), false);
  assert.equal(check({ a: message(ME, 20) }, 10), false);
  assert.equal(check({ a: message(OTHER, 20, { deleted: 21 }) }, 10), false);
  assert.equal(check({ a: message(OTHER, 20) }, 10), true);
  const elsewhere = { a: message(OTHER, 20, { chat: 'other' }) };
  assert.equal(check(elsewhere, 10), false);
});

test('resetting settings keeps sidebar pins and hidden items', async () => {
  const { resetSettings } =
    await import('../application/static/settings-reset.js');
  const storage = {
    entries: new Map([
      ['xxii:sidebar-pins', '{}'],
      ['xxii:hidden', '{}'],
      ['xxii:settings', '{}'],
    ]),
    get length() {
      return this.entries.size;
    },
    key(index) {
      return Array.from(this.entries.keys())[index];
    },
    removeItem(key) {
      this.entries.delete(key);
    },
  };
  resetSettings(storage);
  assert.deepEqual(Array.from(storage.entries.keys()), [
    'xxii:sidebar-pins',
    'xxii:hidden',
  ]);
});

const fixture = require('./fixtures/multi-device/personal-state-fixture.js');

test('hidden items follow the active portable state', async () => {
  const { Hidden } = await hidden;
  const { createPersonalHub } =
    await import('../application/static/personal-hub.js');
  const lib = await fixture.load();
  const hub = createPersonalHub();
  let changes = 0;
  const items = new Hidden(
    hub,
    () => hub.scope() !== '',
    () => changes++,
  );
  assert.equal(items.has('chats', 'c1'), false);
  assert.equal(items.hide('chats', 'c2'), false);
  const unit = fixture.createUnit(lib);
  await hub.bind(unit);
  await fixture.settle();
  assert.equal(hub.mode(), 'replica');
  assert.equal(items.hide('chats', 'c1'), true);
  assert.equal(items.hide('chats', 'c2'), true);
  assert.equal(items.hide('contacts', 'p1', 5), true);
  assert.equal(items.hide('feeds', ''), false);
  await fixture.settle();
  assert.deepEqual([...unit.device.replica.keys('hidden')].sort(), [
    'hidden:chats:c1',
    'hidden:chats:c2',
    'hidden:contacts:p1',
  ]);
  assert.equal(unit.device.replica.get('hidden:contacts:p1').at, 5);
  assert.equal(items.hide('feeds', 'f1'), true);
  assert.equal(items.has('feeds', 'f1'), true);
  assert.equal(items.restore('chats', 'c1'), true);
  assert.equal(items.has('chats', 'c1'), false);
  assert.equal(items.restore('chats', 'c1'), false);
  assert.equal(items.hiddenAt('contacts', 'p1'), 5);
  assert.deepEqual(items.ids('chats'), ['c2']);
  await fixture.settle();
  assert.equal(unit.device.replica.get('hidden:chats:c1').on, false);
  assert.ok(changes > 0);
  hub.dispose();
});
