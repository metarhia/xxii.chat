'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const text = (value) => new TextEncoder().encode(value);
const plain = (bytes) => new TextDecoder().decode(bytes);

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const bob = await build.createUser(lib, 'bob');
  await bob.admit('c', INTERACTIVE);
  const scope = lib.direct.directScopeOf(alice.userId, bob.userId);
  const resolve = build.resolverOf(alice, bob);
  const users = { alice, bob };
  const rings = new Map();
  const ringOf = (user, label) => {
    const key = `${user.tag}-${label}`;
    if (!rings.has(key)) rings.set(key, lib.keyring.createKeyring());
    return rings.get(key);
  };
  return {
    lib,
    alice,
    bob,
    scope,
    resolve,
    users,
    ringOf,
    counters: new Map(),
  };
};

const deliver = async (ctx, user, envelopes) => {
  const results = [];
  for (const item of envelopes) {
    const label = Object.entries(user.devices).find(
      ([, d]) => d.deviceId === item.recipient,
    )?.[0];
    if (label === undefined) continue;
    results.push(
      await ctx.lib.direct.acceptDirect({
        text: item.text,
        local: build.localOf(user, label),
        resolve: ctx.resolve,
        keyring: ctx.ringOf(user, label),
      }),
    );
  }
  return results;
};

const share = async (ctx, user, peer, label, extra = {}) => {
  const sender = await build.senderOf(user, label);
  const result = await ctx.lib.direct.distributeDirect({
    scope: ctx.scope,
    own: sender.state,
    peer: await peer.state(),
    keyring: ctx.ringOf(user, label),
    sender,
    ...extra,
  });
  const all = [...result.issued.envelopes, ...result.relayed.envelopes];
  await deliver(ctx, user, all);
  await deliver(ctx, peer, all);
  return result;
};

const seal = async (ctx, user, label, body) => {
  const { lib, counters } = ctx;
  const device = user.devices[label];
  const id = `${user.tag}-${label}`;
  const ctr = (counters.get(id) ?? 0) + 1;
  counters.set(id, ctr);
  return lib.operations.sealOperation({
    keyring: ctx.ringOf(user, label),
    scope: ctx.scope,
    state: await user.state(),
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    type: 'message',
    plaintext: text(body),
    ctr,
  });
};

const open = (ctx, user, label, sealed, extra = {}) =>
  ctx.lib.operations.openOperation({
    text: sealed.text ?? sealed,
    resolve: ctx.resolve,
    keyring: ctx.ringOf(user, label),
    validate: () => true,
    local: { userId: user.userId, deviceId: user.devices[label].deviceId },
    ...extra,
  });

const bootstrap = async (ctx) => {
  const { alice, bob } = ctx;
  await share(ctx, alice, bob, 'a');
  await share(ctx, bob, alice, 'a');
};

test('each user owns a chain and both users read both chains', async () => {
  const ctx = await setup();
  const { alice, bob, scope } = ctx;
  const sender = await build.senderOf(alice, 'a');
  const first = await ctx.lib.direct.distributeDirect({
    scope,
    own: sender.state,
    peer: await bob.state(),
    keyring: ctx.ringOf(alice, 'a'),
    sender,
  });
  const targets = first.issued.envelopes.map((e) => e.recipient).sort();
  const expected = [alice.devices.b, bob.devices.a, bob.devices.c]
    .map((d) => d.deviceId)
    .sort();
  assert.deepEqual(targets, expected);
  assert.equal(first.issued.rotated.reason, 'none');
  assert.deepEqual(first.relayed.envelopes, []);
  await deliver(ctx, alice, first.issued.envelopes);
  await deliver(ctx, bob, first.issued.envelopes);
  await share(ctx, bob, alice, 'a');
  const hello = await seal(ctx, alice, 'b', 'hello bob');
  const reply = await seal(ctx, bob, 'c', 'hello alice');
  for (const [user, label] of [
    [bob, 'a'],
    [bob, 'c'],
    [alice, 'a'],
    [alice, 'b'],
  ]) {
    const one = await open(ctx, user, label, hello);
    assert.equal(plain(one.plaintext), 'hello bob');
    const two = await open(ctx, user, label, reply);
    assert.equal(plain(two.plaintext), 'hello alice');
  }
  const chains = ctx.ringOf(bob, 'c').chain(scope, alice.userId);
  assert.equal(chains.length, 1);
  assert.equal(ctx.ringOf(bob, 'c').chain(scope, bob.userId).length, 1);
});

