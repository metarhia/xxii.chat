'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');
const fakes = require('./fixtures/multi-device/op-store.js');
const kit = require('./fixtures/multi-device/peers-kit.js');

const { INTERACTIVE, same, setup, idOf, link, write } = kit;
const { viewOf, agree } = kit;

const snapshots = () => import('../application/static/personal-snapshot.js');

const fill = async (device, count) => {
  for (let i = 0; i < count; i++) {
    await write(device, `n${i}`, `note ${i} `.repeat(3));
  }
};

const readOnlyPerms = ['read-personal', 'store-ciphertext'];

test('a device certifies a snapshot that binds ops and state', async () => {
  const ctx = await setup(['a', 'b']);
  const { a } = ctx;
  await ctx.boot('a');
  await fill(a, 12);
  const store = a.running.active().store;
  const made = await store.snapshot();
  assert.equal(made.count, 12);
  assert.ok(made.parts >= 1);
  const info = store.snapshotInfo();
  assert.equal(info.count, 12);
  assert.equal(info.covered, store.journal().count);
  const { verifySnapshot, coverageOf } = await snapshots();
  const texts = [];
  for (let i = 0; i < info.parts; i++) texts.push(store.snapshotText(i).text);
  const active = a.running.active();
  const members = () => a.store;
  const context = {
    resolve: async () => members(),
    keyring: active.keyring,
    local: { userId: ctx.alice.userId, deviceId: idOf(ctx, 'a') },
    validate: async () => true,
    certified: () => false,
  };
  const scope = store.scope;
  const verified = await verifySnapshot({
    texts,
    context,
    scope,
    userId: ctx.alice.userId,
  });
  assert.equal(verified.ops.length, 12);
  assert.equal(verified.deltas.length, 12);
  const journal = await store.serve(0, 128);
  assert.deepEqual(await coverageOf(verified, journal.items), []);
  const forged = JSON.parse(journal.items[0]);
  forged.ct = forged.ct.slice(0, -1) + (forged.ct.endsWith('A') ? 'B' : 'A');
  const bad = await coverageOf(verified, [JSON.stringify(forged)]);
  assert.equal(bad.length, 1);
});

test('tampered and uncertified snapshots are rejected', async () => {
  const ctx = await setup(['a', 'b']);
  const { lib, alice, a } = ctx;
  await ctx.boot('a');
  await fill(a, 5);
  const store = a.running.active().store;
  await store.snapshot();
  const info = store.snapshotInfo();
  const texts = [];
  for (let i = 0; i < info.parts; i++) texts.push(store.snapshotText(i).text);
  const flip = (text) => {
    const record = JSON.parse(text);
    record.ct = record.ct.slice(0, -1) + (record.ct.endsWith('A') ? 'B' : 'A');
    return JSON.stringify(record);
  };
  const b = await build.createDevice(lib, alice, 'b');
  b.timers = fakes.createTimers();
  ctx.hub.byId.set(idOf(ctx, 'b'), b);
  ctx.devices.b = b;
  await ctx.boot('b');
  await b.running.active().keys.accept(
    ctx.a.running
      .active()
      .queue.list(10)
      .map((item, seq) => ({
        seq,
        text: item.text,
      })),
  );
  const target = b.running.active().store;
  const refused = async (list, code) => {
    await assert.rejects(target.importSnapshot(list), { code });
    assert.equal(target.stats().applied, 0);
  };
  await refused([flip(texts[0]), ...texts.slice(1)], 'snapshot/refused');
  await refused([texts[0], flip(texts[1])], 'snapshot/refused');
  await refused(texts.slice(0, 1), 'snapshot/shape');
  await refused([texts[1], texts[0]], 'snapshot/scope');
  await refused([], 'snapshot/shape');
  assert.equal(JSON.parse(await viewOf(b)).length, 0);
  const done = await target.importSnapshot(texts);
  assert.equal(done.adopted, 5);
  assert.equal(JSON.parse(await viewOf(b)).length, 5);
});

test('a certifier without write access is not accepted', async () => {
  const ctx = await setup(['a', 'b']);
  const { lib, alice, a } = ctx;
  await ctx.boot('a');
  await fill(a, 3);
  await alice.setPerms('b', readOnlyPerms);
  await build.learn(lib, a);
  await a.running.membershipChanged();
  const store = a.running.active().store;
  const { createSnapshot } = await snapshots();
  const b = ctx.devices.b;
  const ring = a.running.active().keyring;
  const ref = ring.latest(store.scope, alice.userId);
  const state = (await alice.store.status()).state;
  let n = 0;
  const made = await createSnapshot({
    scope: store.scope,
    state,
    deviceId: idOf(ctx, 'b'),
    signPrivate: b.keys ? b.keys.signPrivate : b.entry.keys.signPrivate,
    keyring: ring,
    ref,
    ctr: async () => ++n,
    ops: [],
    deltas: [],
    covered: 0,
  });
  await assert.rejects(store.importSnapshot(made.texts), {
    code: 'snapshot/refused',
    reason: 'op/denied',
  });
});

