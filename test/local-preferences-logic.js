'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createMemoryStore, flush } = require('./fakes.js');
const { Permissions } = require('globalstorage');
const { durable } = require('./fixtures/multi-device/replica.js');

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);
const DEVICE = 'c'.repeat(64);
const SECRET = '{"password":"only-the-active-account"}';

const open = async () => {
  const { createLocalPreferences } =
    await import('../application/static/local-preferences.js');
  const replica = durable();
  const privateStore = createMemoryStore();
  const unit = new EventEmitter();
  const changes = [];
  const reports = [];
  let userId = ALICE;
  const service = createLocalPreferences({
    replica,
    privateStore: () => privateStore,
    account: async () => ({ userId, deviceId: DEVICE }),
    report: (error) => reports.push(error),
    proxy: {
      register(name, api) {
        assert.equal(name, 'localprefs');
        Object.assign(unit, api);
      },
      broadcast(name, data) {
        changes.push([name, data]);
        unit.emit(name.split('/')[1], data);
      },
    },
  });
  const select = (owner) => {
    userId = owner;
    service.invalidate();
  };
  return { unit, replica, privateStore, select, changes, reports, service };
};

test('preferences isolate hardware settings and secrets', async () => {
  const { unit, replica, privateStore, select, changes, service } =
    await open();
  const { binding } = await unit.state();
  await unit.write({ binding, key: 'xxii:devices', value: '{"mic":"A"}' });
  await unit.write({
    binding,
    key: 'xxii:settings',
    value: '{"theme":"light"}',
  });
  await unit.write({
    binding,
    key: 'xxii:drafts:chat/reply',
    value: 'private draft',
  });
  await unit.writePrivate({ binding, key: 'xxii:ice', value: SECRET });
  await assert.rejects(unit.write({ binding, key: 'xxii:ice', value: SECRET }));
  const cursor = await replica.query({ entity: 'local-preference' });
  assert.equal(cursor.records.length, 3);
  assert.ok(!JSON.stringify(cursor).includes('only-the-active-account'));
  const permissions = new Permissions([{ operations: ['read', 'sync'] }]);
  const wire = await replica.exchange(null, { permissions });
  assert.deepEqual(wire.records, []);
  assert.equal([...privateStore.state.files.keys()].length, 1);
  assert.deepEqual((await unit.privatePage({ binding })).items, [
    ['xxii:ice', SECRET],
  ]);
  const watch = await unit.page({ binding, group: 'account', watch: true });
  assert.deepEqual(
    watch.items.map(([key]) => key),
    ['xxii:settings'],
  );
  assert.deepEqual(await service.appSettings(ALICE), { theme: 'light' });
  assert.equal(await service.appSettings(BOB), null);
  select(BOB);
  assert.equal(await service.appSettings(ALICE), null);
  assert.equal(await service.appSettings(BOB), null);
  await assert.rejects(unit.privatePage({ binding }), /account changed/);
  await assert.rejects(
    unit.write({ binding, key: 'xxii:sidebar', value: 'hidden' }),
    /account changed/,
  );
  const next = (await unit.state()).binding;
  assert.deepEqual((await unit.privatePage({ binding: next })).items, []);
  assert.deepEqual(
    (await unit.page({ binding: next, group: 'account' })).items,
    [],
  );
  const hardware = await unit.page({ binding: next, group: 'install' });
  assert.deepEqual(hardware.items, [['xxii:devices', '{"mic":"A"}']]);
  assert.ok(changes.every(([, event]) => Object.keys(event).length === 0));
  select(ALICE);
  const returned = (await unit.state()).binding;
  assert.notEqual(returned, binding);
  assert.deepEqual((await unit.privatePage({ binding: returned })).items, [
    ['xxii:ice', SECRET],
  ]);
});

test('stale contact verification leaves newer evidence intact', async () => {
  const { unit, reports } = await open();
  const { binding } = await unit.state();
  const key = `xxii:contact-trust:${BOB}`;
  const save = (previous, value) =>
    unit.writePrivate({ binding, key, value, previous });
  await save(null, 'observed');
  await save('observed', 'changed');
  await assert.rejects(save('observed', 'verified'), /Could not save/);
  assert.match(reports[0].message, /verification changed/);
  assert.deepEqual((await unit.privatePage({ binding })).items, [
    [key, 'changed'],
  ]);
});

test('invalidating the cache revokes existing handles', async () => {
  const { unit, select } = await open();
  const cache = await import('../application/static/preferences.js');
  const connection = new EventEmitter();
  connection.active = true;
  connection.api = { localprefs: unit };
  await cache.bindLocalPreferences(connection);
  const old = cache.captureLocalPreferences();
  assert.equal(old.active(), true);
  old.storage.setItem('xxii:settings', '{"theme":"dark"}');
  assert.equal(old.storage.getItem('xxii:settings'), '{"theme":"dark"}');
  select(BOB);
  assert.equal(old.active(), false);
  assert.equal(old.storage.getItem('xxii:settings'), null);
  assert.throws(
    () => old.storage.setItem('xxii:settings', '{}'),
    /account changed/,
  );
  await cache.refreshLocalPreferences();
  await flush();
  assert.equal(cache.preferences.getItem('xxii:settings'), null);
  const { binding } = await unit.state();
  await unit.write({
    binding,
    key: 'xxii:settings',
    value: '{"theme":"light"}',
  });
  await cache.refreshLocalPreferences();
  assert.equal(
    cache.preferencesFor(BOB).getItem('xxii:settings'),
    '{"theme":"light"}',
  );
  assert.equal(cache.preferencesFor(ALICE).getItem('xxii:settings'), null);
});
