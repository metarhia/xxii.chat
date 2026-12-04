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
  lib.record = await import('../application/static/conversation-record.js');
  lib.proof = await import('../application/static/membership-proof.js');
  lib.cache = await import('../application/static/membership-cache.js');
  const alice = await build.createUser(lib, 'cr-alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const bob = await build.createUser(lib, 'cr-bob');
  const eve = await build.createUser(lib, 'cr-eve');
  const resolve = build.resolverOf(alice, bob, eve);
  return { lib, alice, bob, eve, resolve };
};

const request = async (ctx, user, label, peer) => {
  const device = user.devices[label];
  return ctx.lib.record.createRequest({
    state: await user.state(),
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    peer: peer.userId,
  });
};

test('a request from a device of one user verifies for both', async () => {
  const ctx = await setup();
  const { lib, alice, bob, resolve } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  const seen = await lib.record.verifyRecord({
    text: made.text,
    kind: 'request',
    resolve,
  });
  assert.equal(seen.userId, alice.userId);
  assert.equal(seen.peer, bob.userId);
  assert.equal(seen.digest, made.digest);
  assert.equal(seen.deviceId, alice.devices.b.deviceId);
  const conversation = lib.ids.conversationIdOf(alice.userId, bob.userId);
  assert.equal(seen.conversation, conversation);
  assert.equal(lib.record.peerOfRecord(seen, bob.userId), alice.userId);
});

test('an accept is bound to one request and one pair', async () => {
  const ctx = await setup();
  const { lib, alice, bob, eve, resolve } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  const asked = await lib.record.verifyRecord({
    text: made.text,
    kind: 'request',
    resolve,
  });
  const accepted = await lib.record.createAccept({
    state: await bob.state(),
    deviceId: bob.devices.a.deviceId,
    signPrivate: bob.devices.a.keys.signPrivate,
    request: made,
  });
  const done = await lib.record.verifyRecord({
    text: accepted.text,
    kind: 'accept',
    resolve,
    request: asked,
  });
  assert.equal(done.userId, bob.userId);
  assert.equal(done.peer, alice.userId);
  const other = await request(ctx, alice, 'a', bob);
  const wrong = { ...asked, digest: other.digest };
  const verify = (text, request) =>
    lib.record.verifyRecord({ text, kind: 'accept', resolve, request });
  assert.equal(
    await codeOf(verify(accepted.text, wrong)),
    'conversation/request',
  );
  assert.equal(
    await codeOf(verify(accepted.text, undefined)),
    'conversation/request',
  );
  const stranger = await codeOf(
    lib.record.createAccept({
      state: await eve.state(),
      deviceId: eve.devices.a.deviceId,
      signPrivate: eve.devices.a.keys.signPrivate,
      request: made,
    }),
  );
  assert.equal(stranger, 'conversation/relation');
  const kind = await codeOf(
    lib.record.verifyRecord({ text: accepted.text, kind: 'request', resolve }),
  );
  assert.equal(kind, 'conversation/fields');
});

test('only devices that may send messages open a conversation', async () => {
  const ctx = await setup();
  const { lib, alice, bob, resolve } = ctx;
  const denied = request(ctx, alice, 's', bob);
  assert.equal(await codeOf(denied), 'conversation/denied');
  const same = request(ctx, alice, 'a', alice);
  assert.equal(await codeOf(same), 'id/conversation-same');
  const made = await request(ctx, alice, 'b', bob);
  const forged = made.text.replace(
    /"peer":"[0-9a-f]{64}"/,
    `"peer":"${'c'.repeat(64)}"`,
  );
  const check = (text) =>
    lib.record.verifyRecord({ text, kind: 'request', resolve });
  assert.equal(await codeOf(check(forged)), 'conversation/relation');
  const flipped = made.text.replace(
    /("nonce":")(.)/,
    (_, prefix, char) => prefix + (char === 'A' ? 'B' : 'A'),
  );
  assert.equal(await codeOf(check(flipped)), 'operation/signature');
  assert.equal(await codeOf(check('x'.repeat(5000))), 'conversation/size');
  const unknown = build.resolverOf(alice);
  const none = lib.record.verifyRecord({
    text: (await request(ctx, bob, 'a', alice)).text,
    kind: 'request',
    resolve: unknown,
  });
  assert.equal(await codeOf(none), 'conversation/unknown-user');
});

test('a revoked device cannot open but its old record is valid', async () => {
  const ctx = await setup();
  const { lib, alice, bob, resolve } = ctx;
  const made = await request(ctx, alice, 'b', bob);
  await alice.revoke('b');
  const live = lib.record.verifyRecord({
    text: made.text,
    kind: 'request',
    resolve,
  });
  assert.equal(await codeOf(live), 'operation/revoked');
  const kept = await lib.record.verifyRecord({
    text: made.text,
    kind: 'request',
    resolve,
    allowRevoked: true,
  });
  assert.equal(kept.deviceId, alice.devices.b.deviceId);
  const late = request(ctx, alice, 'b', bob);
  assert.equal(await codeOf(late), 'conversation/denied');
});

test('membership proofs rebuild a peer chain in pages', async () => {
  const ctx = await setup();
  const { lib, alice } = ctx;
  for (let i = 0; i < 4; i++) await alice.admit(`x${i}`, INTERACTIVE);
  const chain = await lib.proof.chainOf(alice.genesis.text, alice.store);
  assert.ok(chain.events.length >= 5);
  const cache = lib.cache.createMembershipCache();
  const learned = await lib.proof.learnChain(cache, chain);
  assert.equal(learned.userId, alice.userId);
  const mine = await learned.store.status();
  assert.equal(mine.head, (await alice.store.status()).head);
  const proof = await lib.proof.proofOf(alice.genesis.text, alice.store);
  assert.equal(proof.events.length, chain.events.length);
  const bad = { genesis: 5, events: [] };
  assert.equal(await codeOf(lib.proof.learnChain(cache, bad)), 'proof/shape');
  const other = lib.cache.createMembershipCache();
  const forged = { genesis: chain.genesis, events: ['{"x":1}'] };
  assert.notEqual(await codeOf(lib.proof.learnChain(other, forged)), '');
  assert.equal(other.has(alice.userId), false);
});
