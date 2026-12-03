'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const TIME = build.created + 100;

const setup = async () => {
  const lib = await build.addStore(await build.load());
  await build.addTransfer(lib);
  const chain = await build.chain(lib);
  const { transfer } = lib;
  const { a, b } = chain.w.devices;
  const feedAll = async (store) => {
    for (const text of chain.events.slice(0, 2)) await store.submit(text);
  };
  const open = async (backend) => {
    const store = await lib.store.openStore({ backend });
    return store;
  };
  const fresh = async () => {
    const backend = lib.store.createMemoryBackend();
    const genesis = chain.w.genesis.text;
    await lib.store.initStore({ backend, genesis });
    const store = await open(backend);
    await feedAll(store);
    return { backend, store };
  };
  return { lib, transfer, a, b, fresh, open, ...chain };
};

const TRANSFER_ID = 'AAAAAAAAAAAAAAAAAAAAAA';

const drive = async (ctx, left, right) => {
  const { transfer, a, b } = ctx;
  for (let i = 0; i < 12; i++) {
    const status = await left.status();
    const { pending } = status;
    if (pending === null) {
      if (status.state.admin === b.deviceId) return;
      await transfer.startTransfer({
        store: left,
        deviceId: a.deviceId,
        to: b.deviceId,
        transfer: TRANSFER_ID,
      });
    } else if (pending.phase === 'proposed') {
      const other = await right.status();
      const acceptance = await transfer.acceptOffer({
        state: other.state,
        offer: pending.offer,
        deviceId: b.deviceId,
        signPrivate: b.keys.signPrivate,
      });
      await transfer.recordAcceptance({ store: left, acceptance });
    } else if (pending.phase === 'accepted') {
      await transfer.commitTransfer({
        store: left,
        deviceId: a.deviceId,
        signPrivate: a.keys.signPrivate,
        time: TIME,
      });
    } else {
      await right.submit(pending.event);
      const { eventId } = pending;
      await transfer.settleTransfer({ store: left, eventId });
    }
  }
  throw new Error('transfer did not settle');
};

const transferLines = (backend) =>
  backend.data
    .get('log')
    .split('\n')
    .filter((line) => line.includes('"action":"transfer-admin"'));

test('transfer runs offer, acceptance, commit and settlement', async () => {
  const ctx = await setup();
  const { transfer, a, b, lib } = ctx;
  const left = await ctx.fresh();
  const right = await ctx.fresh();
  const offer = await transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  assert.equal(offer.from, a.deviceId);
  assert.equal(offer.prev, (await left.store.status()).head);
  const midway = await left.store.status();
  assert.equal(midway.pending.phase, 'proposed');
  const again = transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
  });
  assert.equal(await errorOf(again), 'transfer/pending');
  const acceptance = await transfer.acceptOffer({
    state: (await right.store.status()).state,
    offer,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  await transfer.recordAcceptance({ store: left.store, acceptance });
  assert.equal((await left.store.status()).pending.phase, 'accepted');
  const done = await transfer.commitTransfer({
    store: left.store,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
    time: TIME,
  });
  const after = await left.store.status();
  assert.equal(after.state.admin, b.deviceId);
  assert.equal(after.relinquished, true);
  assert.equal(after.mutable, false);
  assert.equal(after.pending.phase, 'committed');
  const received = await right.store.submit(done.text);
  assert.equal(received.status, 'accepted');
  assert.equal(received.state.admin, b.deviceId);
  await transfer.settleTransfer({ store: left.store, eventId: done.eventId });
  const settled = await left.store.status();
  assert.equal(settled.pending, null);
  assert.equal(settled.mutable, true);
  const old = lib.membership.createRevoke({
    state: settled.state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: ctx.w.devices.c.deviceId,
    reason: 'lost',
  });
  assert.equal(await errorOf(old), 'event/issuer');
  const neu = await lib.membership.createRevoke({
    state: settled.state,
    issuer: b.deviceId,
    signPrivate: b.keys.signPrivate,
    device: ctx.w.devices.c.deviceId,
    reason: 'retired',
  });
  assert.equal(neu.state.admin, b.deviceId);
});

