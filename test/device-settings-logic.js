'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const NOW = 1700000005000;

const replicaOf = (size = Infinity) => {
  const items = new Map();
  return {
    state: () => ({ state: 'ready' }),
    isPending: async () => false,
    kick: () => {},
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
      mutate: async ({ target, fields, gone }) => {
        if (gone) items.delete(target);
        else items.set(target, { ...items.get(target), ...fields });
        return { state: 'committed' };
      },
    },
  };
};

const memoryBackend = () => {
  const rows = [];
  return {
    load: async () => rows.map((row) => ({ ...row })),
    put: async (seq, event) => {
      rows[seq - 1] = { ...event };
    },
  };
};

const nodeOf = (lib, user) => {
  const texts = user.texts();
  const periods = user.periods();
  const read = async (after) => {
    const events = texts.map((text, i) => {
      const period = periods[i];
      return { seq: i + 1, period, text };
    });
    const head = await lib.list.eventIdOf(texts.at(-1));
    const record = { seq: texts.length, head };
    return { record, events: events.slice(after) };
  };
  const append = async (given) => {
    const state = await lib.list.replay(texts, periods);
    await lib.list.replay(given, [], state);
    for (const text of given) {
      texts.push(text);
      periods.push(periods.at(-1) + 1);
    }
    return { head: await lib.list.eventIdOf(texts.at(-1)) };
  };
  const state = () => lib.list.replay(texts, periods);
  return { read, append, state, texts };
};

const setup = async (size) => {
  const lib = await build.load();
  const { openAccountStore } = await import(`${STATIC}account-store.js`);
  const { createAccountWriter } = await import(`${STATIC}account-writer.js`);
  const settings = await import(`${STATIC}device-settings-service.js`);
  const alice = await build.createUser(lib, 'dst');
  await alice.add('b');
  await alice.add('c');
  await alice.add('s', 'storage');
  const node = nodeOf(lib, alice);
  const personal = replicaOf(size);
  const serviceOf = async (label) => {
    const device = alice.devices[label];
    const { userId } = alice;
    const store = await openAccountStore({ backend: memoryBackend(), userId });
    await store.found(node.texts[0]);
    const keys = {
      deviceId: device.deviceId,
      signPrivate: device.keys.signPrivate,
      encPrivate: device.keys.encKeys.privateKey,
      encPublic: device.keys.encKeys.publicKey,
    };
    const identity = {
      api: {
        identity: async () => ({ userId, deviceId: device.deviceId }),
      },
      use: async (task) => task(keys),
      useAccount: async (task) => {
        await store.pull(node.read);
        return task(store);
      },
    };
    const append = async (texts) => {
      const done = await node.append(texts);
      await store.pull(node.read);
      return done;
    };
    const writer = createAccountWriter({ identity, append });
    const now = () => NOW;
    const service = settings.createDeviceSettings({
      identity,
      personal,
      writer,
      now,
    });
    return { ...service, writer };
  };
  const ids = (label) => alice.devices[label].deviceId;
  return { lib, alice, node, serviceOf, ids, personal };
};

