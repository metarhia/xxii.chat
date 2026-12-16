'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');

const { INTERACTIVE } = build;

const boot = async (device) => {
  device.running = device.service();
  await device.running.start();
  return device.running;
};

const itemsFor = (from, to) => {
  const mine = from.running
    .active()
    .queue.list(1000)
    .filter((item) => item.recipient === to.entry.deviceId);
  return mine.map((item) => ({ seq: item.id, text: item.text }));
};

const chainOf = (ctx, device) => {
  const scope = ctx.lib.scopes.personalScope(ctx.alice.userId);
  return device.running.active().keyring.chain(scope, ctx.alice.userId);
};

const drop = async (device) => {
  const { queue } = device.running.active();
  await queue.done(queue.list(1000).map((item) => item.id));
};

const setup = async (extra = {}) => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const a = await build.createDevice(lib, alice, 'a');
  const b = await build.createDevice(lib, alice, 'b', extra.b);
  const s = await build.createDevice(lib, alice, 's');
  return { lib, alice, a, b, s };
};

test('the first device creates the personal key, others wait', async () => {
  const ctx = await setup();
  await boot(ctx.a);
  await boot(ctx.b);
  assert.equal(chainOf(ctx, ctx.a).length, 1);
  assert.equal(chainOf(ctx, ctx.b).length, 0);
  const state = await ctx.a.running.api.state();
  assert.deepEqual(state.keys, { keys: 1, epoch: 0 });
  assert.equal(state.queued, 1);
  const forB = itemsFor(ctx.a, ctx.b);
  assert.equal(forB.length, 1);
  assert.equal(itemsFor(ctx.a, ctx.s).length, 0);
  const results = await ctx.b.running.active().keys.accept(forB);
  assert.equal(results[0].status, 'accepted');
  const again = await ctx.b.running.active().keys.accept(forB);
  assert.equal(again[0].status, 'duplicate');
  const echo = await ctx.b.running.active().keys.refresh(true);
  assert.equal(echo.envelopes, 0);
  assert.equal(echo.rotated, null);
  assert.equal(chainOf(ctx, ctx.b).length, 1);
});

test('a storage device is never planned and keeps no replica', async () => {
  const ctx = await setup();
  await boot(ctx.a);
  const state = await boot(ctx.s).then((service) => service.api.state());
  assert.equal(state.state, 'no-access');
  assert.equal(itemsFor(ctx.a, ctx.s).length, 0);
  assert.deepEqual(
    (await ctx.s.storage.query({ entity: 'scope-key' })).items,
    [],
  );
});

test('admission hands out keys by the history policy', async () => {
  const ctx = await setup();
  const { lib, alice, a } = ctx;
  await boot(a);
  await alice.admit('c', INTERACTIVE, 'full');
  await alice.admit('n', INTERACTIVE, 'none');
  await build.learn(lib, a);
  const result = await a.running.membershipChanged();
  assert.equal(result.rotated.reason, 'history');
  const c = await build.createDevice(lib, alice, 'c');
  const n = await build.createDevice(lib, alice, 'n');
  await boot(c);
  await boot(n);
  const forC = itemsFor(a, c);
  const forN = itemsFor(a, n);
  assert.equal(forC.length, 2);
  assert.equal(forN.length, 1);
  await c.running.active().keys.accept(forC);
  await n.running.active().keys.accept(forN);
  const mine = chainOf(ctx, a);
  assert.equal(chainOf(ctx, c).length, mine.length);
  const joined = chainOf(ctx, n);
  assert.deepEqual(
    joined.map((ref) => ref.keyId),
    [mine.at(-1).keyId],
  );
  const again = await a.running.membershipChanged();
  assert.equal(again.envelopes, 0);
});

