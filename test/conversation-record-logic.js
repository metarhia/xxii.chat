'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const build = require('./fixtures/multi-device/account-build.js');
const { codeOf } = require('./fakes.js');

const homeOf = ({ userId }) => ({
  endpoint: `https://${userId.slice(0, 8)}.example`,
  fingerprint: userId,
  replica: '11111111-1111-4111-8111-111111111111',
});

const signer = (user, label = 'a') => ({
  userId: user.userId,
  deviceId: user.devices[label].deviceId,
  signPrivate: user.devices[label].keys.signPrivate,
  home: homeOf(user),
  seq: user.state().seq,
  head: user.state().head,
});

const setup = async () => {
  const lib = await build.load();
  lib.record = await import('../application/static/conversation-record.js');
  const alice = await build.createUser(lib, 'cr-alice');
  await alice.add('b');
  await alice.add('s', 'storage');
  const bob = await build.createUser(lib, 'cr-bob');
  const eve = await build.createUser(lib, 'cr-eve');
  const users = [alice, bob, eve];
  const lookup = async (id, seq) => {
    const user = users.find((item) => item.userId === id);
    if (!user) return null;
    if (!seq) return user.state();
    return lib.list.replay(user.texts().slice(0, seq));
  };
  return { lib, alice, bob, eve, lookup };
};

const request = (ctx, user, label, peer) =>
  ctx.lib.record.createRequest({
    ...signer(user, label),
    peerHome: homeOf(peer),
    peer: peer.userId,
  });

test('a request from a device of one user verifies for both', async () => {
  const ctx = await setup();
  const { lib, alice, bob, lookup } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  const seen = await lib.record.verifyRecord({
    text: made.text,
    kind: 'request',
    lookup,
  });
  assert.equal(made.body.v, 3);
  assert.deepEqual(seen.home, homeOf(alice));
  assert.deepEqual(seen.peerHome, homeOf(bob));
  assert.equal(seen.userId, alice.userId);
  assert.equal(seen.peer, bob.userId);
  assert.equal(seen.digest, made.digest);
  assert.equal(seen.deviceId, alice.devices.b.deviceId);
  const conversation = lib.ids.conversationIdOf(alice.userId, bob.userId);
  assert.equal(seen.conversation, conversation);
  assert.equal(lib.record.peerOfRecord(seen, bob.userId), alice.userId);
});

test('a link alone determines the signed request nonce', async () => {
  const { lib, alice, bob } = await setup();
  const options = { ...signer(alice), peer: bob.userId, peerHome: homeOf(bob) };
  const nonce = async (hash) => {
    const made = await lib.record.createRequest({ ...options, hash });
    return made.body.nonce;
  };
  const hash = Buffer.alloc(32, 7).toString('base64url');
  const digest = createHash('sha256').update(`xxii:invite:${hash}`).digest();
  assert.equal(await nonce(hash), digest.subarray(0, 16).toString('base64url'));
  assert.notEqual(await nonce(), await nonce());
});

test('an accept is bound to one request and one pair', async () => {
  const ctx = await setup();
  const { lib, alice, bob, eve, lookup } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  const asked = await lib.record.verifyRecord({
    text: made.text,
    kind: 'request',
    lookup,
  });
  const acceptOf = (user) =>
    lib.record.createAccept({
      ...signer(user),
      request: made,
    });
  const accepted = await acceptOf(bob);
  const done = await lib.record.verifyRecord({
    text: accepted.text,
    kind: 'accept',
    lookup,
    request: asked,
  });
  assert.equal(done.userId, bob.userId);
  assert.equal(done.peer, alice.userId);
  const other = await request(ctx, alice, 'a', bob);
  const wrong = { ...asked, digest: other.digest };
  const verify = (text, given) =>
    lib.record.verifyRecord({ text, kind: 'accept', lookup, request: given });
  const code = (text, given) => codeOf(verify(text, given));
  assert.equal(await code(accepted.text, wrong), 'conversation/request');
  assert.equal(await code(accepted.text, undefined), 'conversation/request');
  assert.equal(await codeOf(acceptOf(eve)), 'conversation/relation');
  const kind = await codeOf(
    lib.record.verifyRecord({ text: accepted.text, kind: 'request', lookup }),
  );
  assert.equal(kind, 'conversation/fields');
});