test('a joining device starts from a snapshot or by replay', async () => {
  const ctx = await setup(['a', 'b', 'c']);
  const { a, b, c, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b', { initialSync: 'snapshot' });
  await ctx.boot('c');
  await fill(a, 20);
  await a.running.active().store.snapshot();
  await write(a, 'late', 'after the snapshot');
  await link(ctx, 'a', 'b');
  await link(ctx, 'a', 'c');
  assert.ok(await same(hub, agree(ctx, ['a', 'b', 'c'], 21)));
  const frames = hub.frames
    .filter(
      (item) => item.to === idOf(ctx, 'a') || item.from === idOf(ctx, 'a'),
    )
    .map((item) => ({ ...JSON.parse(item.text), to: item.to }));
  const snaps = frames.filter((item) => item.t === 'snap');
  assert.ok(snaps.length >= 1);
  const toB = frames.filter((i) => i.t === 'batch' && i.to === idOf(ctx, 'b'));
  const sizeB = toB.reduce((total, item) => total + item.items.length, 0);
  assert.ok(sizeB < 21, `${sizeB}`);
  const toC = frames.filter((i) => i.t === 'batch' && i.to === idOf(ctx, 'c'));
  const sizeC = toC.reduce((total, item) => total + item.items.length, 0);
  assert.ok(sizeC >= 21);
  assert.equal(await viewOf(b), await viewOf(c));
  assert.ok(b.running.active().store.stats().applied >= 21);
});

test('compaction needs a snapshot and keeps tombstones', async () => {
  const ctx = await setup(['a', 'b']);
  const { a } = ctx;
  await ctx.boot('a');
  await fill(a, 70);
  const store = a.running.active().store;
  await assert.rejects(store.compact(), { code: 'snapshot/none' });
  const before = store.stats().entries;
  await store.snapshot();
  const done = await store.compact();
  assert.equal(done.horizon, 64);
  assert.equal(store.journal().horizon, 64);
  assert.equal(store.stats().entries, before);
  const page = await store.serve(0, 10);
  assert.equal(page.from, 64);
  assert.equal(JSON.parse(await viewOf(a)).length, 70);
});

test('a device behind the horizon resnapshots from a peer', async () => {
  const ctx = await setup(['a', 'b']);
  const { a, b, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b');
  await fill(a, 70);
  const store = a.running.active().store;
  await store.snapshot();
  await store.compact();
  await write(a, 'tail', 'after compaction');
  await link(ctx, 'a', 'b');
  assert.ok(await same(hub, agree(ctx, ['a', 'b'], 71)));
  const frames = hub.frames.map((item) => JSON.parse(item.text));
  assert.ok(frames.some((item) => item.t === 'behind'));
  assert.ok(frames.some((item) => item.t === 'snap'));
  assert.equal(b.running.active().peers.state()[0].behind, 0);
});

test('a peer that lost its snapshot leaves the device behind', async () => {
  const ctx = await setup(['a', 'b']);
  const { a, b, hub } = ctx;
  await ctx.boot('a');
  await ctx.boot('b');
  await fill(a, 66);
  const store = a.running.active().store;
  await store.snapshot();
  await store.compact();
  store.snapshotText = () => null;
  await link(ctx, 'a', 'b');
  const peers = () => b.running.active().peers.state();
  assert.ok(await same(hub, () => peers()[0].last === 'peer/none'));
  assert.equal(peers()[0].behind, 64);
  assert.equal(JSON.parse(await viewOf(b)).length, 0);
});

test('a server that compacted past the cursor needs a resnapshot', async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'snap-server');
  await alice.admit('b', INTERACTIVE);
  const members = await build.copyStore(lib, alice);
  const server = fakes.createOpStore(lib, alice, members);
  const b = await build.createDevice(lib, alice, 'b');
  b.transport = server.transportFor(b);
  b.timers = fakes.createTimers();
  server.horizon = 5;
  b.running = b.service({
    transport: b.transport,
    timers: b.timers,
    now: () => b.timers.clock.now,
  });
  await b.running.start();
  await fakes.settle();
  await b.running.active().sync.kick();
  const state = b.running.active().sync.state();
  assert.equal(state.state, 'blocked');
  assert.equal(state.code, 'sync/resnapshot');
});
