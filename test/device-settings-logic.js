'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');

const load = () => import('../application/static/device-settings-service.js');

const PERMS = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const replicaOf = (size = Infinity) => {
  const items = new Map();
  return {
    state: () => ({ state: 'ready' }),
    active: () => null,
    api: {
      query: async ({ entity, after = '0' }) => {
        const start = Number(after);
        const found = [...items]
          .filter(([id]) => id.startsWith(`${entity}:`))
          .map(([id, value]) => ({ id, value }));
        const end = start + size;
        const next = end < found.length ? String(end) : null;
        return { items: found.slice(start, end), next };
      },
      mutate: async ({ target, fields }) => {
        items.set(target, { ...items.get(target), ...fields });
        return { state: 'committed' };
      },
    },
  };
};

const setup = async (size) => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'dst');
  await alice.admit('b', PERMS);
  await alice.admit('c', PERMS);
  const personal = replicaOf(size);
  const changes = [];
  const serviceOf = async (label) => {
    const device = alice.devices[label];
    const identity = {
      api: {
        identity: async () => ({
          userId: alice.userId,
          deviceId: device.deviceId,
        }),
      },
      use: async (task) => task({ signPrivate: device.keys.signPrivate }),
      useMembership: async (task) => task(alice.store),
    };
    const { createDeviceSettings } = await load();
    return createDeviceSettings({
      identity,
      personal,
      onChanged: async () => void changes.push(label),
      now: () => build.created + 5000,
    });
  };
  const ids = (label) => alice.devices[label].deviceId;
  return { alice, serviceOf, ids, changes, personal };
};

test('a label is stored per device and never changes identity', async () => {
  const { alice, serviceOf, ids } = await setup();
  const { api } = await serviceOf('a');
  const before = await alice.store.status();
  await api.rename({ deviceId: ids('b'), name: '  Kitchen tablet ' });
  const found = await api.overview();
  assert.equal(found.labels[ids('b')], 'Kitchen tablet');
  const after = await alice.store.status();
  assert.equal(after.head, before.head);
  await api.rename({ deviceId: ids('b'), name: '' });
  assert.deepEqual((await api.overview()).labels, {});
  await assert.rejects(
    api.rename({ deviceId: ids('b'), name: 'x'.repeat(33) }),
    {
      code: 'device/name',
    },
  );
  await assert.rejects(api.rename({ deviceId: 'f'.repeat(64), name: 'Z' }), {
    code: 'device/unknown',
  });
  await assert.rejects(api.rename({ deviceId: 'zz', name: 'Z' }), {
    code: 'device/id',
  });
});

test('labels are read from every page of the replica', async () => {
  const { serviceOf, ids } = await setup(1);
  const { api } = await serviceOf('a');
  await api.rename({ deviceId: ids('b'), name: 'Kitchen' });
  await api.rename({ deviceId: ids('c'), name: 'Office' });
  const { labels } = await api.overview();
  assert.equal(labels[ids('b')], 'Kitchen');
  assert.equal(labels[ids('c')], 'Office');
});

test('the admin changes a preset and reductions rotate keys', async () => {
  const { alice, serviceOf, ids, changes } = await setup();
  const admin = await serviceOf('a');
  const { epoch } = (await alice.store.status()).state;
  const done = await admin.api.permissions({
    deviceId: ids('b'),
    preset: 'storage',
  });
  assert.equal(done.status, 'accepted');
  assert.equal(done.rotated, true);
  const { state } = await alice.store.status();
  assert.deepEqual(state.devices.get(ids('b')).perms, ['store-ciphertext']);
  assert.equal(state.epoch, epoch + 1);
  assert.deepEqual(changes, ['a']);
  const raise = await admin.api.permissions({
    deviceId: ids('b'),
    preset: 'interactive',
  });
  assert.equal(raise.rotated, false);
});

test('permission changes are admin only and narrow', async () => {
  const { serviceOf, ids } = await setup();
  const admin = await serviceOf('a');
  const member = await serviceOf('b');
  const args = { deviceId: ids('c'), preset: 'relay' };
  await assert.rejects(member.api.permissions(args), {
    code: 'admin/not-admin',
  });
  await assert.rejects(
    admin.api.permissions({ deviceId: ids('a'), preset: 'relay' }),
    { code: 'device/admin' },
  );
  await assert.rejects(
    admin.api.permissions({ deviceId: ids('c'), preset: 'personal-server' }),
    { code: 'device/preset' },
  );
});

