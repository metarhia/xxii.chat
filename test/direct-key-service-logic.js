'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const load = async () => {
  const lib = await build.load();
  lib.dks = await import('../application/static/direct-key-service.js');
  return lib;
};

const refreshStore = async (store, user) => {
  const { head } = await user.store.status();
  await store.submitChain(await user.store.historyTo(head));
};

const setup = async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'dks-alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const bob = await build.createUser(lib, 'dks-bob');
  await bob.admit('c', INTERACTIVE);
  const eve = await build.createUser(lib, 'dks-eve');
  const scope = lib.direct.directScopeOf(alice.userId, bob.userId);
  const ctx = { lib, alice, bob, eve, scope, devices: new Map() };
  ctx.device = async (user, label, peer, starter = false) => {
    const own = await build.copyStore(lib, user);
    const other = await build.copyStore(lib, peer);
    const entry = user.devices[label];
    const items = [];
    const device = {
      user,
      peer,
      label,
      own,
      other,
      items,
      entry,
      ring: lib.keyring.createKeyring(),
      queue: {
        add: async (list) => void items.push(...list),
        list: () => items,
      },
    };
    device.keys = lib.dks.createDirectKeys({
      scope,
      userId: user.userId,
      deviceId: entry.deviceId,
      runtime: { deviceId: entry.deviceId, ...entry.keys },
      keyring: device.ring,
      members: async () => own,
      peerMembers: async () => other,
      queue: device.queue,
      isStarter: () => starter,
    });
    ctx.devices.set(entry.deviceId, device);
    return device;
  };
  return ctx;
};

const deliver = async (ctx, from) => {
  const results = [];
  const items = from.items.splice(0, from.items.length);
  for (const item of items) {
    const target = ctx.devices.get(item.recipient);
    if (target === undefined) continue;
    const seq = results.length;
    const [done] = await target.keys.accept([{ seq, text: item.text }]);
    results.push({ to: item.recipient, ...done });
  }
  return results;
};

test('the starter creates its chain and shares it widely', async () => {
  const ctx = await setup();
  const a = await ctx.device(ctx.alice, 'a', ctx.bob, true);
  const b = await ctx.device(ctx.alice, 'b', ctx.bob);
  const s = await ctx.device(ctx.alice, 's', ctx.bob);
  const x = await ctx.device(ctx.bob, 'a', ctx.alice);
  const c = await ctx.device(ctx.bob, 'c', ctx.alice);
  const quiet = await b.keys.refresh();
  assert.equal(quiet.rotated, null);
  assert.equal(quiet.envelopes, 0);
  const made = await a.keys.refresh();
  assert.equal(made.rotated.reason, 'none');
  const targets = a.items.map((item) => item.recipient).sort();
  const expected = [
    ctx.alice.devices.b.deviceId,
    ctx.bob.devices.a.deviceId,
    ctx.bob.devices.c.deviceId,
  ].sort();
  assert.deepEqual(targets, expected);
  assert.ok(!targets.includes(s.entry.deviceId));
  const results = await deliver(ctx, a);
  assert.ok(results.every((item) => item.status === 'accepted'));
  for (const device of [b, x, c]) {
    assert.equal(device.keys.state().keys, 1);
    const ref = device.ring.latest(ctx.scope, ctx.alice.userId);
    assert.equal(ref.owner, ctx.alice.userId);
  }
  assert.equal(s.keys.state().keys, 0);
  assert.equal(x.keys.latest(), null);
  const again = await a.keys.refresh();
  assert.equal(again.envelopes, 0);
});

test('each user keeps its own sender chain and the admin relays', async () => {
  const ctx = await setup();
  const a = await ctx.device(ctx.alice, 'a', ctx.bob, true);
  const b = await ctx.device(ctx.alice, 'b', ctx.bob);
  const x = await ctx.device(ctx.bob, 'a', ctx.alice, true);
  const c = await ctx.device(ctx.bob, 'c', ctx.alice);
  await a.keys.refresh();
  await deliver(ctx, a);
  await x.keys.refresh();
  const targets = x.items.map((item) => item.recipient);
  assert.ok(targets.includes(ctx.alice.devices.a.deviceId));
  assert.ok(targets.includes(ctx.alice.devices.b.deviceId));
  assert.ok(targets.includes(ctx.bob.devices.c.deviceId));
  await deliver(ctx, x);
  const mine = ctx.scope;
  for (const device of [a, b]) {
    assert.ok(device.ring.latest(mine, ctx.bob.userId));
    assert.ok(device.ring.latest(mine, ctx.alice.userId));
  }
  assert.notEqual(
    a.ring.latest(mine, ctx.alice.userId).keyId,
    a.ring.latest(mine, ctx.bob.userId).keyId,
  );
  assert.equal(c.keys.state().keys, 2);
  const none = await b.keys.refresh();
  assert.equal(none.rotated, null);
  assert.equal(none.envelopes, 0);
});

