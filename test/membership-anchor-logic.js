'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/revocation-kit.js');

const NOW = 1700000100000;

const toggle =
  (lib, alice, count, every = 32) =>
  async () => {
    const admin = alice.devices.a;
    const full = kit.INTERACTIVE;
    const less = full.filter((perm) => perm !== 'relay');
    for (let i = 0; i < count; i++) {
      await alice.setPerms('b', i % 2 === 0 ? less : full);
      const state = await alice.state();
      if (state.seq % every === 0) {
        const made = await lib.anchor.createAnchorEvent({
          state,
          issuer: admin.deviceId,
          signPrivate: admin.keys.signPrivate,
          time: kit.created + 5000 + i,
        });
        await alice.store.submit(made.text);
      }
    }
  };

const longChain = async () => {
  const lib = await kit.load();
  const alice = await kit.createUser(lib, 'anchor');
  await alice.admit('b', kit.INTERACTIVE);
  await toggle(lib, alice, 150)();
  const { head } = await alice.store.status();
  const events = await alice.store.historyTo(head);
  const state = await alice.state();
  return { lib, alice, events, state };
};

const summary = (lib, state) => lib.membership.stateSummary(state);

test('a state snapshot restores exactly', async () => {
  const { lib, alice, state } = await longChain();
  const snapshot = lib.anchor.snapshotOf(state);
  const restored = await lib.anchor.restoreState(snapshot);
  assert.deepEqual(summary(lib, restored), summary(lib, state));
  assert.deepEqual(lib.anchor.snapshotOf(restored), snapshot);
  const digest = await lib.anchor.digestOfSnapshot(snapshot);
  assert.equal(digest, await lib.anchor.digestOfSnapshot(snapshot));
  const edits = [
    (s) => (s.epoch += 1),
    (s) => s.revoked.push('f'.repeat(64)),
    (s) => (s.devices[0].perms = ['relay']),
    (s) => (s.admin = alice.devices.b.deviceId),
    (s) => (s.extra = 1),
    (s) => s.devices.reverse(),
  ];
  const original = await lib.anchor.digestOfSnapshot(snapshot);
  for (const edit of edits) {
    const copy = JSON.parse(JSON.stringify(snapshot));
    edit(copy);
    const restored = await lib.anchor.restoreState(copy).catch(() => null);
    const digest = await lib.anchor.digestOfSnapshot(copy);
    assert.notEqual(digest, original);
    assert.equal(restored === null || restored.userId === state.userId, true);
  }
});

test('a long chain needs an anchor, a short suffix proves it', async () => {
  const { lib, alice, events, state } = await longChain();
  assert.ok(events.length > 150);
  const challenge = await lib.auth.createChallenge({
    role: 'server',
    audience: await lib.auth.originAudience('https://chat.example'),
  });
  const channel = new Uint8Array(32).fill(3);
  const device = alice.devices.b;
  const answer = (withProof) =>
    lib.auth.answerChallenge({
      challenge: challenge.text,
      keys: { deviceId: device.deviceId, ...device.keys },
      descriptor: device.record,
      genesis: alice.genesis.text,
      store: alice.store,
      channel,
      withProof,
    });
  await assert.rejects(answer(true), { code: 'auth/proof-size' });
  const plain = await answer(false);
  const proof = await lib.anchor.proveAnchored({
    genesis: alice.genesis.text,
    events,
  });
  assert.ok(proof.events.length <= lib.anchor.MAX_SUFFIX);
  const verify = (cache) =>
    lib.auth.verifyResponse({
      text: plain.text,
      issued: { challenge: challenge.text, issuedAt: NOW },
      cache,
      now: NOW + 100,
      expect: { channel: lib.canonical.b64u(channel) },
    });
  const blank = { get: async () => null };
  await assert.rejects(verify(blank), { code: 'auth/unknown-user' });
  const book = lib.anchor.createAnchorBook();
  await assert.rejects(lib.anchor.openAnchored({ book, proof }), {
    code: 'anchor/untrusted',
  });
  const mark = lib.anchor.createAnchorBook();
  await mark.scan(alice.genesis.text, events);
  const item = mark.latest(alice.userId);
  assert.equal(item.source, 'verified');
  book.add(alice.userId, item.eventId, 'pairing', item.seq);
  const view = await lib.anchor.openAnchored({ book, proof });
  const cache = { get: async () => view };
  const result = await verify(cache);
  assert.equal(result.principal.deviceId, device.deviceId);
  assert.equal(result.principal.userId, alice.userId);
  const status = await view.status();
  assert.deepEqual(summary(lib, status.state), summary(lib, state));
  const old = await view.inspect(alice.userId);
  assert.equal(old.relation, 'unknown');
  await assert.rejects(view.historyTo(status.head), { code: 'anchor/history' });
});