test('a label is stored per device and never changes identity', async () => {
  const { node, serviceOf, ids } = await setup();
  const { api } = await serviceOf('a');
  const before = node.texts.length;
  await api.rename({ deviceId: ids('b'), name: '  Kitchen tablet ' });
  const found = await api.overview();
  assert.equal(found.labels[ids('b')], 'Kitchen tablet');
  assert.equal(node.texts.length, before);
  await api.rename({ deviceId: ids('b'), name: '' });
  assert.deepEqual((await api.overview()).labels, {});
  const long = { deviceId: ids('b'), name: 'x'.repeat(33) };
  await assert.rejects(api.rename(long), { code: 'device/name' });
  const unknown = { deviceId: 'f'.repeat(64), name: 'Z' };
  await assert.rejects(api.rename(unknown), { code: 'device/unknown' });
  const bad = { deviceId: 'zz', name: 'Z' };
  await assert.rejects(api.rename(bad), { code: 'device/id' });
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

test('recovery is registered from a package and rehearsed', async () => {
  const { node, serviceOf } = await setup();
  const admin = await serviceOf('a');
  const member = await serviceOf('b');
  const first = await admin.api.recoveryPrepare();
  assert.match(first.package, /^XXII-RC1-/);
  const none = await admin.api.recoveryVerify({ package: first.package });
  assert.equal(none.isValid, false);
  assert.equal(none.registered, false);
  const early = member.api.recoveryRegister({ package: first.package });
  await assert.rejects(early, { code: 'admin/not-admin' });
  const before = node.texts.length;
  const done = await admin.api.recoveryRegister({ package: first.package });
  assert.equal(done.fingerprint, first.fingerprint);
  assert.equal(node.texts.length, before + 1);
  const good = await member.api.recoveryVerify({ package: first.package });
  assert.equal(good.isValid, true);
  const other = await admin.api.recoveryPrepare();
  const bad = await admin.api.recoveryVerify({ package: other.package });
  assert.equal(bad.isValid, false);
  assert.equal(node.texts.length, before + 1);
  const short = admin.api.recoveryVerify({ package: 'XXII-RC1-A' });
  await assert.rejects(short, { code: 'package/length' });
});

test('administration moves only after the target accepts', async () => {
  const { node, serviceOf, ids } = await setup();
  const admin = await serviceOf('a');
  const target = await serviceOf('b');
  const offer = await admin.api.transferPropose({ to: ids('b') });
  const { outgoing } = (await admin.api.overview()).transfer;
  assert.equal(outgoing.phase, 'proposed');
  assert.equal(outgoing.to, ids('b'));
  const seen = (await target.api.overview()).transfer.incoming;
  assert.deepEqual(seen, { transfer: offer.transfer, from: ids('a') });
  assert.deepEqual(await admin.api.transferComplete(), { phase: 'proposed' });
  assert.equal((await node.state()).admin, ids('a'));
  await target.api.transferAccept({ transfer: offer.transfer });
  const accepted = (await admin.api.overview()).transfer;
  assert.equal(accepted.outgoing.phase, 'accepted');
  assert.equal(accepted.incoming, null);
  const done = await admin.api.transferComplete();
  assert.equal(done.phase, 'settled');
  assert.equal((await node.state()).admin, ids('b'));
  const after = (await admin.api.overview()).transfer;
  assert.deepEqual(after, { outgoing: null, incoming: null });
  assert.deepEqual(await admin.api.transferComplete(), { phase: 'idle' });
});

test('a transfer needs a full target and can be cancelled', async () => {
  const { serviceOf, ids } = await setup();
  const admin = await serviceOf('a');
  const member = await serviceOf('b');
  const unknown = admin.api.transferPropose({ to: 'f'.repeat(64) });
  await assert.rejects(unknown, { code: 'transfer/inactive' });
  const storage = admin.api.transferPropose({ to: ids('s') });
  await assert.rejects(storage, { code: 'transfer/kind' });
  const foreign = member.api.transferPropose({ to: ids('c') });
  await assert.rejects(foreign, { code: 'admin/not-admin' });
  await admin.api.transferPropose({ to: ids('c') });
  await admin.api.transferPropose({ to: ids('b') });
  const { outgoing } = (await admin.api.overview()).transfer;
  assert.equal(outgoing.to, ids('b'));
  await admin.api.transferCancel();
  const after = (await admin.api.overview()).transfer;
  assert.deepEqual(after, { outgoing: null, incoming: null });
});

test('an offer from another device than the admin is stale', async () => {
  const { serviceOf, ids, personal } = await setup();
  const target = await serviceOf('b');
  const offer = { userId: '', from: ids('c'), to: ids('b') };
  const { putOps } = await import(`${STATIC}personal-merge.js`);
  const fields = { offer: JSON.stringify(offer) };
  const [op] = putOps('admin-transfers', 'forged', fields);
  await personal.api.mutate(op);
  assert.equal((await target.api.overview()).transfer.incoming, null);
  const accept = target.api.transferAccept({ transfer: 'forged' });
  await assert.rejects(accept, { code: 'transfer/stale' });
});

test('a leaving device asks the manager to remove it', async () => {
  const { serviceOf, ids } = await setup();
  const manager = await serviceOf('a');
  const leaver = await serviceOf('b');
  const done = await leaver.api.leave();
  assert.equal(done.requested, true);
  assert.equal(done.delivered, true);
  const seen = await manager.api.overview();
  const leaving = seen.leaves.map((item) => item.deviceId);
  assert.deepEqual(leaving, [ids('b')]);
  assert.equal(seen.leaves[0].time, NOW);
  assert.deepEqual((await leaver.api.overview()).leaves, []);
  await assert.rejects(manager.api.leave(), { code: 'leave/admin' });
  await manager.writer.remove({ deviceId: ids('b') });
  assert.deepEqual((await manager.api.overview()).leaves, []);
});

test('a forged leave request is ignored by the manager', async () => {
  const { alice, serviceOf, ids, personal } = await setup();
  const manager = await serviceOf('a');
  const { createLeave } = await import(`${STATIC}leave-request.js`);
  const forged = await createLeave({
    userId: alice.userId,
    deviceId: ids('b'),
    signPrivate: alice.devices.c.keys.signPrivate,
  });
  const { putOps } = await import(`${STATIC}personal-merge.js`);
  const [op] = putOps('leave-requests', ids('b'), { request: forged });
  await personal.api.mutate(op);
  assert.deepEqual((await manager.api.overview()).leaves, []);
});
