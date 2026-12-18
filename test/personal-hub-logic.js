'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fx = require('./fixtures/multi-device/personal-state-fixture.js');

const HUB = '../application/static/personal-hub.js';

const { createStorage, createUnit } = fx;

const createBackend = () => {
  const local = fx.createLocal();
  return {
    items: local.items,
    act: (id, action, ops) => local.act(id, action, ops),
    local,
  };
};

const put = (key) => ({
  type: 'put',
  key,
  fields: { kind: 'chats', id: key, at: 0 },
});

test('without a worker the hub keeps the local backend', async () => {
  const { createPersonalHub } = await import(HUB);
  const lib = await fx.load();
  assert.ok(lib);
  const hub = createPersonalHub({ storage: createStorage() });
  const backend = createBackend({ chats: [['a', 0]] });
  hub.register('hidden', backend);
  assert.equal(hub.mode('hidden'), 'local');
  const seen = [];
  const off = hub.subscribe('hidden', (view) => seen.push(view.length));
  await hub.act('hidden', put('x'));
  assert.equal(backend.local.acts.length, 1);
  assert.deepEqual(
    hub.read('hidden').map((item) => item.key),
    ['x'],
  );
  assert.deepEqual(seen, [1]);
  off();
  assert.equal(hub.personal.listenerCount(), 0);
});

test('pending personal authorization blocks local edits', async () => {
  const { createPersonalHub } = await import(HUB);
  const lib = await fx.load();
  const hub = createPersonalHub({ storage: createStorage() });
  const backend = createBackend({ chats: [] });
  hub.register('hidden', backend);
  const unit = createUnit(lib);
  await hub.bind(unit);
  unit.view = { state: 'starting', deviceId: 'dev1' };
  unit.events.emit('personal/state', unit.view);
  assert.equal(hub.mode('hidden'), 'local');
  await assert.rejects(hub.act('hidden', put('x')), {
    code: 'personal/unavailable',
  });
  assert.equal(backend.local.acts.length, 0);
  hub.dispose();
});

test('a change of the worker reaches only its category', async () => {
  const { createPersonalHub } = await import(HUB);
  const lib = await fx.load();
  const hub = createPersonalHub({ storage: createStorage() });
  hub.register('hidden', createBackend({}));
  const unit = createUnit(lib);
  await hub.bind(unit);
  const seen = [];
  hub.subscribe('hidden', (view) => seen.push(view.length));
  await hub.refresh('hidden');
  seen.length = 0;
  const { device } = unit;
  device.replica.assign('app-settings', 'app-settings:main', {
    theme: 'light',
  });
  device.announce(['app-settings:main']);
  await hub.refresh('hidden');
  assert.deepEqual(seen, []);
  const queries = device.calls.query;
  device.replica.assign('hidden', 'hidden:chats:y', {
    on: true,
    key: 'chats:y',
  });
  device.announce(['hidden:chats:y']);
  await hub.refresh('hidden');
  assert.deepEqual(seen, [1]);
  assert.equal(device.calls.query - queries, 1);
  assert.deepEqual(
    hub.read('hidden').map(({ key }) => key),
    ['chats:y'],
  );
  hub.dispose();
});

test('write is synchronous locally and optimistic with a worker', async () => {
  const { createPersonalHub } = await import(HUB);
  const lib = await fx.load();
  const hub = createPersonalHub({ storage: createStorage() });
  const backend = createBackend({ chats: [] });
  hub.register('hidden', backend);
  assert.equal(hub.write('hidden', put('a')), true);
  assert.equal(backend.local.acts.length, 1);
  assert.equal(hub.read('hidden').length, 1);
  const unit = createUnit(lib);
  await hub.bind(unit);
  await hub.refresh('hidden');
  assert.equal(hub.write('hidden', put('b')), true);
  assert.equal(backend.local.acts.length, 1);
  assert.equal(hub.read('hidden').length, 1);
  await fx.settle();
  assert.equal(unit.device.calls.mutate, 1);
  const errors = [];
  const bad = createPersonalHub({
    storage: createStorage(),
    report: (error) => errors.push(error.code),
  });
  bad.register('hidden', createBackend({ chats: [] }));
  const down = createUnit(lib);
  await bad.bind(down);
  down.view = { state: 'off' };
  down.events.emit('personal/state', down.view);
  assert.equal(bad.write('hidden', put('c')), false);
  assert.deepEqual(errors, ['personal/unavailable']);
  hub.dispose();
  bad.dispose();
});