test('only full devices of the account open a conversation', async () => {
  const ctx = await setup();
  const { lib, alice, bob, lookup } = ctx;
  const check = (text, given = lookup) =>
    lib.record.verifyRecord({ text, kind: 'request', lookup: given });
  const storage = await request(ctx, alice, 's', bob);
  assert.equal(await codeOf(check(storage.text)), 'conversation/denied');
  const same = request(ctx, alice, 'a', alice);
  assert.equal(await codeOf(same), 'id/conversation-same');
  const made = await request(ctx, alice, 'b', bob);
  const forged = made.text.replace(
    /"peer":"[0-9a-f]{64}"/,
    `"peer":"${'c'.repeat(64)}"`,
  );
  assert.equal(await codeOf(check(forged)), 'conversation/relation');
  const flipped = made.text.replace(
    /("nonce":")(.)/,
    (_, prefix, char) => prefix + (char === 'A' ? 'B' : 'A'),
  );
  assert.equal(await codeOf(check(flipped)), 'conversation/signature');
  assert.equal(await codeOf(check('x'.repeat(5000))), 'conversation/size');
  const asked = await request(ctx, bob, 'a', alice);
  const unknown = check(asked.text, build.lookupOf(alice));
  assert.equal(await codeOf(unknown), 'conversation/unknown-user');
});

test('a removed device opens nothing, its kept record stays', async () => {
  const ctx = await setup();
  const { lib, alice, bob, lookup } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  await alice.remove('b');
  const check = (allowRemoved) =>
    lib.record.verifyRecord({
      text: made.text,
      kind: 'request',
      lookup,
      allowRemoved,
    });
  assert.equal(await codeOf(check(false)), 'conversation/denied');
  const kept = await check(true);
  assert.equal(kept.deviceId, alice.devices.b.deviceId);
  const storage = await request(ctx, alice, 's', bob);
  const stored = lib.record.verifyRecord({
    text: storage.text,
    kind: 'request',
    lookup,
    allowRemoved: true,
  });
  assert.equal(await codeOf(stored), 'conversation/denied');
});

test('conditional acceptance keeps the same author', async () => {
  const ctx = await setup();
  const { lib, alice, bob, lookup } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  const local = await lib.record.createAccept({
    ...signer(alice),
    request: made,
    local: true,
  });
  const options = {
    kind: 'accept',
    lookup,
    text: local.text,
    request: { ...made.body, digest: made.digest },
  };
  await assert.rejects(lib.record.verifyRecord(options));
  const seen = await lib.record.verifyRecord({ ...options, local: true });
  assert.equal(seen.peer, bob.userId);
  for (const field of ['endpoint', 'fingerprint', 'replica']) {
    const home = { ...homeOf(bob), [field]: homeOf(alice)[field] };
    if (field === 'replica') home.replica = crypto.randomUUID();
    await assert.rejects(
      lib.record.createAccept({
        ...signer(bob),
        home,
        request: made,
      }),
    );
  }
});

test('policy signs the action, request, account and prior', async () => {
  const ctx = await setup();
  const { lib, alice, bob, lookup } = ctx;
  const made = await request(ctx, alice, 'a', bob);
  const asked = { ...made.body, digest: made.digest };
  for (const kind of ['block', 'unblock', 'remove']) {
    const policy = await lib.record.createPolicy({
      ...signer(bob),
      request: asked,
      kind,
      prior: 0,
    });
    const options = {
      text: policy.text,
      kind: 'policy',
      request: asked,
      lookup,
    };
    const seen = await lib.record.verifyRecord(options);
    assert.equal(seen.kind, kind);
    assert.equal(seen.prior, 0);
    assert.equal(seen.digest, policy.digest);
    const text = policy.text.replace('"prior":0', '"prior":1');
    await assert.rejects(lib.record.verifyRecord({ ...options, text }));
  }
});

test('records enforce byte, key, nonce, head and id bounds', async () => {
  const ctx = await setup();
  const { lib, alice, bob, lookup } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  const body = JSON.parse(made.text);
  const read = (patch) =>
    lib.record.readRecord(
      lib.canonical.canonicalText({ ...body, ...patch }),
      'request',
    );
  const bad = ['', null, 'x', 'A'.repeat(64)];
  for (const name of ['userId', 'peer', 'head', 'deviceId', 'conversation']) {
    for (const value of bad) assert.throws(() => read({ [name]: value }));
  }
  for (const patch of [
    { v: 2 },
    { extra: true },
    { seq: 0 },
    { seq: '1' },
    { nonce: body.sig },
    { sig: body.nonce },
    { kind: 'accept' },
    { home: null },
    { peerHome: { ...body.home, other: 1 } },
  ]) {
    assert.throws(() => read(patch));
  }
  const check = async (patch) => {
    const { text } = await lib.record.createRequest({
      ...signer(alice, 'b'),
      peer: bob.userId,
      peerHome: homeOf(bob),
      ...patch,
    });
    await lib.record.verifyRecord({ text, kind: 'request', lookup });
  };
  await assert.rejects(check({ seq: 1, head: alice.userId }));
  await assert.rejects(check({ seq: 4 }));
  await assert.rejects(check({ head: bob.userId }));
  assert.throws(() => lib.record.readRecord('é'.repeat(1025), 'request'));
});

test('only a local pair can use a loopback HTTP home', async () => {
  const ctx = await setup();
  const { alice, bob, lib } = ctx;
  const { canonicalText } = lib.canonical;
  const made = await request(ctx, alice, 'a', bob);
  const body = JSON.parse(made.text);
  const read = (patch) =>
    lib.record.readRecord(canonicalText({ ...body, ...patch }), 'request');
  const home = { ...body.home, endpoint: 'http://localhost' };
  assert.deepEqual(read({ home, peerHome: home }).home, home);
  for (const name of ['home', 'peerHome']) {
    for (const patch of [
      { endpoint: 'http://localhost' },
      { endpoint: 'https://x'.padEnd(257, 'a') },
      { replica: 'bad' },
      { fingerprint: 'a'.repeat(63) },
      { fingerprint: 'b'.repeat(65) },
    ]) {
      assert.throws(() => read({ [name]: { ...body[name], ...patch } }));
    }
  }
  for (const [name, size] of [
    ['nonce', 16],
    ['sig', 64],
  ]) {
    for (const delta of [-1, 1]) {
      const value = Buffer.alloc(size + delta).toString('base64url');
      assert.throws(() => read({ [name]: value }));
    }
  }
  const policy = await lib.record.createPolicy({
    ...signer(bob),
    request: made,
    kind: 'block',
    prior: Number.MAX_SAFE_INTEGER - 1,
  });
  const data = JSON.parse(policy.text);
  for (const patch of [
    { prior: -1 },
    { prior: Number.MAX_SAFE_INTEGER },
    { request: 'a'.repeat(65) },
    { request: 'A'.repeat(64) },
    { kind: 'accept' },
    { extra: 1 },
  ]) {
    const text = JSON.stringify({ ...data, ...patch });
    assert.throws(() => lib.record.readRecord(text, 'policy'));
  }
});
