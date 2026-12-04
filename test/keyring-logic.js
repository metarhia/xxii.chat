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

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  await alice.admit('r', ['relay'], 'none', 'server');
  const scope = lib.scopes.personalScope(alice.userId);
  const resolve = build.resolverOf(alice);
  return { lib, alice, scope, resolve };
};

const ringOf = (lib, records = []) => {
  const saved = new Map();
  const ring = lib.keyring.createKeyring({
    records,
    persist: async (record) => void saved.set(record.keyId, record),
    remove: async (keyId) => void saved.delete(keyId),
  });
  return { ring, saved };
};

const distributeFrom = async (ctx, ring, label, extra = {}) => {
  const { lib, alice, scope } = ctx;
  const state = await alice.state();
  return lib.envelopes.distribute({
    scope,
    owner: alice.userId,
    groups: [{ state }],
    keyring: ring,
    sender: await build.senderOf(alice, label),
    ...extra,
  });
};

const receive = async (ctx, ring, label, text) =>
  ctx.lib.envelopes.acceptEnvelope({
    text,
    local: build.localOf(ctx.alice, label),
    resolve: ctx.resolve,
    keyring: ring,
  });

const restoredBad = async (lib, saved) => {
  const [record] = [...saved.values()];
  return lib.keyring.createKeyring({ records: [{ ...record, key: 'AA' }] });
};

test('keys are persisted first, found by id, never overwritten', async () => {
  const { lib, alice, scope } = await setup();
  const { ring, saved } = ringOf(lib);
  const first = await ring.generate({ scope, owner: alice.userId });
  const second = await ring.generate({ scope, owner: alice.userId });
  assert.equal(first.epoch, 0);
  assert.equal(second.epoch, 1);
  assert.equal(saved.size, 2);
  assert.equal(ring.latest(scope, alice.userId).keyId, second.keyId);
  assert.deepEqual(ring.find(scope, first.keyId), first);
  assert.equal(ring.find('personal:' + 'f'.repeat(64), first.keyId), null);
  const key = ring.material(first);
  assert.equal(key.length, 32);
  key.fill(0);
  assert.notDeepEqual(ring.material(first), key);
  const clash = ring.add({
    scope,
    owner: alice.userId,
    epoch: first.epoch,
    keyId: first.keyId,
    key: new Uint8Array(32).fill(9),
  });
  assert.equal(await codeOf(clash), 'keyring/conflict');
  const same = await ring.add({
    scope,
    owner: alice.userId,
    epoch: first.epoch,
    keyId: first.keyId,
    key: ring.material(first),
  });
  assert.equal(same.isNew, false);
  const restored = ringOf(lib, [...saved.values()]).ring;
  assert.deepEqual(
    restored.chain(scope, alice.userId),
    ring.chain(scope, alice.userId),
  );
  assert.deepEqual(restored.material(first), ring.material(first));
  const failing = lib.keyring.createKeyring({
    persist: async () => {
      throw new Error('disk');
    },
  });
  await codeOf(failing.generate({ scope, owner: alice.userId }));
  assert.equal(failing.size(), 0);
  assert.equal(await codeOf(restoredBad(lib, saved)), 'keyring/record');
});

test('an envelope carries a key to an interactive device only', async () => {
  const ctx = await setup();
  const { lib, alice } = ctx;
  const mine = ringOf(lib).ring;
  const { envelopes, rotated } = await distributeFrom(ctx, mine, 'a');
  assert.equal(rotated.reason, 'none');
  const targets = envelopes.map((item) => item.recipient);
  assert.deepEqual(targets, [alice.devices.b.deviceId]);
  const theirs = ringOf(lib).ring;
  const result = await receive(ctx, theirs, 'b', envelopes[0].text);
  assert.equal(result.isNew, true);
  assert.deepEqual(theirs.material(result.ref), mine.material(rotated.ref));
  const again = await receive(ctx, theirs, 'b', envelopes[0].text);
  assert.equal(again.isNew, false);
  const state = await alice.state();
  for (const label of ['s', 'r']) {
    const create = lib.envelopes.createEnvelope({
      keyring: mine,
      ref: rotated.ref,
      sender: await build.senderOf(alice, 'a'),
      recipient: { deviceId: alice.devices[label].deviceId, state },
    });
    assert.equal(await codeOf(create), 'envelope/recipient-denied');
    const stored = receive(ctx, ringOf(lib).ring, label, envelopes[0].text);
    assert.equal(await codeOf(stored), 'envelope/recipient');
  }
});

