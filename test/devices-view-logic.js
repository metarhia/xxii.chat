'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const view = () => import('../application/static/devices-view.js');
const events = () => import('../application/static/devices-events.js');
const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');

const USER = 'u'.repeat(64);
const idOf = (letter) => letter.repeat(64);

const deviceOf = (letter, kind, since) => ({
  deviceId: idOf(letter),
  name: `Device ${letter}`,
  kind,
  admin: letter === 'a',
  since,
});

const accountOf = (fields = {}) => ({
  state: 'ready',
  code: '',
  userId: USER,
  head: 'e'.repeat(64),
  seq: 3,
  number: 0,
  admin: idOf('a'),
  devices: [
    deviceOf('a', 'full', 1),
    deviceOf('b', 'full', 2),
    deviceOf('c', 'storage', 3),
  ],
  removed: [],
  recovery: { registered: false },
  pending: null,
  lost: null,
  ...fields,
});

const storageOf = () => {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
};

const inputOf = (letter = 'a', extra = {}) => ({
  identity: {
    userId: USER,
    deviceId: idOf(letter),
    fingerprints: { user: ['AAAA BBBB', 'CCCC DDDD'], device: [] },
    enrolled: null,
  },
  membership: accountOf(),
  personal: { state: 'ready', code: '' },
  ...extra,
});

test('the model lists this device, the admin and the others', async () => {
  const { buildDevicesModel } = await view();
  const model = buildDevicesModel(inputOf());
  assert.equal(model.status, 'ready');
  assert.equal(model.devices.length, 3);
  assert.equal(model.devices[0].isThis, true);
  assert.equal(model.devices[0].isAdmin, true);
  assert.equal(model.admin.deviceId, idOf('a'));
  assert.deepEqual(
    model.devices.map((row) => row.kindLabel),
    ['Reads everything', 'Reads everything', 'Keeps encrypted copies'],
  );
  assert.equal(model.profile.current.id, 'full');
  assert.deepEqual(
    model.profile.choices.map(({ id }) => id),
    ['full', 'lightweight', 'local'],
  );
  assert.equal(model.recovery.registered, false);
  assert.match(model.recovery.warning, /cannot be recovered/);
  assert.deepEqual(model.fingerprint, ['AAAA BBBB', 'CCCC DDDD']);
});

test('only the admin removes devices and hands over to full ones', async () => {
  const { buildDevicesModel } = await view();
  const admin = buildDevicesModel(inputOf());
  const [self, second, third] = admin.devices;
  assert.deepEqual(self.actions, {
    rename: true,
    remove: false,
    transfer: false,
  });
  assert.deepEqual(second.actions, {
    rename: true,
    remove: true,
    transfer: true,
  });
  assert.deepEqual(third.actions, {
    rename: true,
    remove: true,
    transfer: false,
  });
  assert.equal(admin.can.unlink, false);
  const model = buildDevicesModel(inputOf('b'));
  assert.equal(model.can.administer, false);
  assert.ok(model.devices.every((row) => !row.actions.remove));
  assert.equal(model.can.unlink, true);
  assert.equal(model.recovery.canSetup, false);
});

test('labels replace names and presence is not sync', async () => {
  const { buildDevicesModel } = await view();
  const id = idOf('b');
  const overview = { labels: { [id]: 'Tablet' }, reachable: [id] };
  const model = buildDevicesModel(inputOf('a', { overview }));
  const row = model.devices.find((it) => it.deviceId === id);
  assert.equal(row.label, 'Tablet');
  assert.equal(row.isRenamed, true);
  assert.equal(row.isLinked, true);
  assert.equal(model.sync.text, 'Personal data is up to date');
});

test('unavailable membership gives an unavailable model', async () => {
  const { buildDevicesModel } = await view();
  assert.deepEqual(
    buildDevicesModel({
      identity: null,
      membership: { state: 'off', code: 'identity/off' },
    }),
    { status: 'off', code: 'identity/off' },
  );
});

test('removing says that a device never comes back', async () => {
  const lib = await view();
  const lines = lib.removeLines('Phone');
  assert.equal(plain(lines[0]), 'Remove Phone?');
  assert.match(lines[1], /can not come back/);
  assert.match(lines[1], /fewer rights/);
  assert.match(lines[2], /nothing is wiped/);
  assert.match(
    lib.unlinkLines().join(' '),
    /remove this device with one click/,
  );
});

test('a lost change names what the other device did', async () => {
  const { lostText } = await view();
  assert.equal(
    plain(lostText(['Device b was removed'])),
    'Another device of your account changed the devices first: ' +
      'Device b was removed; yours was not applied.',
  );
  assert.equal(
    lostText([]),
    'Another device of your account changed the devices first; ' +
      'yours was not applied.',
  );
});

