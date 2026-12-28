'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { flush, stubProperty } = require('./fakes.js');
const { Permissions } = require('globalstorage');
const { openProductStorage } = require('./fixtures/multi-device/storage.js');

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);
const DEVICE = 'c'.repeat(64);
const SECRET = '{"password":"only-the-active-account"}';

const open = async (t) => {
  const { createLocalPreferences } =
    await import('../application/static/local-preferences.js');
  const storage = await openProductStorage();
  t.after(() => storage.close());
  const unit = new EventEmitter();
  const changes = [];
  const reports = [];
  const changed = [];
  let userId = ALICE;
  const service = createLocalPreferences({
    onChange: (key) => changed.push(key),
    storage,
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
  return { unit, storage, select, changes, changed, reports, service };
};

test('installation preferences are readable without an account', async (t) => {
  const { readInstallPreference } =
    await import('../application/static/local-preferences.js');
  const { unit, storage, changed } = await open(t);
  const { binding } = await unit.state();
  const value = '{"idle":60000,"sleep":false}';
  await unit.write({ binding, key: 'xxii:lock', value });
  assert.deepEqual(changed, ['xxii:lock']);
  assert.equal(await readInstallPreference(storage, 'xxii:lock'), value);
  assert.equal(await readInstallPreference(storage, 'xxii:device'), null);
  await assert.rejects(
    readInstallPreference(storage, 'xxii:settings'),
    /Not an installation preference/,
  );
});

test('preferences isolate hardware settings and secrets', async (t) => {
  const { unit, storage, select, changes, service } = await open(t);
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
  const cursor = await storage.query({ entity: 'local-preference' });
  assert.equal(cursor.items.length, 3);
  assert.ok(!JSON.stringify(cursor).includes('only-the-active-account'));
  const access = Permissions.local([{ read: true }]);
  const wire = await storage.sync.exportPage(null, { access });
  assert.deepEqual(wire.records, []);
  const found = await storage.query({ entity: 'local-private-preference' });
  assert.equal(found.items.length, 1);
  const meta = await storage.metadata(found.items[0].id);
  assert.equal(meta.encrypted, 'xxii-preferences');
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

test('stale contact verification leaves newer evidence intact', async (t) => {
  const { unit, reports } = await open(t);
  const { binding } = await unit.state();
  const key = `xxii:contact-trust:${BOB}`;
  const save = (previous, value) =>
    unit.writePrivate({ binding, key, value, previous });
  await save(null, 'observed');
  await save('observed', 'changed');
  await assert.rejects(save('observed', 'verified'), (error) => {
    assert.equal(error.message, 'Could not save local preference');
    assert.equal(error.cause, reports[0]);
    return true;
  });
  assert.match(reports[0].message, /verification changed/);
  assert.deepEqual((await unit.privatePage({ binding })).items, [
    [key, 'changed'],
  ]);
});

test('watch preferences contain only appearance and speech', async (t) => {
  const { unit } = await open(t);
  const { binding } = await unit.state();
  const speech = Array.from(
    { length: 18 },
    (_, i) => `xxii:speech-language:${String(i).padStart(2, '0')}`,
  );
  const visible = ['xxii:settings', ...speech];
  for (const key of ['xxii:drafts:hidden', ...visible]) {
    await unit.write({ key, binding, value: 'pref' });
  }
  const request = { binding, group: 'account', watch: true };
  const first = await unit.page(request);
  const second = await unit.page({ ...request, after: first.next });
  const keys = [...first.items, ...second.items].map(([key]) => key);
  assert.deepEqual(keys, visible);
  assert.equal(second.next, null);
});

const bind = async (unit) => {
  const cache = await import('../application/static/preferences.js');
  const connection = new EventEmitter();
  connection.active = true;
  connection.api = { localprefs: unit };
  await cache.bindLocalPreferences(connection);
  return cache;
};

test('a refused reset keeps local settings and reports failure', async (t) => {
  const { DeviceActions } =
    await import('../application/static/device-actions.js');
  const { unit } = await open(t);
  const { binding } = await unit.state();
  const key = 'xxii:devices';
  const value = '{"mic":"A"}';
  await unit.write({ binding, key, value });
  await unit.writePrivate({ binding, key: 'xxii:ice', value: SECRET });
  const { preferences, refreshLocalPreferences } = await bind(unit);
  const notes = [];
  const win = new EventTarget();
  win.StorageEvent = Event;
  stubProperty(t, globalThis, 'StorageEvent', Event);
  stubProperty(t, globalThis, 'window', win);
  let theme = 'light';
  let available = false;
  const reset = async (ids, kind) => {
    if (kind === 'local') return;
    if (!available) throw new Error('personal/unavailable');
    theme = 'dark';
  };
  const actions = new DeviceActions({
    personal: { enabled: () => true, personal: { reset } },
    settingsScreen: { pages: { network: {} } },
    logger: { log: (text) => notes.push(text) },
    showNotification: (...args) => notes.push(args),
  });
  const refused = async (scope) => {
    await actions.resetSettings(scope);
    assert.deepEqual(notes.splice(0), [['Could not reset settings', 'error']]);
    await refreshLocalPreferences();
    assert.equal(preferences.getItem(key), value);
    assert.equal(preferences.getItem('xxii:ice'), SECRET);
    assert.equal(theme, 'light');
  };
  await refused('all');
  available = true;
  unit.writePrivate = async () => {
    throw new Error('Could not save local preference');
  };
  await refused('device');
  await refused('all');
});

test('invalidating the cache revokes existing handles', async (t) => {
  const { unit, select } = await open(t);
  const cache = await bind(unit);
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

test('an account preference is readable by the owner service', async (t) => {
  const { unit, select, service } = await open(t);
  const { binding } = await unit.state();
  const key = 'xxii:conflicts:note';
  assert.equal(await service.accountValue(key), null);
  await unit.write({ binding, key, value: '{"strategy":"keep-both"}' });
  assert.equal(await service.accountValue(key), '{"strategy":"keep-both"}');
  await assert.rejects(service.accountValue('xxii:devices'), TypeError);
  select(BOB);
  assert.equal(await service.accountValue(key), null);
});