test('envelopes bind recipient, sender authority and content', async () => {
  const ctx = await setup();
  const { lib, alice } = ctx;
  const mine = ringOf(lib).ring;
  const { envelopes } = await distributeFrom(ctx, mine, 'a');
  const [{ text }] = envelopes;
  const theirs = () => ringOf(lib).ring;
  const wrong = receive(ctx, theirs(), 'a', text);
  assert.equal(await codeOf(wrong), 'envelope/recipient');
  const edit = (change) => {
    const record = JSON.parse(text);
    change(record);
    return lib.canonical.canonicalText(record);
  };
  const flipped = edit((r) => (r.ct = r.ct.slice(0, -2) + 'AA'));
  assert.equal(
    await codeOf(receive(ctx, theirs(), 'b', flipped)),
    'envelope/signature',
  );
  const moved = edit((r) => (r.epoch += 1));
  assert.equal(
    await codeOf(receive(ctx, theirs(), 'b', moved)),
    'envelope/signature',
  );
  const scoped = edit((r) => (r.scope = 'personal:' + 'f'.repeat(64)));
  assert.equal(
    await codeOf(receive(ctx, theirs(), 'b', scoped)),
    'envelope/relation',
  );
  const extra = edit((r) => (r.more = 1));
  assert.equal(
    await codeOf(receive(ctx, theirs(), 'b', extra)),
    'envelope/fields',
  );
  assert.equal(
    await codeOf(receive(ctx, theirs(), 'b', 'x'.repeat(3000))),
    'envelope/size',
  );
  const outsider = await build.createUser(lib, 'mallory');
  const other = build.resolverOf(alice, outsider);
  const ring = theirs();
  const stranger = lib.envelopes.acceptEnvelope({
    text,
    local: build.localOf(outsider, 'a'),
    resolve: other,
    keyring: ring,
  });
  assert.equal(await codeOf(stranger), 'envelope/recipient');
  const storage = await build.senderOf(alice, 's');
  const ref = mine.latest(ctx.scope, alice.userId);
  const forged = lib.envelopes.createEnvelope({
    keyring: mine,
    ref,
    sender: storage,
    recipient: { deviceId: alice.devices.b.deviceId, state: storage.state },
  });
  assert.equal(await codeOf(forged), 'envelope/sender-denied');
  const blind = ringOf(lib).ring;
  const unknown = lib.envelopes.acceptEnvelope({
    text,
    local: build.localOf(alice, 'b'),
    resolve: async () => null,
    keyring: blind,
  });
  assert.equal(await codeOf(unknown), 'envelope/unknown-sender');
});

test('a revoked device gets no envelope and rotation excludes it', async () => {
  const ctx = await setup();
  const { lib, alice, scope } = ctx;
  const mine = ringOf(lib).ring;
  const first = await distributeFrom(ctx, mine, 'a');
  const bRing = ringOf(lib).ring;
  await receive(ctx, bRing, 'b', first.envelopes[0].text);
  const oldRef = first.rotated.ref;
  await alice.revoke('b');
  const state = await alice.state();
  assert.equal(state.epoch, 1);
  const stale = lib.envelopes.createEnvelope({
    keyring: mine,
    ref: oldRef,
    sender: await build.senderOf(alice, 'a'),
    recipient: { deviceId: alice.devices.b.deviceId, state },
  });
  assert.equal(await codeOf(stale), 'envelope/recipient');
  const plan = lib.envelopes.planDistribution({
    scope,
    owner: alice.userId,
    groups: [{ state }],
    keyring: mine,
    self: alice.devices.a.deviceId,
  });
  assert.equal(plan.rotate.reason, 'basis');
  assert.equal(plan.rotate.epoch, 1);
  const second = await distributeFrom(ctx, mine, 'a');
  assert.equal(second.rotated.ref.epoch, 1);
  assert.deepEqual(second.envelopes, []);
  const late = receive(ctx, bRing, 'b', first.envelopes[0].text);
  assert.equal(await codeOf(late), 'envelope/recipient-revoked');
  assert.equal(bRing.latest(scope, alice.userId).epoch, 0);
  const frozen = lib.envelopes.planDistribution({
    scope,
    owner: alice.userId,
    groups: [{ state }],
    keyring: ringOf(lib).ring,
    self: alice.devices.a.deviceId,
    distribution: false,
  });
  assert.deepEqual(frozen, { rotate: null, grants: [] });
});