test('recovery is registered from a package and rehearsed', async () => {
  const { alice, serviceOf } = await setup();
  const admin = await serviceOf('a');
  const member = await serviceOf('b');
  const first = await admin.api.recoveryPrepare();
  assert.match(first.package, /^XXII-RC1-/);
  const none = await admin.api.recoveryVerify({ package: first.package });
  assert.equal(none.isValid, false);
  assert.equal(none.registered, false);
  await assert.rejects(
    member.api.recoveryRegister({ package: first.package }),
    {
      code: 'admin/not-admin',
    },
  );
  const head = (await alice.store.status()).head;
  assert.equal((await alice.store.status()).state.recovery, null);
  const done = await admin.api.recoveryRegister({ package: first.package });
  assert.equal(done.fingerprint, first.fingerprint);
  const registered = await alice.store.status();
  assert.notEqual(registered.head, head);
  const good = await admin.api.recoveryVerify({ package: first.package });
  assert.equal(good.isValid, true);
  const other = await admin.api.recoveryPrepare();
  const bad = await admin.api.recoveryVerify({ package: other.package });
  assert.equal(bad.isValid, false);
  assert.equal((await alice.store.status()).head, registered.head);
  await assert.rejects(admin.api.recoveryVerify({ package: 'XXII-RC1-A' }), {
    code: 'package/length',
  });
});

test('administration moves only after the target accepts', async () => {
  const { alice, serviceOf, ids } = await setup();
  const admin = await serviceOf('a');
  const target = await serviceOf('b');
  const offer = await admin.api.transferPropose({ to: ids('b') });
  assert.equal(
    (await admin.api.overview()).transfer.outgoing.phase,
    'proposed',
  );
  const seen = (await target.api.overview()).transfer.incoming;
  assert.equal(seen.transfer, offer.transfer);
  assert.deepEqual(await admin.api.transferComplete(), { phase: 'proposed' });
  assert.equal((await alice.store.status()).state.admin, ids('a'));
  await target.api.transferAccept({ transfer: offer.transfer });
  const done = await admin.api.transferComplete();
  assert.equal(done.phase, 'settled');
  const { state, pending } = await alice.store.status();
  assert.equal(state.admin, ids('b'));
  assert.equal(pending, null);
});

test('a transfer can be cancelled and needs an active target', async () => {
  const { alice, serviceOf, ids } = await setup();
  const admin = await serviceOf('a');
  await assert.rejects(admin.api.transferPropose({ to: 'f'.repeat(64) }), {
    code: 'transfer/inactive',
  });
  await admin.api.transferPropose({ to: ids('c') });
  await admin.api.transferCancel();
  assert.equal((await alice.store.status()).pending, null);
});

test('a leaving device asks the manager to revoke it', async () => {
  const { alice, serviceOf, ids } = await setup();
  const manager = await serviceOf('a');
  const leaver = await serviceOf('b');
  const done = await leaver.api.leave();
  assert.equal(done.requested, true);
  assert.equal(done.delivered, false);
  const seen = await manager.api.overview();
  assert.deepEqual(
    seen.leaves.map((item) => item.deviceId),
    [ids('b')],
  );
  assert.equal(seen.leaves[0].time, build.created + 5000);
  assert.deepEqual((await leaver.api.overview()).leaves, []);
  await assert.rejects(manager.api.leave(), { code: 'leave/admin' });
  const { createDeviceAdmin } =
    await import('../application/static/device-admin.js');
  const admin = createDeviceAdmin({
    identity: {
      api: { identity: async () => ({ deviceId: ids('a') }) },
      use: async (task) =>
        task({ signPrivate: alice.devices.a.keys.signPrivate }),
      useMembership: async (task) => task(alice.store),
    },
  });
  await admin.revoke({ deviceId: ids('b'), reason: 'retired' });
  assert.deepEqual((await manager.api.overview()).leaves, []);
});

test('a forged or stale leave request is ignored by the manager', async () => {
  const { alice, serviceOf, ids, personal } = await setup();
  const manager = await serviceOf('a');
  const { createLeave } =
    await import('../application/static/leave-request.js');
  const { head } = await alice.store.status();
  const forged = await createLeave({
    userId: alice.userId,
    deviceId: ids('b'),
    head,
    signPrivate: alice.devices.c.keys.signPrivate,
  });
  const { putOps } = await import('../application/static/personal-merge.js');
  const [op] = putOps('leave-requests', ids('b'), { request: forged });
  await personal.api.mutate(op);
  assert.deepEqual((await manager.api.overview()).leaves, []);
});