test('account changes become events once', async () => {
  const { advance, loadSeen, saveSeen } = await events();
  const storage = storageOf();
  let seen = loadSeen(storage);
  const first = advance(seen, accountOf(), 1);
  assert.deepEqual(first.fresh, []);
  seen = first.seen;
  saveSeen(storage, seen);
  const again = advance(loadSeen(storage), accountOf(), 2);
  assert.deepEqual(again.fresh, []);
  const devices = [...accountOf().devices, deviceOf('d', 'storage', 4)];
  const added = advance(seen, accountOf({ devices, head: 'f'.repeat(64) }), 3);
  assert.deepEqual(
    added.fresh.map(({ type, text }) => [type, plain(text)]),
    [['added', 'Device d was added']],
  );
  seen = added.seen;
  const left = devices.filter((device) => device.deviceId !== idOf('b'));
  const removed = [idOf('b')];
  const after = accountOf({ devices: left, removed, head: '1'.repeat(64) });
  const gone = advance(seen, after, 4, { [idOf('b')]: 'Tablet' });
  assert.deepEqual(
    gone.fresh.map(({ type, text }) => [type, plain(text)]),
    [['removed', 'Tablet was removed']],
  );
  assert.equal(gone.seen.events.length, 2);
});

test('a hand-over and a recovery are told apart', async () => {
  const { diffSnapshots, snapshotOf } = await events();
  const before = snapshotOf(accountOf());
  const handed = snapshotOf(accountOf({ admin: idOf('b') }));
  assert.deepEqual(
    diffSnapshots(before, handed).map((event) => event.type),
    ['admin'],
  );
  const devices = [deviceOf('b', 'full', 2), deviceOf('n', 'full', 9)];
  const removed = [idOf('a'), idOf('c')];
  const recovered = snapshotOf(
    accountOf({ admin: idOf('n'), devices, removed }),
  );
  assert.deepEqual(
    diffSnapshots(before, recovered).map((event) => event.type),
    ['recovered', 'removed', 'removed'],
  );
  assert.deepEqual(diffSnapshots(before, { ...handed, userId: 'x' }), []);
});

test('a storage device keeps its profile and manages nothing', async () => {
  const { buildDevicesModel } = await view();
  const files = {
    state: 'no-access',
    settings: {
      profile: 'lightweight',
      mode: 'on-demand',
      selected: { kinds: [] },
      publish: { recordings: false },
      limits: { total: 0 },
    },
  };
  const storage = buildDevicesModel(inputOf('c', { files }));
  assert.equal(storage.profile.current.id, 'storage');
  assert.deepEqual(storage.profile.choices, []);
  assert.equal(storage.can.administer, false);
});

test('a removed device sees that it left the account', async () => {
  const { buildDevicesModel } = await view();
  const base = inputOf('b');
  const strangers = base.membership.devices.filter(
    (device) => device.deviceId !== idOf('b'),
  );
  const membership = { ...base.membership, devices: strangers };
  const left = buildDevicesModel({ ...base, membership });
  assert.equal(left.status, 'revoked');
  const upstream = { state: 'closed', code: 'revoked' };
  assert.equal(buildDevicesModel({ ...base, upstream }).status, 'revoked');
});

test('recovery is suggested to a lone full device until put off', async () => {
  const lib = await view();
  const { buildDevicesModel, needsRecovery, reminderOf, putOff } = lib;
  const alone = accountOf({ devices: [deviceOf('a', 'full', 1)] });
  const model = buildDevicesModel({ ...inputOf(), membership: alone });
  const fresh = reminderOf(null);
  assert.equal(needsRecovery(model, fresh, 0), false);
  const started = reminderOf({ started: true });
  assert.equal(needsRecovery(model, started, 0), true);
  const day = 24 * 60 * 60 * 1000;
  const later = putOff(started, 0);
  assert.equal(needsRecovery(model, later, 6 * day), false);
  assert.equal(needsRecovery(model, later, 7 * day), true);
  const third = putOff(putOff(later, 7 * day), 14 * day);
  assert.equal(needsRecovery(model, third, 100 * day), false);
  const two = buildDevicesModel(inputOf());
  assert.equal(needsRecovery(two, started, 0), false);
  const registered = { ...alone, recovery: { registered: true } };
  const safe = buildDevicesModel({ ...inputOf(), membership: registered });
  assert.equal(needsRecovery(safe, started, 0), false);
});