test('history policy decides which keys a joiner receives', async () => {
  const ctx = await setup();
  const { lib, alice, scope } = ctx;
  const mine = ringOf(lib).ring;
  await distributeFrom(ctx, mine, 'a');
  await mine.generate({ scope, owner: alice.userId, epoch: 1 });
  await distributeFrom(ctx, mine, 'a', { explicit: false });
  const full = await alice.admit('f', INTERACTIVE, 'full');
  const result = await distributeFrom(ctx, mine, 'a');
  assert.equal(result.rotated, null);
  const toFull = result.envelopes.filter((e) => e.recipient === full.deviceId);
  assert.equal(toFull.length, mine.chain(scope, alice.userId).length);
  const fresh = await alice.admit('n', INTERACTIVE, 'none');
  const before = mine.chain(scope, alice.userId).length;
  const next = await distributeFrom(ctx, mine, 'a');
  assert.equal(next.rotated.reason, 'history');
  assert.equal(mine.chain(scope, alice.userId).length, before + 1);
  const toNone = next.envelopes.filter((e) => e.recipient === fresh.deviceId);
  assert.equal(toNone.length, 1);
  const ring = ringOf(lib).ring;
  const received = await receive(ctx, ring, 'n', toNone[0].text);
  assert.equal(received.ref.keyId, next.rotated.ref.keyId);
  assert.equal(ring.chain(scope, alice.userId).length, 1);
  const again = await distributeFrom(ctx, mine, 'a');
  assert.deepEqual(again, { envelopes: [], rotated: null });
});

test('explicit rotation creates a higher epoch', async () => {
  const ctx = await setup();
  const { lib, alice, scope } = ctx;
  const mine = ringOf(lib).ring;
  await distributeFrom(ctx, mine, 'a');
  const next = await distributeFrom(ctx, mine, 'a', { explicit: true });
  assert.equal(next.rotated.reason, 'explicit');
  assert.equal(next.rotated.ref.epoch, 1);
  assert.equal(next.envelopes.length, 1);
  assert.equal(mine.chain(scope, alice.userId).length, 2);
});

test('keys survive a recovery archive round trip', async () => {
  const ctx = await setup();
  const { lib, alice, scope } = ctx;
  await build.addRecovery(lib);
  const mine = ringOf(lib).ring;
  await distributeFrom(ctx, mine, 'a');
  await distributeFrom(ctx, mine, 'a', { explicit: true });
  const recovery = await build.recoveryOf(lib, 'archive-recovery');
  const state = await alice.state();
  const text = await lib.recovery.createKeyArchive({
    userId: alice.userId,
    deviceId: alice.devices.a.deviceId,
    signPrivate: alice.devices.a.keys.signPrivate,
    recoveryEnc: recovery.keys.enc.publicKey,
    epoch: state.epoch,
    keys: mine.archiveItems(scope),
  });
  const opened = await lib.recovery.openKeyArchive(
    text,
    recovery.keys.enc,
    state,
  );
  const restored = ringOf(lib).ring;
  assert.equal(await restored.restoreItems(opened.keys), 2);
  assert.equal(await restored.restoreItems(opened.keys), 0);
  for (const ref of mine.chain(scope, alice.userId)) {
    assert.deepEqual(restored.material(ref), mine.material(ref));
  }
});

