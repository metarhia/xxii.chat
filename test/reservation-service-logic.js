'use strict';

const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');
const { open } = require('globalstorage');
const { createHub } = require('./fixtures/uplink-hub.js');

const load = () => import('../application/static/reservation-service.js');
const loadClient = () => import('../application/static/reservation-client.js');
const loadSchema = () => import('../application/static/storage-schema.js');

const SCOPE = 'hosted:chat:general';
const TARGET = { entity: 'message', scope: SCOPE, id: 'm1' };

const until = async (check, text) => {
  for (let i = 0; i < 100; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((resolve) => void setTimeout(resolve, 20));
  }
  throw new Error(`Timed out: ${text}`);
};

const device = async (t, hub, name) => {
  const { createReservationService } = await load();
  const { productSchema } = await loadSchema();
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  const sent = [];
  const api = {};
  const proxy = {
    register: (unit_, methods) => Object.assign(api, methods),
    broadcast: (event, detail) => sent.push([event, detail]),
  };
  const reports = [];
  const service = createReservationService({
    storage,
    proxy,
    account: async () => ({ deviceId: name }),
    report: (error) => reports.push(error),
  });
  t.after(() => service.close());
  await hub.attach(storage, name);
  const bind = (client) => ({
    hold: (input) => api.hold(input, { client }),
    others: (input) => api.others(input, { client }),
    renew: (input) => api.renew(input, { client }),
    release: (input) => api.release(input, { client }),
  });
  const tab = new EventEmitter();
  const unit = bind(tab);
  return { storage, unit, bind, tab, sent, reports, service, name };
};

const recordOf = async (storage) => {
  const { productId, productData } = await loadSchema();
  const id = productId('message', SCOPE, 'm1');
  const data = productData('message', 'm1', { chat: 'general', content: 'a' });
  await storage.set(id, data, { entity: 'message', scope: SCOPE });
  return id;
};

const pair = async (t) => {
  const { productSchema } = await loadSchema();
  const hub = await createHub(t, { schema: productSchema });
  const first = await device(t, hub, 'device-a');
  const second = await device(t, hub, 'device-b');
  await recordOf(first.storage);
  await first.storage.sync.sync();
  await second.storage.sync.sync();
  return { hub, first, second };
};

test('a device sees the reservations of its other devices', async (t) => {
  const { first, second } = await pair(t);
  const mine = await first.unit.hold(TARGET);
  assert.deepEqual(mine.others, []);
  const theirs = await second.unit.hold(TARGET);
  const seen = await until(async () => {
    const found = await second.unit.others({ token: theirs.token });
    return found.length > 0 && found;
  }, 'the first reservation reaches the second device');
  assert.equal(seen.length, 1);
  assert.equal(seen[0].replica, 'device-a');
  assert.equal(seen[0].reserve, true);
  assert.ok(seen[0].expires > Date.now());
  const heard = await until(
    () =>
      first.sent.find(
        ([, detail]) => detail.token === mine.token && detail.others.length,
      ),
    'the first device is told about the second',
  );
  assert.equal(heard[0], 'reservations/changed');
  assert.equal(heard[1].others[0].replica, 'device-b');
});

test('a reservation never blocks a write on any device', async (t) => {
  const { first, second } = await pair(t);
  const id = await recordOf(first.storage);
  const mine = await first.unit.hold(TARGET);
  const theirs = await second.unit.hold(TARGET);
  await until(
    async () => (await first.unit.others(mine)).length > 0,
    'both reservations are known',
  );
  assert.ok(await second.storage.update(id, { content: 'second' }));
  assert.ok(await first.storage.update(id, { content: 'first' }));
  await first.storage.sync.sync();
  await second.storage.sync.sync();
  await first.storage.sync.sync();
  const a = await first.storage.get(id);
  const b = await second.storage.get(id);
  assert.deepEqual(a, b);
  assert.ok(await theirs.token);
});