test('trust comes only from verified history or a paired peer', async () => {
  const { lib, alice, events } = await longChain();
  const proof = await lib.anchor.proveAnchored({
    genesis: alice.genesis.text,
    events,
  });
  const book = lib.anchor.createAnchorBook();
  const { eventId } = await lib.membership.readEvent(proof.checkpoint);
  assert.throws(() => book.add(alice.userId, eventId, 'relay'), {
    code: 'anchor/source',
  });
  assert.throws(() => book.add(alice.userId, 'nope', 'pairing'), {
    code: 'anchor/source',
  });
  assert.equal(book.trusts(alice.userId, eventId), false);
  book.add(alice.userId, eventId, 'pairing', 1);
  assert.equal(book.trusts(alice.userId, eventId), true);
  assert.equal(book.trusts('e'.repeat(64), eventId), false);
  const saved = lib.anchor.createAnchorBook({ snapshot: book.export() });
  assert.equal(saved.trusts(alice.userId, eventId), true);
  const view = await lib.anchor.openAnchored({ book: saved, proof });
  assert.equal((await view.status()).userId, alice.userId);
  const small = lib.anchor.createAnchorBook({ perUser: 2, maxUsers: 2 });
  const ids = ['1', '2', '3'].map((c) => c.repeat(64));
  ids.forEach((id, i) => small.add(alice.userId, id, 'pinned', i));
  assert.equal(small.trusts(alice.userId, ids[0]), false);
  assert.equal(small.trusts(alice.userId, ids[2]), true);
  for (const user of ['4', '5', '6']) {
    small.add(user.repeat(64), ids[0], 'pinned');
  }
  assert.equal(small.size(), 2);
});

test('forged snapshots, checkpoints and suffixes are refused', async () => {
  const { lib, alice, events } = await longChain();
  const proof = await lib.anchor.proveAnchored({
    genesis: alice.genesis.text,
    events,
  });
  const { eventId } = await lib.membership.readEvent(proof.checkpoint);
  const book = lib.anchor.createAnchorBook();
  book.add(alice.userId, eventId, 'pinned');
  const open = (change) =>
    lib.anchor.openAnchored({ book, proof: { ...proof, ...change } });
  const copy = () => JSON.parse(JSON.stringify(proof.state));
  const widened = copy();
  widened.devices[0].perms = ['relay'];
  await assert.rejects(open({ state: widened }), { code: 'anchor/state' });
  const rolled = copy();
  rolled.seq -= 1;
  await assert.rejects(open({ state: rolled }), { code: 'anchor/state' });
  const forged = JSON.parse(proof.checkpoint);
  forged.payload.root = 'a'.repeat(64);
  const text = lib.canonical.canonicalText(forged);
  await assert.rejects(open({ checkpoint: text }), {
    code: 'anchor/untrusted',
  });
  const wrongKind = events.find((e) => JSON.parse(e).action === 'permissions');
  await assert.rejects(open({ checkpoint: wrongKind }), {
    code: 'anchor/checkpoint',
  });
  assert.ok(proof.events.length > 1);
  const bad = JSON.parse(proof.events[0]);
  bad.sig =
    bad.sig.slice(0, 10) +
    (bad.sig[10] === 'A' ? 'B' : 'A') +
    bad.sig.slice(11);
  const tampered = lib.canonical.canonicalText(bad);
  const swapped = [tampered, ...proof.events.slice(1)];
  await assert.rejects(open({ events: swapped }), { code: 'event/signature' });
  const gap = proof.events.slice(1);
  await assert.rejects(open({ events: gap }), { code: 'event/prev' });
  const long = new Array(lib.anchor.MAX_SUFFIX + 1).fill(events[0]);
  await assert.rejects(open({ events: long }), { code: 'anchor/size' });
  const tooFar = await lib.anchor.proveAnchored({
    genesis: alice.genesis.text,
    events,
    maxSuffix: 0,
  });
  assert.equal(tooFar === null || tooFar.events.length === 0, true);
});

test('anchors are due on a cadence and continue the chain', async () => {
  const { lib, alice, state } = await longChain();
  assert.equal(lib.anchor.dueAnchor(state, 0, 32), true);
  assert.equal(lib.anchor.dueAnchor(state, state.seq - 5, 32), false);
  const { head } = await alice.store.status();
  const events = await alice.store.historyTo(head);
  const book = lib.anchor.createAnchorBook();
  await book.scan(alice.genesis.text, events);
  const proof = await lib.anchor.proveAnchored({
    genesis: alice.genesis.text,
    events,
  });
  const view = await lib.anchor.openAnchored({ book, proof });
  const status = await view.status();
  const before = status.seq;
  const less = kit.INTERACTIVE.filter((perm) => perm !== 'receive-call');
  await alice.setPerms('b', less);
  const next = await alice.store.historyTo((await alice.store.status()).head);
  const extended = await view.extend(next.slice(-1));
  assert.equal(extended.seq, before + 1);
  assert.equal(extended.head, (await alice.store.status()).head);
  const fresh = await alice.store.status();
  assert.deepEqual(summary(lib, extended.state), summary(lib, fresh.state));
});

test('without any anchor the full chain is still required', async () => {
  const lib = await kit.load();
  const alice = await kit.createUser(lib, 'plain');
  await alice.admit('b', kit.INTERACTIVE);
  const { head } = await alice.store.status();
  const events = await alice.store.historyTo(head);
  const none = await lib.anchor.proveAnchored({
    genesis: alice.genesis.text,
    events,
  });
  assert.equal(none, null);
});