test('scopes are strict', async () => {
  const { lib, alice } = await setup();
  const { parseScope, directScope } = lib.scopes;
  assert.equal(parseScope('personal:' + alice.userId).class, 'personal');
  const pair = lib.ids.conversationIdOf(alice.userId, 'f'.repeat(64));
  assert.equal(parseScope(directScope(pair)).conversation, pair);
  const files = lib.scopes.filesScope(alice.userId);
  assert.equal(files, 'files:' + alice.userId);
  const parsed = parseScope(files);
  assert.equal(parsed.class, 'files');
  assert.equal(parsed.userId, alice.userId);
  assert.deepEqual(lib.scopes.participantsOf(parsed), [alice.userId]);
  assert.equal(lib.scopes.involves(parsed, 'f'.repeat(64)), false);
  const bad = [
    'files:x',
    'files:' + pair,
    'files:' + alice.userId.toUpperCase(),
    'x:1',
    'personal:abc',
    'personal',
    '',
    5,
  ];
  const codes = bad.map((text) => {
    try {
      parseScope(text);
    } catch (error) {
      return error.code;
    }
    return '';
  });
  assert.deepEqual(codes, [
    'scope/unknown',
    'scope/unknown',
    'scope/unknown',
    'scope/unknown',
    'scope/unknown',
    'scope/shape',
    'scope/shape',
    'scope/shape',
  ]);
});

test('the files scope grants nothing until permissions know it', async () => {
  const { lib, alice } = await setup();
  const permissions = await import('../application/static/permissions.js');
  const state = await alice.state();
  const scope = lib.scopes.parseScope(lib.scopes.filesScope(alice.userId));
  const { deviceId } = alice.devices.a;
  for (const name of ['read-personal', 'write-personal', 'read-direct']) {
    assert.equal(permissions.can(state, deviceId, name, scope), false);
  }
  assert.equal(permissions.mayReceiveKeys(state, deviceId, scope), false);
});

const fixtureWorld = async (lib, fixture) => {
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: fixture.genesis });
  const store = await lib.store.openStore({ backend });
  for (const text of fixture.events) await store.submit(text);
  const seed = lib.canonical.unhex(fixture.recipientEncSeed, 32);
  const pkcs8 = lib.suite.seedToPkcs8('x25519', seed);
  const privateKey = await lib.suite.importPrivate('x25519', pkcs8);
  const publicKey = await lib.suite.publicOf('x25519', pkcs8);
  const encKeys = { privateKey, publicKey };
  const resolve = async (userId) => (userId === fixture.userId ? store : null);
  const local = (deviceId) => ({ userId: fixture.userId, deviceId, encKeys });
  return { resolve, local };
};

test('the envelope fixture verifies and is reproducible', async () => {
  const lib = await build.load();
  const fixture = require('./fixtures/multi-device/envelope.json');
  const { resolve, local } = await fixtureWorld(lib, fixture);
  const keyring = lib.keyring.createKeyring();
  const accepted = await lib.envelopes.acceptEnvelope({
    text: fixture.envelope,
    local: local(fixture.devices.b),
    resolve,
    keyring,
  });
  const key = keyring.material(accepted.ref);
  assert.equal(lib.canonical.hex(key), fixture.key);
  assert.equal(accepted.ref.keyId, fixture.keyId);
  for (const item of fixture.negatives) {
    const ring = lib.keyring.createKeyring();
    const deviceId = fixture.devices[item.local];
    const run = lib.envelopes.acceptEnvelope({
      text: item.text,
      local: local(deviceId),
      resolve,
      keyring: ring,
    });
    assert.equal(await codeOf(run), item.code, item.name);
    assert.equal(ring.size(), 0);
  }
  const generated =
    await require('./fixtures/multi-device/generate-protected.js').generate();
  assert.deepEqual(generated.envelope, fixture);
});