test('a storage device of either user never gets a key', async () => {
  const ctx = await setup();
  const { alice, bob, scope } = ctx;
  await bootstrap(ctx);
  const sealed = await seal(ctx, bob, 'a', 'private');
  const result = await open(ctx, alice, 's', sealed);
  assert.equal(result.code, 'op/no-access');
  const empty = ctx.lib.keyring.createKeyring();
  const blind = await open(ctx, alice, 's', sealed, { keyring: empty });
  assert.equal(blind.code, 'op/no-access');
  assert.equal(ctx.ringOf(alice, 's').size(), 0);
  const create = ctx.lib.envelopes.createEnvelope({
    keyring: ctx.ringOf(alice, 'a'),
    ref: ctx.ringOf(alice, 'a').latest(scope, alice.userId),
    sender: await build.senderOf(alice, 'a'),
    recipient: {
      deviceId: alice.devices.s.deviceId,
      state: await alice.state(),
    },
  });
  await assert.rejects(create, { code: 'envelope/recipient-denied' });
});

test('concurrent epoch updates converge', async () => {
  const ctx = await setup();
  const { lib, alice, bob, scope } = ctx;
  await bootstrap(ctx);
  const rotate = async (user, peer, label) => {
    const sender = await build.senderOf(user, label);
    return lib.direct.distributeDirect({
      scope,
      own: sender.state,
      peer: await peer.state(),
      keyring: ctx.ringOf(user, label),
      sender,
      explicit: true,
    });
  };
  const x = await rotate(alice, bob, 'a');
  const y = await rotate(alice, bob, 'b');
  const z = await rotate(bob, alice, 'a');
  for (const result of [x, y, z]) {
    assert.equal(result.issued.rotated.ref.epoch, 1);
  }
  assert.notEqual(x.issued.rotated.ref.keyId, y.issued.rotated.ref.keyId);
  for (const result of [x, y, z]) {
    const all = [...result.issued.envelopes, ...result.relayed.envelopes];
    await deliver(ctx, alice, all);
    await deliver(ctx, bob, all);
  }
  const devices = [
    [alice, 'a'],
    [alice, 'b'],
    [bob, 'a'],
    [bob, 'c'],
  ];
  const seen = new Set();
  for (const [user, label] of devices) {
    const ring = ctx.ringOf(user, label);
    const found = lib.direct.reconcile(ring, scope, alice.userId);
    assert.equal(found.concurrent.length, 2);
    seen.add(found.active.keyId);
    assert.equal(ring.chain(scope, bob.userId).length, 2);
  }
  assert.equal(seen.size, 1);
  const fromA = await seal(ctx, alice, 'a', 'from a');
  const fromB = await seal(ctx, alice, 'b', 'from b');
  const fromBob = await seal(ctx, bob, 'c', 'from bob');
  for (const [user, label] of devices) {
    for (const item of [fromA, fromB, fromBob]) {
      assert.equal((await open(ctx, user, label, item)).ok, true);
    }
  }
  assert.equal(fromA.header.keyEpoch, 1);
});

test('a revoked device of the peer gets no later key', async () => {
  const ctx = await setup();
  const { lib, alice, bob, scope } = ctx;
  await bootstrap(ctx);
  const before = await seal(ctx, alice, 'a', 'before');
  await bob.revoke('c');
  const own = await alice.state();
  const peer = await bob.state();
  const plan = lib.direct.planDirect({
    scope,
    own,
    peer,
    keyring: ctx.ringOf(alice, 'a'),
    self: alice.devices.a.deviceId,
  });
  assert.equal(plan.issue.rotate.reason, 'basis');
  const kept = lib.direct.planDirect({
    scope,
    own,
    peer: await bob.state(),
    keyring: ctx.ringOf(alice, 'a'),
    self: alice.devices.a.deviceId,
    distribution: false,
  });
  assert.deepEqual(kept.issue, { rotate: null, grants: [] });
  const result = await share(ctx, alice, bob, 'a');
  const targets = result.issued.envelopes.map((e) => e.recipient);
  assert.equal(targets.includes(bob.devices.c.deviceId), false);
  assert.equal(targets.includes(bob.devices.a.deviceId), true);
  const after = await seal(ctx, alice, 'a', 'after');
  const gone = await open(ctx, bob, 'c', after);
  assert.equal(gone.code, 'op/no-access');
  const stale = await open(ctx, bob, 'c', after, { local: undefined });
  assert.equal(stale.code, 'op/no-key');
  assert.equal((await open(ctx, bob, 'a', after)).ok, true);
  const created = lib.envelopes.createEnvelope({
    keyring: ctx.ringOf(alice, 'a'),
    ref: ctx.ringOf(alice, 'a').latest(scope, alice.userId),
    sender: await build.senderOf(alice, 'a'),
    recipient: { deviceId: bob.devices.c.deviceId, state: peer },
  });
  await assert.rejects(created, { code: 'envelope/recipient' });
  const held = await open(ctx, bob, 'a', before);
  assert.equal(plain(held.plaintext), 'before');
});

