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
const accept = () => true;

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('r', ['relay'], 'none', 'server');
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  await alice.admit('w', ['read-personal', 'store-ciphertext']);
  const scope = lib.scopes.personalScope(alice.userId);
  const rings = new Map();
  const ringOf = (label) => {
    if (!rings.has(label)) rings.set(label, lib.keyring.createKeyring());
    return rings.get(label);
  };
  const resolve = build.resolverOf(alice);
  const ctx = { lib, alice, scope, ringOf, resolve, counters: new Map() };
  const sender = await build.senderOf(alice, 'a');
  const state = await alice.state();
  const groups = [{ state }];
  const owner = alice.userId;
  const ring = ringOf('a');
  const options = { scope, owner, groups, keyring: ring, sender };
  const sent = await lib.envelopes.distribute(options);
  for (const label of ['b', 'w']) {
    const { deviceId } = alice.devices[label];
    const item = sent.envelopes.find((e) => e.recipient === deviceId);
    await lib.envelopes.acceptEnvelope({
      text: item.text,
      local: build.localOf(alice, label),
      resolve,
      keyring: ringOf(label),
    });
  }
  return ctx;
};

const seal = async (ctx, label, body, extra = {}) => {
  const { lib, alice, scope, ringOf, counters } = ctx;
  const device = alice.devices[label];
  const ctr = (counters.get(label) ?? 0) + 1;
  counters.set(label, ctr);
  return lib.operations.sealOperation({
    keyring: ringOf(label),
    scope,
    state: await alice.state(),
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    type: 'delta',
    plaintext: typeof body === 'string' ? text(body) : body,
    ctr,
    ...extra,
  });
};

const open = (ctx, label, input, extra = {}) => {
  const { lib, alice, ringOf, resolve } = ctx;
  return lib.operations.openOperation({
    text: typeof input === 'string' ? input : input.text,
    resolve,
    keyring: ringOf(label),
    validate: accept,
    local: { userId: alice.userId, deviceId: alice.devices[label].deviceId },
    ...extra,
  });
};

const edit = (ctx, sealed, change) => {
  const record = JSON.parse(sealed.text);
  change(record);
  return ctx.lib.canonical.canonicalText(record);
};

const resign = async (ctx, label, record) => {
  const body = { ...record };
  delete body.sig;
  const { signPrivate } = ctx.alice.devices[label].keys;
  const signature = await ctx.lib.operation.signOperation(signPrivate, body);
  return ctx.lib.canonical.canonicalText({ ...body, sig: signature });
};

test('an operation round trips between two devices', async () => {
  const ctx = await setup();
  const sealed = await seal(ctx, 'a', '{"id":"one"}');
  assert.equal(sealed.text.includes('one'), false);
  const result = await open(ctx, 'b', sealed);
  assert.equal(result.ok, true);
  assert.equal(plain(result.plaintext), '{"id":"one"}');
  assert.equal(result.header.opId, sealed.opId);
  assert.equal(result.header.deviceId, ctx.alice.devices.a.deviceId);
  assert.equal(result.sender.revokedAfter, false);
  const own = await open(ctx, 'a', sealed);
  assert.equal(own.ok, true);
  const again = await open(ctx, 'b', sealed);
  assert.equal(plain(again.plaintext), '{"id":"one"}');
});

test('relay and storage devices cannot read what they carry', async () => {
  const ctx = await setup();
  const sealed = await seal(ctx, 'a', 'secret');
  for (const label of ['r', 's']) {
    const withoutKey = await open(ctx, label, sealed);
    assert.deepEqual(
      [withoutKey.code, withoutKey.disposition],
      ['op/no-access', 'reject'],
    );
    const empty = ctx.lib.keyring.createKeyring();
    const blind = await open(ctx, label, sealed, {
      keyring: empty,
      local: undefined,
    });
    assert.deepEqual([blind.code, blind.disposition], ['op/no-key', 'defer']);
  }
  const create = ctx.lib.envelopes.createEnvelope({
    keyring: ctx.ringOf('a'),
    ref: ctx.ringOf('a').latest(ctx.scope, ctx.alice.userId),
    sender: await build.senderOf(ctx.alice, 'a'),
    recipient: {
      deviceId: ctx.alice.devices.s.deviceId,
      state: await ctx.alice.state(),
    },
  });
  await assert.rejects(create, { code: 'envelope/recipient-denied' });
});

