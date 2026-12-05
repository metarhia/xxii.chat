'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');

const view = () => import('../application/static/devices-view.js');
const events = () => import('../application/static/devices-events.js');
const members = () => import('../application/static/membership-view.js');

const PERMS = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const storageOf = () => {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
  };
};

const setup = async (label = 'a') => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'dvw');
  await alice.admit('b', PERMS);
  await alice.admit('c', ['store-ciphertext'], 'none', 'server');
  const { viewOf } = await members();
  const snapshot = async () => viewOf(await alice.store.status());
  const input = async (extra = {}) => {
    const device = alice.devices[label];
    const found = await snapshot();
    const membership = { state: 'ready', code: '', ...found };
    const identity = {
      userId: alice.userId,
      deviceId: device.deviceId,
      fingerprints: { user: ['AAAA BBBB', 'CCCC DDDD'], device: [] },
      enrolled: null,
    };
    const personal = { state: 'ready', sync: { state: 'idle', at: 5 } };
    return { identity, membership, personal, ...extra };
  };
  return { alice, input, snapshot };
};

test('the model lists this device, the admin and the others', async () => {
  const { buildDevicesModel } = await view();
  const { alice, input } = await setup();
  const model = buildDevicesModel(await input());
  assert.equal(model.status, 'ready');
  assert.equal(model.devices.length, 3);
  assert.equal(model.devices[0].isThis, true);
  assert.equal(model.devices[0].isAdmin, true);
  assert.equal(model.admin.deviceId, alice.devices.a.deviceId);
  assert.deepEqual(
    model.devices.map((row) => row.presetLabel),
    ['Interactive', 'Interactive', 'Storage'],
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

test('only the admin gets actions, not on itself', async () => {
  const { buildDevicesModel } = await view();
  const { alice, input } = await setup();
  const admin = buildDevicesModel(await input());
  const [self, second, third] = admin.devices;
  assert.deepEqual(self.actions.revoke, false);
  assert.equal(second.actions.revoke, true);
  assert.equal(second.actions.permissions, true);
  assert.equal(second.actions.transfer, true);
  assert.equal(third.actions.transfer, false);
  assert.equal(admin.can.unlink, false);
  const member = await setup('b');
  const model = buildDevicesModel(await member.input());
  assert.equal(model.can.administer, false);
  assert.ok(model.devices.every((row) => !row.actions.revoke));
  assert.equal(model.can.unlink, true);
  assert.equal(model.recovery.canSetup, false);
  assert.ok(alice);
});

test('a conflict freezes actions and is explained', async () => {
  const { buildDevicesModel } = await view();
  const { input } = await setup();
  const base = await input();
  const conflict = { kind: 'fork', at: 'x', gen: 0, events: [], tips: [] };
  const membership = { ...base.membership, conflict, mutable: false };
  const model = buildDevicesModel({ ...base, membership });
  assert.equal(model.conflict.kind, 'fork');
  assert.match(model.conflict.text, /recover/);
  assert.ok(model.devices.every((row) => !row.actions.revoke));
  assert.equal(model.can.administer, false);
});

test('labels replace names and presence is not sync', async () => {
  const { buildDevicesModel } = await view();
  const { alice, input } = await setup();
  const id = alice.devices.b.deviceId;
  const overview = {
    labels: { [id]: 'Tablet' },
    reachable: [id],
    peers: [],
  };
  const model = buildDevicesModel(await input({ overview }));
  const row = model.devices.find((it) => it.deviceId === id);
  assert.equal(row.label, 'Tablet');
  assert.equal(row.isRenamed, true);
  assert.equal(row.isLinked, true);
  assert.equal(row.lastSync, 0);
  assert.equal(model.sync.text, 'Last round finished without errors');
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

test('permission and revoke texts state the limits', async () => {
  const lib = await view();
  const lines = lib.permissionsImpact(PERMS, 'storage');
  assert.ok(lines.some((line) => line.includes('cannot be recalled')));
  assert.equal(lib.permissionsImpact(['relay'], 'storage').length, 1);
  const revoke = lib.revokeLines('Phone').join(' ');
  assert.match(revoke, /nothing is wiped remotely/);
  assert.match(lib.UNLINK_LINES.join(' '), /revoke this device with one click/);
});

test('membership changes become events once', async () => {
  const { advance, loadSeen, saveSeen } = await events();
  const { alice, snapshot } = await setup();
  const storage = storageOf();
  let seen = loadSeen(storage);
  const first = advance(seen, await snapshot(), 1);
  assert.deepEqual(first.fresh, []);
  seen = first.seen;
  saveSeen(storage, seen);
  const again = advance(loadSeen(storage), await snapshot(), 2);
  assert.deepEqual(again.fresh, []);
  await alice.admit('d', PERMS);
  const added = advance(seen, await snapshot(), 3);
  assert.deepEqual(
    added.fresh.map((event) => event.type),
    ['admitted'],
  );
  assert.match(added.fresh[0].text, /was added/);
  seen = added.seen;
  await alice.revoke('b');
  const revoked = advance(seen, await snapshot(), 4, {});
  assert.deepEqual(
    revoked.fresh.map((event) => event.type),
    ['revoked'],
  );
  assert.equal(revoked.seen.events.length, 2);
});

test('permissions, administration and recovery are reported', async () => {
  const { diffSnapshots, snapshotOf } = await events();
  const { alice, snapshot } = await setup();
  const before = snapshotOf(await snapshot());
  const after = JSON.parse(JSON.stringify(before));
  const second = alice.devices.b.deviceId;
  after.devices[second].perms = 'store-ciphertext';
  after.devices[second].preset = 'storage';
  after.admin = second;
  const found = diffSnapshots(before, after);
  assert.deepEqual(
    found.map((event) => event.type),
    ['permissions', 'admin'],
  );
  after.gen = 1;
  const kinds = diffSnapshots(before, after).map((event) => event.type);
  assert.deepEqual(kinds, ['recovered', 'permissions']);
  assert.deepEqual(diffSnapshots(before, { ...after, userId: 'x' }), []);
});

test('local profiles cannot widen the signed device role', async () => {
  const { buildDevicesModel } = await view();
  const { input } = await setup('c');
  const storage = buildDevicesModel(
    await input({
      files: {
        state: 'no-access',
        settings: {
          profile: 'lightweight',
          mode: 'on-demand',
          selected: { kinds: [] },
          publish: { recordings: false },
          limits: { total: 0 },
        },
      },
    }),
  );
  assert.equal(storage.profile.current.id, 'storage');
  assert.deepEqual(storage.profile.choices, []);
  assert.equal(storage.can.administer, false);
  assert.deepEqual(storage.devices[0].perms, ['store-ciphertext']);
});

test('a revoked device sees that it left the account', async () => {
  const { buildDevicesModel } = await view();
  const { input } = await setup('b');
  const base = await input();
  const strangers = base.membership.devices.filter(
    (device) => device.deviceId !== base.identity.deviceId,
  );
  const membership = { ...base.membership, devices: strangers };
  const left = buildDevicesModel({ ...base, membership });
  assert.equal(left.status, 'revoked');
  const sync = { state: 'blocked', code: 'auth/revoked', at: 1 };
  const blocked = buildDevicesModel({
    ...base,
    personal: { state: 'ready', sync },
  });
  assert.equal(blocked.status, 'revoked');
});

test('a revoked upstream marks the device removed', async () => {
  const { buildDevicesModel } = await view();
  const { input } = await setup('b');
  const upstream = { state: 'closed', code: 'revoked' };
  const model = buildDevicesModel(await input({ upstream }));
  assert.equal(model.status, 'revoked');
});