test('revocation rotates and the revoked device gets nothing new', async () => {
  const ctx = await setup();
  const { lib, alice, a, b } = ctx;
  await boot(a);
  await boot(b);
  await b.running.active().keys.accept(itemsFor(a, b));
  await drop(a);
  await alice.admit('c', INTERACTIVE, 'full');
  await alice.revoke('b');
  await build.learn(lib, a);
  const result = await a.running.membershipChanged();
  assert.equal(result.rotated.reason, 'basis');
  const queued = a.running.active().queue.list(100);
  assert.ok(queued.length > 0);
  assert.ok(queued.every((item) => item.recipient !== b.entry.deviceId));
  assert.equal(chainOf(ctx, a).length, 2);
  const newest = chainOf(ctx, a).at(-1);
  const scope = lib.scopes.personalScope(alice.userId);
  const sender = {
    deviceId: a.entry.deviceId,
    signPrivate: a.runtime.signPrivate,
    state: await alice.state(),
  };
  const refused = lib.envelopes.createEnvelope({
    keyring: a.running.active().keyring,
    ref: newest,
    sender,
    recipient: { deviceId: b.entry.deviceId, state: sender.state },
  });
  await assert.rejects(refused, { code: 'envelope/recipient' });
  assert.ok(scope.startsWith('personal:'));
});

test('reduced permissions rotate the key as well', async () => {
  const ctx = await setup();
  const { lib, alice, a, b } = ctx;
  await boot(a);
  await boot(b);
  await drop(a);
  await alice.setPerms('b', ['store-ciphertext']);
  await build.learn(lib, a);
  const result = await a.running.membershipChanged();
  assert.equal(result.rotated.reason, 'basis');
  assert.equal(chainOf(ctx, a).length, 2);
  const mine = a.running.active().queue.list(100);
  assert.ok(mine.every((item) => item.recipient !== b.entry.deviceId));
});

test('a membership conflict stops rotation and distribution', async () => {
  const ctx = await setup();
  const { alice, a, b } = ctx;
  await boot(a);
  await drop(a);
  await alice.revoke('b');
  await build.learn(ctx.lib, a);
  const real = a.store;
  a.store = {
    ...real,
    status: async () => {
      const status = await real.status();
      return { ...status, distribution: false };
    },
  };
  const result = await a.running.membershipChanged();
  assert.equal(result.rotated, null);
  assert.equal(result.envelopes, 0);
  assert.equal(chainOf(ctx, a).length, 1);
  a.store = real;
  const after = await a.running.membershipChanged();
  assert.equal(after.rotated.reason, 'basis');
  void b;
});

test('envelopes for a head this device has not seen wait', async () => {
  const ctx = await setup();
  const { lib, alice, a } = ctx;
  await boot(a);
  await alice.admit('c', INTERACTIVE, 'full');
  const { head } = await alice.status();
  const known = (await alice.store.historyTo(head)).length;
  await alice.admit('d', INTERACTIVE, 'full');
  await build.learn(lib, a);
  await a.running.membershipChanged();
  const c = await build.createDevice(lib, alice, 'c', { known });
  await boot(c);
  const results = await c.running.active().keys.accept(itemsFor(a, c));
  assert.ok(results.length > 0);
  assert.ok(results.every((item) => item.status === 'deferred'));
  assert.equal(chainOf(ctx, c).length, 0);
  await build.learn(lib, c);
  const done = await c.running.active().keys.accept(itemsFor(a, c));
  assert.ok(done.every((item) => item.status === 'accepted'));
  assert.equal(chainOf(ctx, c).length, 1);
});

test('a crash while queueing envelopes loses no grant', async () => {
  const ctx = await setup();
  const { a, b } = ctx;
  const { recordFaults } = require('./fixtures/multi-device/storage.js');
  const faults = recordFaults(
    a.storage,
    (method, [id]) => method === 'set' && id.endsWith(',"envelopes"]'),
  );
  faults.arm(0);
  await boot(a);
  faults.disarm();
  assert.ok(a.reports.length > 0);
  assert.equal(chainOf(ctx, a).length, 1);
  assert.equal(a.running.active().queue.size(), 0);
  const result = await a.running.membershipChanged();
  assert.equal(result.envelopes, 1);
  assert.equal(chainOf(ctx, a).length, 1);
  assert.equal(itemsFor(a, b).length, 1);
  await a.running.active().keys.refresh(true);
  assert.equal(itemsFor(a, b).length, 1);
});

test('queued envelopes survive a restart', async () => {
  const ctx = await setup();
  const { a, b } = ctx;
  await boot(a);
  assert.equal(itemsFor(a, b).length, 1);
  await a.running.stop();
  await boot(a);
  assert.equal(itemsFor(a, b).length, 1);
  assert.equal(chainOf(ctx, a).length, 1);
});