test('releasing and expiry clear the note for others', async (t) => {
  const { first, second } = await pair(t);
  const mine = await first.unit.hold(TARGET);
  const theirs = await second.unit.hold(TARGET);
  await until(
    async () => (await second.unit.others(theirs)).length > 0,
    'reservation known',
  );
  assert.equal(await first.unit.release(mine), true);
  assert.equal(await first.unit.release(mine), false);
  await until(
    async () => (await second.unit.others(theirs)).length === 0,
    'release reaches the other device',
  );
  const last = second.sent.at(-1);
  assert.deepEqual(last[1].others, []);
  await assert.rejects(first.unit.others(mine), TypeError);
  const renewed = await second.unit.renew(theirs);
  assert.ok(renewed > Date.now());
});

test('targets are checked and the number of holds is bounded', async (t) => {
  const { first } = await pair(t);
  const bad = [
    { ...TARGET, scope: 'local:chat:general' },
    { ...TARGET, entity: 'local-preference' },
    { ...TARGET, id: '' },
    { ...TARGET, id: 'x'.repeat(129) },
    undefined,
  ];
  for (const target of bad) {
    await assert.rejects(first.unit.hold(target), TypeError);
  }
  for (let n = 0; n < 16; n++) {
    await first.unit.hold({ ...TARGET, id: `m${n}` });
  }
  await assert.rejects(first.unit.hold(TARGET), /Too many/);
});

test('closing the service releases what it holds', async (t) => {
  const { first, second } = await pair(t);
  const mine = await first.unit.hold(TARGET);
  const theirs = await second.unit.hold(TARGET);
  await until(
    async () => (await second.unit.others(theirs)).length > 0,
    'reservation known',
  );
  assert.ok(mine.token);
  await first.service.close();
  await until(
    async () => (await second.unit.others(theirs)).length === 0,
    'close releases',
  );
});

test('the note names the device and the time', async () => {
  const { reservationLines, deviceNames, clock } = await loadClient();
  const nameOf = deviceNames(
    [
      { deviceId: 'd1', name: 'Phone' },
      { deviceId: 'd2', name: 'Laptop' },
    ],
    { d2: 'Work laptop' },
  );
  const expires = new Date(2026, 0, 1, 9, 5).getTime();
  const lines = reservationLines(
    [
      { replica: 'd1', reserve: true, expires },
      { replica: 'd2', reserve: false, expires },
      { replica: 'abcdef0123456789', reserve: true, expires },
    ],
    nameOf,
  );
  assert.deepEqual(lines, [
    'Reserved by Phone until 09:05',
    'Being edited on Work laptop',
    'Reserved by device abcdef01 until 09:05',
  ]);
  assert.equal(clock(expires), '09:05');
});

test('the client holds, renews and releases through the unit', async () => {
  const { createReservations } = await loadClient();
  const calls = [];
  const listeners = new Set();
  const unit = {
    hold: async (target) => {
      calls.push(['hold', target.id]);
      return { token: 't1', others: [] };
    },
    renew: async ({ token }) => calls.push(['renew', token]),
    release: async ({ token }) => calls.push(['release', token]),
    on: (name, listener) => listeners.add(listener),
    off: (name, listener) => listeners.delete(listener),
  };
  const shown = [];
  const reservations = createReservations({
    unit,
    interval: 10,
    names: async () => (id) => id,
  });
  const handle = await reservations.hold(TARGET, (lines) => shown.push(lines));
  assert.deepEqual(shown, [[]]);
  const expires = Date.now() + 60000;
  for (const listener of listeners) {
    listener({
      token: 't1',
      others: [{ replica: 'd1', reserve: false, expires }],
    });
    listener({ token: 'other', others: [] });
  }
  await until(() => shown.length === 2, 'the note is shown');
  assert.deepEqual(shown[1], ['Being edited on d1']);
  await until(() => calls.some(([name]) => name === 'renew'), 'renewal');
  await handle.release();
  await handle.release();
  assert.equal(calls.filter(([name]) => name === 'release').length, 1);
  reservations.close();
  assert.equal(listeners.size, 0);
});

