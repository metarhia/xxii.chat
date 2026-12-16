'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/revocation-kit.js');

const NOW = 1700000100000;

const setup = async (count) => {
  const lib = await kit.load();
  const alice = await kit.createUser(lib, 'cadence');
  await alice.admit('b', kit.INTERACTIVE);
  const admin = alice.devices.a;
  const less = kit.INTERACTIVE.filter((perm) => perm !== 'relay');
  const anchors = [];
  for (let i = 0; i < count; i++) {
    await alice.setPerms('b', i % 2 === 0 ? less : kit.INTERACTIVE);
    const made = await lib.cadence.anchorIfDue({
      store: alice.store,
      deviceId: admin.deviceId,
      signPrivate: admin.keys.signPrivate,
      now: () => kit.created + 9000 + i,
    });
    if (made !== null) anchors.push((await alice.state()).seq);
  }
  return { lib, alice, anchors };
};

const respond = async (ctx, anchored) => {
  const { lib, alice } = ctx;
  const challenge = await lib.auth.createChallenge({
    role: 'server',
    audience: await lib.auth.originAudience('https://chat.example'),
  });
  const channel = new Uint8Array(32).fill(3);
  const device = alice.devices.b;
  const make = () =>
    lib.auth.answerChallenge({
      challenge: challenge.text,
      keys: { deviceId: device.deviceId, ...device.keys },
      descriptor: device.record,
      genesis: alice.genesis.text,
      store: alice.store,
      channel,
      anchored,
    });
  return { challenge, device, make, channel };
};

test('the manager anchors every 32 accepted events', async () => {
  const { alice, anchors } = await setup(100);
  assert.ok(anchors.length >= 3);
  for (let i = 1; i < anchors.length; i++) {
    assert.ok(anchors[i] - anchors[i - 1] >= 32);
  }
  const { state } = await alice.status();
  assert.ok(state.seq > 100);
});

test('only the manager anchors and only when due', async () => {
  const ctx = await setup(5);
  const { lib, alice } = ctx;
  const b = alice.devices.b;
  const found = await lib.cadence.anchorIfDue({
    store: alice.store,
    deviceId: b.deviceId,
    signPrivate: b.keys.signPrivate,
  });
  assert.equal(found, null);
  assert.equal(await lib.cadence.lastAnchor(alice.store), 0);
});

test('a long chain answers with an anchored proof a peer accepts', async () => {
  const ctx = await setup(100);
  const { lib, alice } = ctx;
  const plain = await respond(ctx, false);
  await assert.rejects(plain.make(), { code: 'auth/proof-size' });
  const { challenge, device, make, channel } = await respond(ctx, true);
  const answer = await make();
  assert.ok(answer.text.length < 65536);
  const issued = { challenge: challenge.text, issuedAt: NOW };
  const verify = (cache, anchors) =>
    lib.auth.verifyResponse({
      text: answer.text,
      issued,
      cache,
      now: NOW + 100,
      expect: { channel: lib.canonical.b64u(channel) },
      anchors,
    });
  const cache = lib.cache.createMembershipCache();
  await assert.rejects(verify(cache, true), { code: 'auth/anchor' });
  const source = lib.anchor.createAnchorBook();
  const { head } = await alice.store.status();
  await source.scan(alice.genesis.text, await alice.store.historyTo(head));
  const item = source.latest(alice.userId);
  cache.book.add(alice.userId, item.eventId, 'pairing', item.seq);
  await assert.rejects(verify(cache, false), { code: 'auth/unknown-user' });
  const done = await verify(cache, true);
  assert.equal(done.principal.deviceId, device.deviceId);
  assert.equal(done.principal.userId, alice.userId);
  assert.equal(cache.has(alice.userId), false);
});

test('a cache learns its anchor book from the chains it verifies', async () => {
  const { lib, alice } = await setup(70);
  const cache = lib.cache.createMembershipCache();
  assert.equal(cache.book.size(), 0);
  const { head } = await alice.store.status();
  const events = await alice.store.historyTo(head);
  const first = events.slice(0, 64);
  await cache.learn({ genesis: alice.genesis.text, events: first });
  const store = await cache.get(alice.userId);
  await store.submitChain(events.slice(64));
  await cache.observe(store);
  const latest = cache.book.latest(alice.userId);
  assert.equal(latest.source, 'verified');
  assert.equal(cache.book.trusts(alice.userId, latest.eventId), true);
});