test('every parse and bounds failure has a code', async () => {
  const ctx = await setup();
  const sealed = await seal(ctx, 'a', 'x');
  const codes = [];
  const check = async (input) => codes.push((await open(ctx, 'b', input)).code);
  await check('x'.repeat(70001));
  await check('not json');
  await check(JSON.stringify(JSON.parse(sealed.text), null, 1));
  await check(edit(ctx, sealed, (r) => (r.more = 1)));
  await check(edit(ctx, sealed, (r) => (r.v = 2)));
  await check(edit(ctx, sealed, (r) => (r.type = 'Bad Type')));
  await check(
    edit(ctx, sealed, (r) => (r.deps = ['b'.repeat(22), 'a'.repeat(22)])),
  );
  await check(edit(ctx, sealed, (r) => (r.ct = 'AA')));
  await check(edit(ctx, sealed, (r) => (r.ctr = 0)));
  assert.deepEqual(codes, [
    'op/size',
    'op/parse',
    'op/parse',
    'op/parse',
    'op/version',
    'op/parse',
    'op/parse',
    'op/size',
    'op/parse',
  ]);
});

test('tampered, replayed and cross-scope operations are refused', async () => {
  const ctx = await setup();
  const { alice, lib } = ctx;
  const sealed = await seal(ctx, 'a', 'payload');
  const codeOf = async (input) => (await open(ctx, 'b', input)).code;
  const flipped = edit(ctx, sealed, (r) => (r.ct = r.ct.slice(0, -2) + 'AA'));
  assert.equal(await codeOf(flipped), 'op/signature');
  for (const change of [
    (r) => (r.opId = 'A'.repeat(22)),
    (r) => (r.type = 'other'),
    (r) => (r.keyEpoch = 1),
    (r) => (r.membershipHead = alice.userId),
    (r) => (r.deps = ['A'.repeat(22)]),
    (r) => (r.ctr = 9),
    (r) => (r.salt = 'A'.repeat(22)),
  ]) {
    assert.equal(await codeOf(edit(ctx, sealed, change)), 'op/signature');
  }
  const pair = lib.ids.conversationIdOf(alice.userId, 'f'.repeat(64));
  const direct = lib.scopes.directScope(pair);
  const moved = edit(ctx, sealed, (r) => (r.scope = direct));
  assert.equal(await codeOf(moved), 'op/signature');
  const other = edit(
    ctx,
    sealed,
    (r) => (r.scope = 'personal:' + 'f'.repeat(64)),
  );
  assert.equal(await codeOf(other), 'op/scope');
  const record = JSON.parse(sealed.text);
  const garbage = { ...record, ct: lib.canonical.b64u(new Uint8Array(40)) };
  const signed = await resign(ctx, 'a', garbage);
  assert.equal(await codeOf(signed), 'op/decrypt');
  const header = { ...record, type: 'other' };
  assert.equal(await codeOf(await resign(ctx, 'a', header)), 'op/decrypt');
  const asB = { ...record, deviceId: alice.devices.b.deviceId };
  assert.equal(await codeOf(await resign(ctx, 'b', asB)), 'op/decrypt');
  const forged = { ...record };
  assert.equal(await codeOf(await resign(ctx, 'b', forged)), 'op/signature');
});

test('operations of another user never enter this scope', async () => {
  const ctx = await setup();
  const { lib, alice } = ctx;
  const mallory = await build.createUser(lib, 'mallory');
  const evil = lib.scopes.personalScope(mallory.userId);
  const ring = lib.keyring.createKeyring();
  const state = await mallory.state();
  await ring.generate({ scope: evil, owner: mallory.userId, epoch: 0 });
  const make = (scope) =>
    lib.operations.sealOperation({
      keyring: ring,
      scope,
      state,
      deviceId: mallory.devices.a.deviceId,
      signPrivate: mallory.devices.a.keys.signPrivate,
      type: 'delta',
      plaintext: text('x'),
      ctr: 1,
    });
  const own = await make(evil);
  const resolve = build.resolverOf(alice, mallory);
  const base = { resolve, keyring: ctx.ringOf('b'), validate: accept };
  const strange = await lib.operations.openOperation({
    ...base,
    text: own.text,
  });
  assert.equal(strange.code, 'op/no-key');
  const blind = await open(ctx, 'b', own);
  assert.deepEqual(
    [blind.code, blind.disposition],
    ['op/unknown-sender', 'defer'],
  );
  const sealed = await seal(ctx, 'a', 'mine');
  const record = JSON.parse(sealed.text);
  const swapped = { ...record, userId: mallory.userId };
  const text2 = lib.canonical.canonicalText(swapped);
  const refused = await lib.operations.openOperation({ ...base, text: text2 });
  assert.equal(refused.code, 'op/scope');
});