test('commit persists relinquished state before the log', async () => {
  const ctx = await setup();
  const { transfer, a, b, lib } = ctx;
  const left = await ctx.fresh();
  const right = await ctx.fresh();
  const wrapped = build.faulty(left.backend);
  const store = await lib.store.openStore({ backend: wrapped.backend });
  const offer = await transfer.startTransfer({
    store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  const acceptance = await transfer.acceptOffer({
    state: (await right.store.status()).state,
    offer,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  await transfer.recordAcceptance({ store, acceptance });
  wrapped.control.failAt = wrapped.control.writes + 2;
  const commit = transfer.commitTransfer({
    store,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
    time: TIME,
  });
  assert.equal(await errorOf(commit), 'injected failure');
  const record = JSON.parse(left.backend.data.get('pending'));
  assert.equal(record.phase, 'committed');
  assert.equal(transferLines(left.backend).length, 0);
  const restarted = await ctx.open(left.backend);
  const status = await restarted.status();
  assert.equal(status.state.admin, b.deviceId);
  assert.equal(status.relinquished, true);
  assert.equal(transferLines(left.backend).length, 1);
  assert.equal(transferLines(left.backend)[0], record.event);
  const other = restarted.submit(ctx.events[2], { local: true });
  assert.equal(await errorOf(other), 'store/relinquished');
});

test('a crash at every write retransmits one identical event', async () => {
  const ctx = await setup();
  const { lib, a, b } = ctx;
  const reference = await ctx.fresh();
  const peer = await ctx.fresh();
  await drive(ctx, reference.store, peer.store);
  const [expected] = transferLines(reference.backend);
  assert.ok(expected);
  assert.equal((await peer.store.status()).state.admin, b.deviceId);
  for (let failAt = 1; failAt <= 6; failAt++) {
    for (const after of [false, true]) {
      const label = `${failAt} ${after}`;
      const left = await ctx.fresh();
      const right = await ctx.fresh();
      const wrapped = build.faulty(left.backend);
      const first = await lib.store.openStore({ backend: wrapped.backend });
      Object.assign(wrapped.control, { failAt, after });
      await drive(ctx, first, right.store).catch(() => null);
      assert.ok(wrapped.control.failed, label);
      const restarted = await ctx.open(left.backend);
      await drive(ctx, restarted, right.store);
      const lines = transferLines(left.backend);
      assert.deepEqual(lines, [expected], label);
      assert.deepEqual(transferLines(right.backend), [expected], label);
      const status = await restarted.status();
      assert.equal(status.state.admin, b.deviceId, label);
      assert.equal(status.state.usedTransfers.size, 1, label);
      assert.equal(status.pending, null, label);
      assert.equal(status.conflict, null, label);
    }
  }
  assert.ok(a);
});

test('an interrupted commit is resumed with the same event', async () => {
  const ctx = await setup();
  const { transfer, a, b, lib } = ctx;
  const left = await ctx.fresh();
  const right = await ctx.fresh();
  const wrapped = build.faulty(left.backend);
  const store = await lib.store.openStore({ backend: wrapped.backend });
  const offer = await transfer.startTransfer({
    store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  const acceptance = await transfer.acceptOffer({
    state: (await right.store.status()).state,
    offer,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  await transfer.recordAcceptance({ store, acceptance });
  wrapped.control.failAt = wrapped.control.writes + 3;
  const input = {
    store,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
    time: TIME,
  };
  assert.equal(
    await errorOf(transfer.commitTransfer(input)),
    'injected failure',
  );
  const reopened = await ctx.open(left.backend);
  const resumed = await transfer.resumeTransfer(reopened);
  assert.equal(resumed.phase, 'committed');
  assert.equal(transferLines(left.backend)[0], resumed.text);
  const once = await transfer.resumeTransfer(reopened);
  assert.deepEqual(once, resumed);
  const again = transfer.commitTransfer({ ...input, store: reopened });
  assert.equal(await errorOf(again), 'transfer/committed');
  const restart = transfer.startTransfer({
    store: reopened,
    deviceId: a.deviceId,
    to: ctx.w.devices.c.deviceId,
  });
  assert.equal(await errorOf(restart), 'transfer/pending');
  assert.equal(transferLines(left.backend).length, 1);
  const delivered = await right.store.submit(resumed.text);
  assert.equal(delivered.status, 'accepted');
  const redelivered = await right.store.submit(resumed.text);
  assert.equal(redelivered.status, 'duplicate');
});

test('the target never creates a successor on its own', async () => {
  const ctx = await setup();
  const { lib, b } = ctx;
  const right = await ctx.fresh();
  const left = await ctx.fresh();
  await drive(ctx, left.store, right.store);
  const before = (await right.store.status()).count;
  const status = await right.store.resume();
  assert.equal(status.count, before);
  assert.equal(status.pending, null);
  const history = await right.store.historyTo(status.head);
  assert.equal(history.length, status.seq);
  assert.ok(lib && b);
});

test('stale, forged or misdirected acceptances are refused', async () => {
  const ctx = await setup();
  const { transfer, a, b, lib } = ctx;
  const c = ctx.w.devices.c;
  const left = await ctx.fresh();
  const offer = await transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  const state = (await left.store.status()).state;
  const wrongTarget = transfer.acceptOffer({
    state,
    offer,
    deviceId: c.deviceId,
    signPrivate: c.keys.signPrivate,
  });
  assert.equal(await errorOf(wrongTarget), 'transfer/to');
  const forged = {
    transfer: offer.transfer,
    accept: await lib.membership.signAccept(a.keys.signPrivate, offer),
  };
  const bad = transfer.recordAcceptance({
    store: left.store,
    acceptance: forged,
  });
  assert.equal(await errorOf(bad), 'transfer/pop');
  const unknown = { transfer: 'BBBBBBBBBBBBBBBBBBBBBB', accept: forged.accept };
  const other = transfer.recordAcceptance({
    store: left.store,
    acceptance: unknown,
  });
  assert.equal(await errorOf(other), 'transfer/other');
  const accept = await lib.membership.signAccept(b.keys.signPrivate, offer);
  const moved = await ctx.lib.membership.createCheckpoint({
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    scope: 'personal',
    epoch: 0,
    count: 1,
    root: '00'.repeat(32),
    time: TIME,
  });
  await left.store.submit(moved.text);
  const late = transfer.recordAcceptance({
    store: left.store,
    acceptance: { transfer: offer.transfer, accept },
  });
  assert.equal(await errorOf(late), 'transfer/head-moved');
  assert.equal((await left.store.status()).pending, null);
  const stateNow = (await left.store.status()).state;
  const stale = transfer.acceptOffer({
    state: stateNow,
    offer,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  assert.equal(await errorOf(stale), 'transfer/position');
});

test('a head that moved after acceptance discards the transfer', async () => {
  const ctx = await setup();
  const { transfer, a, b, lib } = ctx;
  const left = await ctx.fresh();
  const right = await ctx.fresh();
  const offer = await transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  const acceptance = await transfer.acceptOffer({
    state: (await right.store.status()).state,
    offer,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  await transfer.recordAcceptance({ store: left.store, acceptance });
  const state = (await left.store.status()).state;
  const raced = await lib.membership.createCheckpoint({
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    scope: 'personal',
    epoch: 0,
    count: 1,
    root: '00'.repeat(32),
    time: TIME,
  });
  const guard = await left.store.submit(raced.text);
  assert.equal(guard.status, 'accepted');
  const commit = transfer.commitTransfer({
    store: left.store,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
    time: TIME,
  });
  assert.equal(await errorOf(commit), 'transfer/head-moved');
  assert.equal((await left.store.status()).pending, null);
  assert.equal(transferLines(left.backend).length, 0);
});

test('transfer needs the admin, an active target and no conflict', async () => {
  const ctx = await setup();
  const { transfer, a, b, lib } = ctx;
  const left = await ctx.fresh();
  const notAdmin = transfer.startTransfer({
    store: left.store,
    deviceId: b.deviceId,
    to: a.deviceId,
  });
  assert.equal(await errorOf(notAdmin), 'transfer/not-admin');
  const stranger = transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: ctx.w.devices.n.deviceId,
  });
  assert.equal(await errorOf(stranger), 'transfer/inactive');
  const self = transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: a.deviceId,
  });
  assert.equal(await errorOf(self), 'transfer/self');
  const state = (await left.store.status()).state;
  const c = ctx.w.devices.c;
  const common = {
    state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: c.deviceId,
    time: TIME,
  };
  const { membership } = lib;
  const one = await membership.createPermissions({
    ...common,
    perms: ['relay', 'send-message'],
  });
  const two = await membership.createPermissions({
    ...common,
    perms: ['receive-call', 'relay'],
  });
  await left.store.submit(one.text);
  await left.store.submit(two.text);
  const blocked = transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
  });
  assert.equal(await errorOf(blocked), 'transfer/blocked');
});

test('cancel works before commit and never after', async () => {
  const ctx = await setup();
  const { transfer, a, b } = ctx;
  const left = await ctx.fresh();
  const right = await ctx.fresh();
  await transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  await transfer.cancelTransfer(left.store);
  assert.equal((await left.store.status()).pending, null);
  await transfer.cancelTransfer(left.store);
  await drive(ctx, left.store, right.store);
  const status = await left.store.status();
  assert.equal(status.state.admin, b.deviceId);
  assert.equal(status.state.usedTransfers.size, 1);
  const replayed = transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  assert.equal(await errorOf(replayed), 'transfer/not-admin');
});

test('a committed transfer cannot be cancelled', async () => {
  const ctx = await setup();
  const { transfer, a, b } = ctx;
  const left = await ctx.fresh();
  const right = await ctx.fresh();
  const offer = await transfer.startTransfer({
    store: left.store,
    deviceId: a.deviceId,
    to: b.deviceId,
    transfer: TRANSFER_ID,
  });
  const acceptance = await transfer.acceptOffer({
    state: (await right.store.status()).state,
    offer,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  await transfer.recordAcceptance({ store: left.store, acceptance });
  await transfer.commitTransfer({
    store: left.store,
    deviceId: a.deviceId,
    signPrivate: a.keys.signPrivate,
    time: TIME,
  });
  assert.equal(
    await errorOf(transfer.cancelTransfer(left.store)),
    'transfer/committed',
  );
  const settle = transfer.settleTransfer({
    store: left.store,
    eventId: '1'.repeat(64),
  });
  assert.equal(await errorOf(settle), 'transfer/other');
});