test('a user revoking a device makes the peer rotate too', async () => {
  const ctx = await setup();
  const { alice, bob, scope } = ctx;
  await bootstrap(ctx);
  await alice.revoke('b');
  const result = await share(ctx, bob, alice, 'a');
  assert.equal(result.issued.rotated.reason, 'basis');
  assert.equal(result.issued.rotated.ref.epoch, 1);
  const targets = result.issued.envelopes.map((e) => e.recipient);
  assert.equal(targets.includes(alice.devices.b.deviceId), false);
  const mine = await share(ctx, alice, bob, 'a');
  assert.equal(mine.issued.rotated.ref.epoch, 1);
  const sealed = await seal(ctx, bob, 'a', 'after');
  assert.equal((await open(ctx, alice, 'a', sealed)).ok, true);
  assert.equal(ctx.ringOf(alice, 'b').latest(scope, bob.userId).epoch, 0);
});

test('a new device receives history from its own user devices', async () => {
  const ctx = await setup();
  const { alice, bob } = ctx;
  await bootstrap(ctx);
  const old = await seal(ctx, alice, 'a', 'old message');
  const own = await seal(ctx, bob, 'a', 'bob old');
  const fresh = await bob.admit('d', INTERACTIVE, 'full');
  const early = await open(ctx, bob, 'd', old);
  assert.equal(early.code, 'op/no-key');
  const result = await share(ctx, bob, alice, 'a');
  const relayed = result.relayed.envelopes.map((e) => e.recipient);
  assert.deepEqual(relayed, [fresh.deviceId]);
  const mine = result.issued.envelopes.map((e) => e.recipient);
  assert.deepEqual(mine, [fresh.deviceId]);
  assert.equal(
    plain((await open(ctx, bob, 'd', old)).plaintext),
    'old message',
  );
  assert.equal(plain((await open(ctx, bob, 'd', own)).plaintext), 'bob old');
  const again = await share(ctx, bob, alice, 'a');
  assert.deepEqual(again.relayed.envelopes, []);
  assert.deepEqual(again.issued.envelopes, []);
});

test('unrelated users and forged relations are refused', async () => {
  const ctx = await setup();
  const { lib, alice, bob, scope } = ctx;
  await bootstrap(ctx);
  const carol = await build.createUser(lib, 'carol');
  const resolve = build.resolverOf(alice, bob, carol);
  const own = await carol.state();
  const ring = lib.keyring.createKeyring();
  const wrong = lib.direct.distributeDirect({
    scope,
    own,
    peer: await bob.state(),
    keyring: ring,
    sender: await build.senderOf(carol, 'a'),
  });
  await assert.rejects(wrong, { code: 'direct/participant' });
  const intruder = ctx.ringOf(carol, 'a');
  const sender = await build.senderOf(alice, 'a');
  const issued = await lib.direct.distributeDirect({
    scope,
    own: sender.state,
    peer: await bob.state(),
    keyring: ctx.ringOf(alice, 'a'),
    sender,
    explicit: true,
  });
  const text0 = issued.issued.envelopes[0].text;
  const stranger = lib.direct.acceptDirect({
    text: text0,
    local: build.localOf(carol, 'a'),
    resolve,
    keyring: intruder,
  });
  await assert.rejects(stranger, { code: 'direct/participant' });
  const target = issued.issued.envelopes.find(
    (e) => e.recipient === bob.devices.a.deviceId,
  );
  const record = JSON.parse(target.text);
  const run = async (change, local = 'a') => {
    const body = { ...record };
    delete body.sig;
    change(body);
    const sig = await lib.operation.signOperation(
      alice.devices.a.keys.signPrivate,
      body,
      'envelope',
    );
    const input = lib.canonical.canonicalText({ ...body, sig });
    const attempt = lib.direct.acceptDirect({
      text: input,
      local: build.localOf(bob, local),
      resolve,
      keyring: lib.keyring.createKeyring(),
    });
    try {
      await attempt;
    } catch (error) {
      return error.code;
    }
    return 'accepted';
  };
  assert.equal(await run(() => {}), 'accepted');
  assert.equal(await run((b) => (b.owner = bob.userId)), 'envelope/relation');
  assert.equal(
    await run((b) => (b.admission = 'A'.repeat(22))),
    'envelope/admission',
  );
  assert.equal(
    await run((b) => (b.recipientHead = alice.userId)),
    'envelope/unknown-recipient-head',
  );
  assert.equal(
    await run((b) => (b.userId = carol.userId)),
    'envelope/relation',
  );
  assert.equal(
    await run((b) => (b.recipientUser = carol.userId)),
    'envelope/relation',
  );
  await assert.rejects(
    lib.operations.sealOperation({
      keyring: intruder,
      scope,
      state: own,
      deviceId: carol.devices.a.deviceId,
      signPrivate: carol.devices.a.keys.signPrivate,
      type: 'message',
      plaintext: text('x'),
      ctr: 1,
    }),
    { code: 'op/scope' },
  );
  const personal = lib.scopes.personalScope(bob.userId);
  assert.throws(() => lib.direct.peerOf(personal, bob.userId), {
    code: 'direct/scope',
  });
});