test('a device that is not a member or may not write is refused', async () => {
  const ctx = await setup();
  const { alice } = ctx;
  const readOnly = await seal(ctx, 'w', 'no write');
  const denied = await open(ctx, 'b', readOnly);
  assert.equal(denied.code, 'op/denied');
  const sealed = await seal(ctx, 'b', 'x');
  const early = edit(ctx, sealed, (r) => (r.membershipHead = alice.userId));
  const record = JSON.parse(early);
  const result = await open(ctx, 'a', await resign(ctx, 'b', record));
  assert.equal(result.code, 'op/not-member');
});

test('the verifier must know the head and holds the key', async () => {
  const ctx = await setup();
  const { lib, alice } = ctx;
  const sealed = await seal(ctx, 'a', 'x');
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: alice.genesis.text });
  const short = await lib.store.openStore({ backend });
  const events = await alice.store.historyTo((await alice.status()).head);
  for (const event of events.slice(0, -1)) await short.submit(event);
  const resolve = async () => short;
  const behind = await open(ctx, 'b', sealed, { resolve });
  assert.deepEqual(
    [behind.code, behind.disposition],
    ['op/unknown-head', 'defer'],
  );
  await short.submit(events.at(-1));
  const caught = await open(ctx, 'b', sealed, { resolve });
  assert.equal(caught.ok, true);
  const noKey = await open(ctx, 'b', sealed, {
    keyring: lib.keyring.createKeyring(),
  });
  assert.deepEqual([noKey.code, noKey.disposition], ['op/no-key', 'defer']);
  const wrong = lib.keyring.createKeyring();
  const ref = ctx.ringOf('b').latest(ctx.scope, alice.userId);
  await wrong.add({
    scope: ctx.scope,
    owner: alice.userId,
    epoch: ref.epoch,
    keyId: ref.keyId,
    key: new Uint8Array(32).fill(7),
  });
  const bad = await open(ctx, 'b', sealed, { keyring: wrong });
  assert.equal(bad.code, 'op/decrypt');
  const moved = lib.keyring.createKeyring();
  await moved.add({
    scope: ctx.scope,
    owner: alice.userId,
    epoch: ref.epoch + 1,
    keyId: ref.keyId,
    key: ctx.ringOf('b').material(ref),
  });
  const mismatch = await open(ctx, 'b', sealed, { keyring: moved });
  assert.equal(mismatch.code, 'op/key-mismatch');
});

test('domain validation runs last and its refusal is coded', async () => {
  const ctx = await setup();
  const sealed = await seal(ctx, 'a', 'x');
  const calls = [];
  const spy = ({ plaintext, header }) => {
    calls.push([plain(plaintext), header.type]);
    return true;
  };
  assert.equal((await open(ctx, 'b', sealed, { validate: spy })).ok, true);
  assert.deepEqual(calls, [['x', 'delta']]);
  const no = await open(ctx, 'b', sealed, { validate: () => false });
  assert.deepEqual([no.code, no.reason], ['op/invalid', null]);
  const why = await open(ctx, 'b', sealed, { validate: () => 'owner' });
  assert.deepEqual([why.code, why.reason], ['op/invalid', 'owner']);
  const late = await open(ctx, 'b', sealed.text.slice(0, 10), {
    validate: spy,
  });
  assert.equal(late.code, 'op/parse');
  assert.equal(calls.length, 1);
  await assert.rejects(open(ctx, 'b', sealed, { validate: undefined }), {
    code: 'op/validator',
  });
});

test('operations of a revoked device are held or refused', async () => {
  const ctx = await setup();
  const { alice } = ctx;
  const before = await seal(ctx, 'b', 'made while a member');
  await alice.revoke('b');
  const held = await open(ctx, 'a', before);
  assert.deepEqual([held.code, held.disposition], ['op/revoked', 'quarantine']);
  const headers = [];
  const certified = (header) => headers.push(header.opId) && true;
  const covered = await open(ctx, 'a', before, { certified });
  assert.equal(covered.ok, true);
  assert.equal(covered.sender.revokedAfter, true);
  assert.deepEqual(headers, [before.opId]);
  const current = await alice.state();
  const now = { ...current, epoch: 0 };
  const after = await seal(ctx, 'b', 'after the revocation', { state: now });
  const refused = await open(ctx, 'a', after, { certified });
  assert.equal(refused.code, 'op/not-member');
});