test('an unrelated user and a foreign scope get nothing', async () => {
  const ctx = await setup();
  const a = await ctx.device(ctx.alice, 'a', ctx.bob, true);
  await ctx.device(ctx.bob, 'a', ctx.alice);
  await a.keys.refresh();
  const item = a.items[0];
  const text = item.text;
  await assert.rejects(ctx.device(ctx.eve, 'a', ctx.alice), {
    code: 'direct/participant',
  });
  const other = ctx.lib.direct.directScopeOf(ctx.alice.userId, ctx.eve.userId);
  const lost = await ctx.device(ctx.alice, 'b', ctx.bob);
  const strange = ctx.lib.dks.createDirectKeys({
    scope: other,
    userId: ctx.alice.userId,
    deviceId: lost.entry.deviceId,
    runtime: { deviceId: lost.entry.deviceId, ...lost.entry.keys },
    keyring: ctx.lib.keyring.createKeyring(),
    members: async () => lost.own,
    peerMembers: async () => lost.other,
    queue: lost.queue,
  });
  const [wrong] = await strange.accept([{ seq: 1, text }]);
  assert.equal(wrong.status, 'rejected');
  assert.equal(wrong.code, 'envelope/scope');
});

test('revoking a peer device rotates the chain without it', async () => {
  const ctx = await setup();
  const a = await ctx.device(ctx.alice, 'a', ctx.bob, true);
  const b = await ctx.device(ctx.alice, 'b', ctx.bob);
  const x = await ctx.device(ctx.bob, 'a', ctx.alice);
  const c = await ctx.device(ctx.bob, 'c', ctx.alice);
  await a.keys.refresh();
  await deliver(ctx, a);
  const first = a.ring.latest(ctx.scope, ctx.alice.userId);
  await ctx.bob.revoke('c');
  const quiet = await a.keys.refresh();
  assert.equal(quiet.rotated, null);
  await refreshStore(a.other, ctx.bob);
  await refreshStore(x.own, ctx.bob);
  const turned = await a.keys.refresh();
  assert.equal(turned.rotated.reason, 'basis');
  const second = a.ring.latest(ctx.scope, ctx.alice.userId);
  assert.notEqual(second.keyId, first.keyId);
  const targets = a.items.map((item) => item.recipient);
  assert.ok(targets.includes(ctx.alice.devices.b.deviceId));
  assert.ok(targets.includes(ctx.bob.devices.a.deviceId));
  assert.ok(!targets.includes(ctx.bob.devices.c.deviceId));
  await deliver(ctx, a);
  assert.equal(b.ring.latest(ctx.scope, ctx.alice.userId).keyId, second.keyId);
  assert.equal(x.ring.latest(ctx.scope, ctx.alice.userId).keyId, second.keyId);
  assert.equal(c.ring.latest(ctx.scope, ctx.alice.userId).keyId, first.keyId);
});

test('a newly admitted device receives both chains', async () => {
  const ctx = await setup();
  const a = await ctx.device(ctx.alice, 'a', ctx.bob, true);
  const x = await ctx.device(ctx.bob, 'a', ctx.alice, true);
  await a.keys.refresh();
  await deliver(ctx, a);
  await x.keys.refresh();
  await deliver(ctx, x);
  await ctx.alice.admit('n', INTERACTIVE);
  await refreshStore(a.own, ctx.alice);
  await refreshStore(x.other, ctx.alice);
  const fresh = await ctx.device(ctx.alice, 'n', ctx.bob);
  assert.equal(fresh.keys.state().keys, 0);
  await a.keys.refresh();
  await x.keys.refresh();
  const results = await deliver(ctx, a);
  const more = await deliver(ctx, x);
  results.push(...more);
  const mine = results.filter((item) => item.to === fresh.entry.deviceId);
  assert.ok(mine.length >= 2);
  assert.equal(fresh.keys.state().keys, 2);
});
