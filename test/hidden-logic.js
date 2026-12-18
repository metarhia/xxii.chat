'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const hidden = import('../application/static/hidden.js');

const ME = 'p-me';
const OTHER = 'p-alex';

test('a hidden contact returns on a newer message from them', async () => {
  const { isReturning } = await hidden;
  const last = (userId, timestamp, extra = {}) => ({
    last: {
      type: 'message',
      userId,
      period: 0,
      body: { timestamp },
      ...extra,
    },
  });
  assert.equal(isReturning(last(OTHER, 5), ME, 10), false);
  assert.equal(isReturning(last(ME, 20), ME, 10), false);
  assert.equal(isReturning(last(OTHER, 20, { type: 'delete' }), ME, 10), false);
  assert.equal(isReturning(last(OTHER, 20), ME, 10), true);
  const unreadable = last(OTHER, 0, { body: null, period: 20 });
  assert.equal(isReturning(unreadable, ME, 10), true);
  assert.equal(isReturning({ last: null }, ME, 10), false);
  assert.equal(isReturning(undefined, ME, 10), false);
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
  const request = { state: 'incoming', blocked: false };
  assert.equal(items.showsContact('p1'), false);
  assert.equal(items.showsContact('p1', { state: 'removed' }), false);
  assert.equal(items.showsContact('p1', request), true);
  assert.equal(items.showsContact('p1', { ...request, blocked: true }), false);
  assert.equal(items.showsContact('p2'), true);
  assert.deepEqual(items.ids('chats'), ['c2']);
  await fixture.settle();
  const removed = unit.device.replica.get('hidden:chats:c1');
  assert.equal(removed?.id ?? null, null);
  assert.deepEqual(
    hub.read('hidden').map((item) => item.key),
    ['chats:c2', 'contacts:p1', 'feeds:f1'],
  );
  assert.ok(changes > 0);
  hub.dispose();
});