test('a key epoch below the membership floor is refused', async () => {
  const ctx = await setup();
  const { alice, scope } = ctx;
  await alice.revoke('r');
  const state = await alice.state();
  assert.equal(state.epoch, 1);
  const stale = { ...state, epoch: 0 };
  const sealed = await seal(ctx, 'a', 'x', { state: stale });
  const result = await open(ctx, 'b', sealed);
  assert.equal(result.code, 'op/stale-epoch');
  await assert.rejects(seal(ctx, 'a', 'x', { state }), {
    code: 'op/stale-epoch',
  });
  assert.equal(ctx.ringOf('a').latest(scope, alice.userId).epoch, 0);
});

test('sealing needs a key, a valid scope and bounded input', async () => {
  const ctx = await setup();
  const { lib } = ctx;
  const empty = lib.keyring.createKeyring();
  await assert.rejects(seal(ctx, 'a', 'x', { keyring: empty }), {
    code: 'op/no-key',
  });
  await assert.rejects(seal(ctx, 'a', 'x', { scope: 'files:x' }), {
    code: 'scope/unknown',
  });
  const other = lib.scopes.personalScope('e'.repeat(64));
  await assert.rejects(seal(ctx, 'a', 'x', { scope: other }), {
    code: 'op/scope',
  });
  const big = new Uint8Array(lib.operations.PLAINTEXT_MAX_BYTES + 1);
  await assert.rejects(seal(ctx, 'a', big), { code: 'op/size' });
  const max = new Uint8Array(lib.operations.PLAINTEXT_MAX_BYTES).fill(65);
  const sealed = await seal(ctx, 'a', max);
  const result = await open(ctx, 'b', sealed);
  assert.equal(result.plaintext.length, max.length);
  const deps = Array.from({ length: 17 }, (_, i) =>
    String(i).padStart(22, 'A'),
  );
  await assert.rejects(seal(ctx, 'a', 'x', { deps }), { code: 'op/parse' });
  await assert.rejects(seal(ctx, 'a', 'x', { type: 'Bad' }), {
    code: 'op/parse',
  });
});

test('every operation gets its own key and nonce', async () => {
  const ctx = await setup();
  const { lib, alice, scope } = ctx;
  const ring = ctx.ringOf('a');
  const content = ring.material(ring.latest(scope, alice.userId));
  const seen = new Set();
  const salts = new Set();
  const total = 300;
  for (let i = 0; i < total; i++) {
    const sealed = await seal(ctx, 'a', 'same plaintext');
    const derived = await lib.operations.deriveOperation(
      content,
      sealed.header,
    );
    seen.add(lib.canonical.hex(derived.nonce));
    seen.add(lib.canonical.hex(derived.key));
    salts.add(sealed.header.salt);
  }
  assert.equal(seen.size, total * 2);
  assert.equal(salts.size, total);
});

test('the operation fixture opens and regenerates', async () => {
  const lib = await build.load();
  const fixture = require('./fixtures/multi-device/operation.json');
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: fixture.genesis });
  const store = await lib.store.openStore({ backend });
  for (const event of fixture.events) await store.submit(event);
  const keyring = lib.keyring.createKeyring();
  await keyring.add({
    scope: fixture.scope,
    owner: fixture.userId,
    epoch: fixture.epoch,
    keyId: fixture.keyId,
    key: lib.canonical.unhex(fixture.key, 32),
  });
  const local = { userId: fixture.userId, deviceId: fixture.devices.b };
  const run = (input) =>
    lib.operations.openOperation({
      text: input,
      resolve: async () => store,
      keyring,
      local,
      validate: accept,
    });
  const opened = await run(fixture.operation);
  assert.equal(opened.ok, true);
  assert.equal(lib.canonical.hex(opened.plaintext), fixture.plaintext);
  const { canonical, suite } = lib;
  const header = lib.operations.readOperation(fixture.operation).header;
  assert.deepEqual(header, fixture.header);
  const hash = await suite.sha256(canonical.canonical(header));
  assert.equal(canonical.hex(hash), fixture.headerHash);
  const info = canonical.concat(canonical.prefix('op-key'), hash);
  const salt = canonical.unb64u(fixture.salt, 16);
  const okm = await suite.hkdf(
    canonical.unhex(fixture.key, 32),
    salt,
    info,
    44,
  );
  assert.equal(canonical.hex(okm), fixture.okm);
  assert.equal(canonical.hex(okm.slice(0, 32)), fixture.aesKey);
  assert.equal(canonical.hex(okm.slice(32)), fixture.nonce);
  for (const item of fixture.negatives) {
    const result = await run(item.text);
    assert.equal(result.code, item.code, item.name);
  }
  const make = require('./fixtures/multi-device/generate-protected.js');
  const generated = await make.generate();
  assert.deepEqual(generated.operation, fixture);
});