test('a released hold shows nothing when its names come late', async () => {
  const { createReservations } = await loadClient();
  const listeners = [];
  const unit = {
    hold: async ({ id }) => ({ token: id, others: [] }),
    renew: async () => true,
    release: async () => true,
    on: (name, listener) => listeners.push(listener),
    off: () => {},
  };
  const late = Promise.withResolvers();
  const lookups = [null, late.promise, null];
  const names = async () => {
    await lookups.shift();
    return (id) => id;
  };
  const reservations = createReservations({ unit, names });
  const shown = [];
  const show = (id) => () => shown.push(id);
  const first = await reservations.hold({ id: 'a' }, show('a'));
  listeners[0]({ token: 'a', others: [] });
  await first.release();
  const second = await reservations.hold({ id: 'b' }, show('b'));
  late.resolve();
  await new Promise(setImmediate);
  assert.deepEqual(shown, ['a', 'b']);
  await second.release();
  reservations.close();
});

test('tokens belong to the tab that holds them', async (t) => {
  const { first } = await pair(t);
  const other = new EventEmitter();
  const mine = await first.unit.hold(TARGET);
  const stranger = first.bind(other);
  await assert.rejects(stranger.others(mine), TypeError);
  await assert.rejects(stranger.renew(mine), TypeError);
  assert.equal(await stranger.release(mine), false);
  assert.deepEqual(await first.unit.others(mine), []);
  assert.equal(await first.unit.release(mine), true);
});

test('a closed tab gives its reservations back', async (t) => {
  const { first, second } = await pair(t);
  const crashed = new EventEmitter();
  const tab = first.bind(crashed);
  await tab.hold(TARGET);
  await tab.hold({ ...TARGET, id: 'm2' });
  const theirs = await second.unit.hold(TARGET);
  await until(
    async () => (await second.unit.others(theirs)).length > 0,
    'reservation known',
  );
  crashed.emit('close');
  await until(
    async () => (await second.unit.others(theirs)).length === 0,
    'close releases',
  );
  assert.equal(crashed.listenerCount('close'), 0);
  for (let n = 0; n < 16; n++) {
    await first.unit.hold({ ...TARGET, id: `n${n}` });
  }
});

test('the limit applies to each tab and not to the worker', async (t) => {
  const { first } = await pair(t);
  const busy = first.bind(new EventEmitter());
  for (let n = 0; n < 16; n++) await busy.hold({ ...TARGET, id: `m${n}` });
  await assert.rejects(busy.hold(TARGET), /Too many/);
  const fresh = first.bind(new EventEmitter());
  assert.ok((await fresh.hold(TARGET)).token);
});

test('a call without a connection is refused', async (t) => {
  const { createReservationService } = await load();
  const methods = {};
  const { productSchema } = await loadSchema();
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  createReservationService({
    storage,
    proxy: { register: (name, api) => Object.assign(methods, api) },
    account: async () => null,
    report() {},
  });
  await assert.rejects(methods.hold(TARGET), TypeError);
  await assert.rejects(methods.hold(TARGET, {}), TypeError);
});

test('the client releases a hold whose note cannot be shown', async () => {
  const { createReservations } = await loadClient();
  const calls = [];
  const unit = {
    hold: async () => ({ token: 't1', others: [] }),
    renew: async () => calls.push('renew'),
    release: async ({ token }) => calls.push(`release ${token}`),
    on() {},
    off() {},
  };
  const reservations = createReservations({
    unit,
    interval: 5,
    names: async () => {
      throw new Error('no names');
    },
  });
  await assert.rejects(
    reservations.hold(TARGET, () => {}),
    /no names/,
  );
  const before = calls.length;
  await new Promise((resolve) => void setTimeout(resolve, 30));
  assert.deepEqual(calls.slice(0, 1), ['release t1']);
  assert.equal(calls.length, before);
});
