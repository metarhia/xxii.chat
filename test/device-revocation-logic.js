'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/revocation-kit.js');

const { seal, contextOf } = kit;

const ingestAll = async (ctx, label, store, log, ops, extra = {}) => {
  const replica = kit.newReplica(ctx.lib);
  const options = {
    log,
    context: contextOf(ctx, label, store, extra),
    apply: kit.applyTo(replica),
  };
  const results = [];
  for (const op of ops) {
    const { result } = await ctx.lib.log.ingest({ ...options, text: op.text });
    results.push(result);
  }
  return { replica, results, options };
};

const open = (ctx, label, store, op, extra = {}) =>
  ctx.lib.operations.openOperation({
    text: op.text,
    ...contextOf(ctx, label, store, extra),
  });

const entryOf = (ctx, op) => ({
  deviceId: ctx.alice.devices[op.label].deviceId,
  opId: op.opId,
  digest: op.digest,
});

test('inclusion proofs verify for every leaf and nothing else', async () => {
  const lib = await kit.load();
  const { createSet, verifyInclusion } = lib.checkpoint;
  const ctx = await kit.world(lib);
  const scope = ctx.scope;
  for (const size of [0, 1, 2, 3, 4, 5, 8, 13, 17]) {
    const entries = [];
    for (let i = 0; i < size; i++) {
      entries.push({
        deviceId: ctx.alice.devices.b.deviceId,
        opId: await kit.idOf(lib, 'leaf-' + i),
        digest: lib.canonical.hex(await kit.seedOf(lib, 'digest-' + i)),
      });
    }
    const shuffled = entries.toReversed();
    const set = await createSet({ scope, epoch: 0, entries });
    const again = await createSet({ scope, epoch: 0, entries: shuffled });
    assert.equal(set.root, again.root);
    assert.equal(set.count, size);
    for (const entry of entries) {
      const proof = set.prove(entry.deviceId, entry.opId, entry.digest);
      const options = { checkpoint: set, entry, proof };
      assert.equal(await verifyInclusion(options), true);
      const wrong = { ...entry, digest: '0'.repeat(64) };
      assert.equal(await verifyInclusion({ ...options, entry: wrong }), false);
      const moved = { ...proof, index: (proof.index + 1) % Math.max(size, 2) };
      const isMoved = moved.index !== proof.index && size > 1;
      if (isMoved) {
        const wrong = { ...options, proof: moved };
        assert.equal(await verifyInclusion(wrong), false);
      }
    }
  }
});

test('proofs are bound to scope, epoch and count', async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { createSet, verifyInclusion } = lib.checkpoint;
  const { deviceId } = ctx.alice.devices.b;
  const opId = await kit.idOf(lib, 'bound');
  const digest = '1'.repeat(64);
  const entry = { deviceId, opId, digest };
  const set = await createSet({ scope: ctx.scope, epoch: 0, entries: [entry] });
  const proof = set.prove(deviceId, opId, digest);
  const options = { checkpoint: set, entry, proof };
  assert.equal(await verifyInclusion(options), true);
  const other = lib.scopes.personalScope('f'.repeat(64));
  for (const change of [
    { scope: other },
    { epoch: 1 },
    { count: 2 },
    { root: '2'.repeat(64) },
  ]) {
    const checkpoint = { ...set, ...change };
    assert.equal(await verifyInclusion({ ...options, checkpoint }), false);
  }
  const long = { ...proof, path: ['3'.repeat(64)] };
  assert.equal(await verifyInclusion({ ...options, proof: long }), false);
  await assert.rejects(
    createSet({ scope: 'personal', epoch: 0, entries: [] }),
    { code: 'checkpoint/scope' },
  );
  const clash = { ...entry, digest: '4'.repeat(64) };
  await assert.rejects(
    createSet({ scope: ctx.scope, epoch: 0, entries: [entry, clash] }),
    { code: 'checkpoint/conflict' },
  );
});

test('only the current admin can sign a checkpoint', async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { alice } = ctx;
  const state = await alice.state();
  const b = alice.devices.b;
  const make = (extra) =>
    lib.checkpoint.issueCheckpoint({
      state,
      scope: ctx.scope,
      entries: [],
      time: kit.created + 9,
      ...extra,
    });
  await assert.rejects(
    make({ issuer: b.deviceId, signPrivate: b.keys.signPrivate }),
    { code: 'event/issuer' },
  );
  const a = alice.devices.a;
  await assert.rejects(
    make({ issuer: a.deviceId, signPrivate: b.keys.signPrivate }),
    { code: 'event/signature' },
  );
  await assert.rejects(
    make({ issuer: a.deviceId, signPrivate: a.keys.signPrivate, scope: 'x y' }),
    { code: 'checkpoint/scope' },
  );
  const issued = await make({
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
  });
  const forged = JSON.parse(issued.event.text);
  forged.payload.root = 'a'.repeat(64);
  const text = lib.canonical.canonicalText(forged);
  await assert.rejects(lib.membership.applyEvent(state, text), {
    code: 'event/signature',
  });
  const high = { ...issued.event.record.payload, epoch: state.epoch + 1 };
  await assert.rejects(
    lib.membership.createCheckpoint({
      state,
      issuer: a.deviceId,
      signPrivate: a.keys.signPrivate,
      time: kit.created + 9,
      ...high,
    }),
    { code: 'checkpoint/epoch' },
  );
});

test('the index keeps only verified checkpoints of the chain', async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { alice } = ctx;
  const first = await kit.checkpointAt(ctx, []);
  const wide = await kit.checkpointAt(ctx, [
    {
      deviceId: alice.devices.b.deviceId,
      opId: await kit.idOf(lib, 'x'),
      digest: '5'.repeat(64),
    },
  ]);
  const index = await kit.indexOf(lib, alice, alice.store);
  assert.equal(index.size(), 2);
  assert.equal(index.get(first.event.eventId).count, 0);
  assert.equal(index.get(wide.event.eventId).count, 1);
  assert.equal(index.list(ctx.scope).length, 2);
  assert.equal(index.list('personal:' + 'e'.repeat(64)).length, 0);
  const shortStore = await kit.storeAt(lib, alice, 2);
  const early = await kit.indexOf(lib, alice, shortStore);
  assert.equal(early.size(), 0);
  index.retain((id) => id === first.event.eventId);
  assert.equal(index.size(), 1);
});

const revoked = async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { alice } = ctx;
  const store = alice.store;
  const log = lib.log.createLog();
  const known = await seal(ctx, 'b', 'n1', 'first');
  const second = await seal(ctx, 'b', 'n2', 'second');
  const own = await seal(ctx, 'a', 'n3', 'admin');
  const done = await ingestAll(ctx, 'a', store, log, [known, second, own]);
  return { lib, ctx, log, known, second, own, done };
};

test('an operation covered by a checkpoint survives revocation', async () => {
  const { lib, ctx, log, known, second, own, done } = await revoked();
  const { alice } = ctx;
  const covered = kit.entriesOf(log, known.header.deviceId);
  assert.equal(covered.length, 2);
  const issued = await kit.checkpointAt(ctx, covered);
  await alice.revoke('b');
  const current = await alice.state();
  const now = { ...current, epoch: 0 };
  const late = await seal(ctx, 'b', 'n4', 'late', { state: now });
  assert.deepEqual(
    done.results.map((r) => r.status),
    ['applied', 'applied', 'applied'],
  );
  const index = await kit.indexOf(lib, alice, alice.store);
  const certifier = lib.checkpoint.createCertifier({ index });
  const proofs = [known, second].map((op) => {
    const entry = entryOf(ctx, op);
    const proof = issued.set.prove(entry.deviceId, entry.opId, entry.digest);
    return { ...entry, ...proof, checkpoint: issued.event.eventId };
  });
  const certified = certifier.certified;
  const before = await open(ctx, 'a', alice.store, known);
  assert.equal(before.code, 'op/revoked');
  for (const proof of proofs) assert.equal(certifier.addProof(proof), true);
  const fresh = await open(ctx, 'c', alice.store, known, { certified });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.sender.revokedAfter, true);
  const also = await open(ctx, 'c', alice.store, second, { certified });
  assert.equal(also.ok, true);
  const unseen = await open(ctx, 'c', alice.store, own, { certified });
  assert.equal(unseen.ok, true);
  assert.equal(unseen.sender.revokedAfter, false);
  const quarantined = await open(ctx, 'c', alice.store, late, { certified });
  assert.deepEqual(
    [quarantined.code, quarantined.disposition],
    ['op/not-member', 'reject'],
  );
});

test('a forged earlier time, counter or head proves nothing', async () => {
  const { lib, ctx, log, known } = await revoked();
  const { alice } = ctx;
  const stale = await alice.state();
  const covered = kit.entriesOf(log, known.header.deviceId);
  const issued = await kit.checkpointAt(ctx, covered);
  await alice.revoke('b');
  const forged = await seal(ctx, 'b', 'n9', 'forged', {
    state: stale,
    ctr: 1,
    time: 1,
  });
  assert.equal(forged.header.membershipHead, stale.head);
  assert.equal(forged.header.ctr, 1);
  const index = await kit.indexOf(lib, alice, alice.store);
  const certifier = lib.checkpoint.createCertifier({ index });
  const { certified } = certifier;
  const entry = entryOf(ctx, forged);
  const borrowed = issued.set.prove(
    known.header.deviceId,
    known.opId,
    known.digest,
  );
  const lent = { ...entry, ...borrowed, checkpoint: issued.event.eventId };
  assert.equal(certifier.addProof(lent), true);
  const result = await open(ctx, 'a', alice.store, forged, { certified });
  const verdict = [result.code, result.disposition];
  assert.deepEqual(verdict, ['op/revoked', 'quarantine']);
  assert.equal(result.authentic, true);
  const reuse = await seal(ctx, 'b', 'n1', 'rewritten', {
    state: stale,
    opId: known.opId,
    ctr: 99,
  });
  assert.notEqual(reuse.digest, known.digest);
  const kept = entryOf(ctx, known);
  const own = { ...kept, ...borrowed, checkpoint: issued.event.eventId };
  certifier.addProof(own);
  const swapped = await open(ctx, 'a', alice.store, reuse, { certified });
  assert.equal(swapped.code, 'op/revoked');
  const genuine = await open(ctx, 'a', alice.store, known, { certified });
  assert.equal(genuine.ok, true);
});

test('other scope and unknown checkpoints certify nothing', async () => {
  const { lib, ctx, log, known } = await revoked();
  const { alice } = ctx;
  const covered = kit.entriesOf(log, known.header.deviceId);
  const other = lib.scopes.personalScope('d'.repeat(64));
  const wrong = await kit.checkpointAt(ctx, covered, other);
  await alice.revoke('b');
  const index = await kit.indexOf(lib, alice, alice.store);
  const certifier = lib.checkpoint.createCertifier({ index });
  const entry = entryOf(ctx, known);
  const proof = wrong.set.prove(entry.deviceId, entry.opId, entry.digest);
  const wire = { ...entry, ...proof, checkpoint: wrong.event.eventId };
  assert.equal(certifier.addProof(wire), true);
  const { certified } = certifier;
  const held = await open(ctx, 'a', alice.store, known, { certified });
  assert.equal(held.code, 'op/revoked');
  const missing = { ...wire, checkpoint: 'c'.repeat(64) };
  const empty = lib.checkpoint.createCertifier({ index });
  empty.addProof(missing);
  const none = await open(ctx, 'a', alice.store, known, {
    certified: empty.certified,
  });
  assert.equal(none.code, 'op/revoked');
  index.retain(() => false);
  const gone = await open(ctx, 'a', alice.store, known, { certified });
  assert.equal(gone.code, 'op/revoked');
});

test('the full leaf list certifies without proofs', async () => {
  const { lib, ctx, log, known, second } = await revoked();
  const { alice } = ctx;
  const covered = kit.entriesOf(log, known.header.deviceId);
  const issued = await kit.checkpointAt(ctx, covered);
  await alice.revoke('b');
  const index = await kit.indexOf(lib, alice, alice.store);
  const certifier = lib.checkpoint.createCertifier({ index });
  const bad = covered.slice(1);
  assert.equal(await certifier.addSet(issued.event.eventId, bad), false);
  assert.equal(await certifier.addSet('9'.repeat(64), covered), false);
  assert.equal(await certifier.addSet(issued.event.eventId, covered), true);
  const { certified } = certifier;
  for (const op of [known, second]) {
    const result = await open(ctx, 'a', alice.store, op, { certified });
    assert.equal(result.ok, true);
  }
  const foreign = { ...known.header, userId: 'd'.repeat(64) };
  assert.equal(await certified(foreign, known.digest), false);
  assert.equal(await certified(known.header, 'not a digest'), false);
});

test('certified sees header and digest of revoked senders', async () => {
  const { ctx, known, own } = await revoked();
  const { alice } = ctx;
  await alice.revoke('b');
  const calls = [];
  const certified = (header, digest) => {
    calls.push([header.opId, digest]);
    return false;
  };
  const held = await open(ctx, 'a', alice.store, known, { certified });
  assert.equal(held.code, 'op/revoked');
  const fine = await open(ctx, 'a', alice.store, own, { certified });
  assert.equal(fine.ok, true);
  assert.deepEqual(calls, [[known.opId, known.digest]]);
});

test('the checkpoint fixture rebuilds and verifies independently', async () => {
  const fixture = require('./fixtures/multi-device/checkpoint.json');
  const { build } = require('./fixtures/multi-device/generate-checkpoint.js');
  assert.deepEqual(await build(), fixture);
  const lib = await kit.load();
  const index = lib.checkpoint.createIndex();
  const state = await index.scan(fixture.genesis, fixture.events);
  const item = index.get(fixture.checkpoint.eventId);
  assert.equal(item.root, fixture.checkpoint.root);
  assert.equal(item.issuer, fixture.devices.a);
  assert.equal(state.revoked.has(fixture.devices.b), true);
  const { entries } = fixture.checkpoint;
  const set = await lib.checkpoint.createSet({ ...item, entries });
  assert.equal(set.root, item.root);
  for (const proof of fixture.proofs) {
    const entry = {
      deviceId: proof.deviceId,
      opId: proof.opId,
      digest: proof.digest,
    };
    const verified = await lib.checkpoint.verifyInclusion({
      checkpoint: item,
      entry,
      proof,
    });
    assert.equal(verified, true);
  }
  const tampered = { ...fixture.proofs[0], digest: '0'.repeat(64) };
  const entry = { ...tampered };
  const failed = await lib.checkpoint.verifyInclusion({
    checkpoint: item,
    entry,
    proof: tampered,
  });
  assert.equal(failed, false);
});

const resign = async (ctx, label, record) => {
  const { lib } = ctx;
  const body = { ...record };
  delete body.sig;
  const { signPrivate } = ctx.alice.devices[label].keys;
  const sig = await lib.operation.signOperation(signPrivate, body);
  return lib.canonical.canonicalText({ ...body, sig });
};

const editOf = (ctx, op, change) => {
  const record = JSON.parse(op.text);
  change(record);
  return record;
};

const classify = (ctx, label, store, text, extra = {}) =>
  ctx.lib.revocation.classifyOperation({
    text,
    ...contextOf(ctx, label, store, extra),
  });

test('late operations are classified for validity and recovery', async () => {
  const { lib, ctx, log, known, second, own } = await revoked();
  const { alice } = ctx;
  const covered = kit.entriesOf(log, known.header.deviceId);
  const issued = await kit.checkpointAt(ctx, covered);
  await alice.revoke('b');
  const store = alice.store;
  const index = await kit.indexOf(lib, alice, store);
  const certifier = lib.checkpoint.createCertifier({ index });
  await certifier.addSet(issued.event.eventId, covered);
  const { certified } = certifier;
  const current = await alice.state();
  const stale = { ...current, epoch: 0 };
  const late = await seal(ctx, 'b', 'n7', 'late', { state: stale });
  const verdicts = new Map();
  for (const [name, op] of [
    ['own', own],
    ['known', known],
    ['second', second],
    ['late', late],
  ]) {
    verdicts.set(name, await classify(ctx, 'a', store, op.text, { certified }));
  }
  assert.equal(verdicts.get('own').kind, 'valid');
  assert.equal(verdicts.get('known').kind, 'historical');
  assert.equal(verdicts.get('second').kind, 'historical');
  assert.equal(verdicts.get('late').kind, 'reject');
  assert.equal(verdicts.get('late').code, 'op/not-member');
  const head = (await alice.store.status()).state;
  const early = await seal(ctx, 'b', 'n8', 'concurrent', {
    state: { ...head, epoch: 0, head: known.header.membershipHead },
  });
  const held = await classify(ctx, 'a', store, early.text, { certified });
  assert.equal(held.kind, 'quarantine');
  assert.equal(held.recoverable, true);
  assert.equal(held.code, 'op/revoked');
  assert.equal(held.authentic, true);
});

test('broken late operations are rejected, not recoverable', async () => {
  const { lib, ctx, known } = await revoked();
  const { alice } = ctx;
  const stale = await alice.state();
  const mine = await seal(ctx, 'b', 'n5', 'mine', { state: stale });
  await alice.revoke('b');
  const store = alice.store;
  const flip = editOf(ctx, mine, (r) => {
    const letter = r.sig[10] === 'A' ? 'B' : 'A';
    r.sig = r.sig.slice(0, 10) + letter + r.sig.slice(11);
  });
  const other = lib.scopes.personalScope('9'.repeat(64));
  const scoped = await resign(
    ctx,
    'b',
    editOf(ctx, mine, (r) => (r.scope = other)),
  );
  const garbled = await resign(
    ctx,
    'b',
    editOf(ctx, mine, (r) => {
      r.ct = r.ct.slice(0, -4) + (r.ct.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    }),
  );
  const cases = [
    ['bad signature', lib.canonical.canonicalText(flip), 'op/signature'],
    ['impossible scope', scoped, 'op/scope'],
    ['truncated', mine.text.slice(0, 40), 'op/parse'],
    ['unreadable payload', garbled, 'op/decrypt'],
  ];
  for (const [name, text, code] of cases) {
    const result = await classify(ctx, 'a', store, text);
    assert.equal(result.kind, 'reject', name);
    assert.equal(result.code, code, name);
    assert.equal(result.recoverable, false, name);
  }
  const invalid = await classify(ctx, 'a', store, mine.text, {
    validate: () => 'owner',
  });
  assert.deepEqual([invalid.kind, invalid.code], ['reject', 'op/invalid']);
  const fine = await classify(ctx, 'a', store, mine.text);
  assert.deepEqual([fine.kind, fine.recoverable], ['quarantine', true]);
  const blind = await classify(ctx, 'a', store, mine.text, {
    keyring: lib.keyring.createKeyring(),
    local: undefined,
  });
  assert.deepEqual([blind.kind, blind.recoverable], ['quarantine', true]);
  assert.equal(known.header.deviceId, mine.header.deviceId);
});

const partitioned = async () => {
  const lib = await kit.load();
  const ctx = await kit.world(lib);
  const { alice } = ctx;
  const b1 = await seal(ctx, 'b', 'n1', 'b one');
  const b2 = await seal(ctx, 'b', 'n2', 'b two');
  const b3 = await seal(ctx, 'b', 'n3', 'b three', { time: 5000 });
  const a1 = await seal(ctx, 'a', 'n4', 'admin');
  const c1 = await seal(ctx, 'c', 'n3', 'c edits n3', { time: 6000 });
  const c2 = await seal(ctx, 'c', 'n5', 'c after b3', { deps: [b3.opId] });
  const ops = [b1, b2, a1, b3, c1, c2];
  const stale = await kit.storeAt(lib, alice);
  const logC = lib.log.createLog();
  const replicaC = kit.newReplica(lib);
  const applyC = kit.applyTo(replicaC);
  for (const op of ops) {
    const context = contextOf(ctx, 'c', stale);
    const text = op.text;
    await lib.log.ingest({ log: logC, text, context, apply: applyC });
  }
  const logA = lib.log.createLog();
  const replicaA = kit.newReplica(lib);
  const contextA = contextOf(ctx, 'a', alice.store);
  for (const op of [b1, b2, a1]) {
    const options = { log: logA, context: contextA, text: op.text };
    await lib.log.ingest({ ...options, apply: kit.applyTo(replicaA) });
  }
  const covered = kit.entriesOf(logA, alice.devices.b.deviceId);
  const issued = await kit.checkpointAt(ctx, covered);
  await alice.revoke('b');
  const texts = new Map(ops.map((op) => [op.key, op.text]));
  const state = await alice.state();
  return { lib, ctx, ops, logC, replicaC, issued, covered, texts, state };
};

const certifierFor = async (world, entries) => {
  const { lib, ctx, issued } = world;
  const index = await kit.indexOf(lib, ctx.alice, ctx.alice.store);
  const certifier = lib.checkpoint.createCertifier({ index });
  assert.equal(await certifier.addSet(issued.event.eventId, entries), true);
  return certifier;
};

const validReplica = async (world, ops) => {
  const { lib, ctx } = world;
  const fresh = kit.newReplica(lib);
  const log = lib.log.createLog();
  const certifier = await certifierFor(world, world.covered);
  const context = contextOf(ctx, 'a', ctx.alice.store, {
    certified: certifier.certified,
  });
  for (const op of ops) {
    const apply = kit.applyTo(fresh);
    await lib.log.ingest({ log, text: op.text, context, apply });
  }
  return fresh;
};

test('a partitioned replica is rebuilt from valid history only', async () => {
  const world = await partitioned();
  const { lib, ctx, ops, logC, replicaC, texts, state } = world;
  const [b1, b2, a1, b3, c1, c2] = ops;
  assert.equal(logC.stats().applied, 6);
  assert.equal(kit.viewOf(replicaC)['notes:n3'].includes('c edits'), true);
  const certifier = await certifierFor(world, world.covered);
  const { certified } = certifier;
  const options = {
    snapshot: logC.export(),
    state,
    scope: ctx.scope,
    userId: ctx.alice.userId,
    certified,
    texts,
  };
  const result = await lib.revocation.reconcile(options);
  assert.deepEqual(result.verdict.uncertain, [b3.key]);
  assert.deepEqual(result.verdict.blocked, [c2.key]);
  assert.deepEqual(
    result.verdict.certain,
    [b1, b2, a1, c1].map((op) => op.key).sort(),
  );
  const moved = new Map(result.moved.map((m) => [m.key, m]));
  assert.equal(moved.get(b3.key).status, 'quarantined');
  assert.equal(moved.get(c2.key).status, 'pending');
  const next = lib.log.createLog({ snapshot: result.snapshot });
  assert.equal(next.has(b3.opId), false);
  assert.equal(next.has(b1.opId), true);
  assert.equal(next.get(b3.key).status, 'quarantined');
  assert.equal(next.stats().pending, 1);
  const rebuilt = kit.newReplica(lib);
  const outcome = await lib.revocation.rebuild({
    plan: result.plan,
    source: (key) => texts.get(key) ?? null,
    context: contextOf(ctx, 'a', ctx.alice.store, { certified }),
    apply: kit.applyTo(rebuilt),
  });
  assert.equal(outcome.complete, true);
  assert.equal(outcome.applied.length, 4);
  const reference = await validReplica(world, [b1, b2, a1, c1]);
  assert.deepEqual(kit.viewOf(rebuilt), kit.viewOf(reference));
  assert.notDeepEqual(kit.viewOf(rebuilt), kit.viewOf(replicaC));
  assert.equal(kit.viewOf(rebuilt)['notes:n3'].includes('c edits'), true);
  assert.equal(kit.viewOf(rebuilt)['notes:n3'].includes('b three'), false);
});

test('the rebuild plan does not depend on log order', async () => {
  const world = await partitioned();
  const { lib, ctx, logC, texts, state } = world;
  const certifier = await certifierFor(world, world.covered);
  const base = {
    state,
    scope: ctx.scope,
    userId: ctx.alice.userId,
    certified: certifier.certified,
    texts,
  };
  const snapshot = logC.export();
  const shuffled = { ...snapshot, entries: snapshot.entries.toReversed() };
  const one = await lib.revocation.reconcile({ ...base, snapshot });
  const two = await lib.revocation.reconcile({ ...base, snapshot: shuffled });
  assert.deepEqual(one.plan.order, two.plan.order);
  assert.deepEqual(one.verdict, two.verdict);
  const empty = new Map();
  const nothing = await lib.revocation.reconcile({
    ...base,
    snapshot,
    texts: empty,
  });
  const code = nothing.moved.map((m) => [m.status, m.code]).sort();
  assert.deepEqual(code, [
    ['quarantined', 'log/blocked'],
    ['quarantined', 'op/revoked'],
  ]);
});

test('rebuild reports missing, altered and unreadable records', async () => {
  const world = await partitioned();
  const { lib, ctx, ops, logC, texts, state } = world;
  const certifier = await certifierFor(world, world.covered);
  const { certified } = certifier;
  const verdict = await lib.revocation.reviewLog({
    snapshot: logC.export(),
    state,
    scope: ctx.scope,
    userId: ctx.alice.userId,
    certified,
  });
  const plan = lib.revocation.planRebuild(logC.export(), verdict);
  const [b1, b2, a1] = ops;
  const source = (key) => {
    if (key === b1.key) return null;
    if (key === b2.key) return texts.get(a1.key);
    return texts.get(key);
  };
  const context = contextOf(ctx, 'a', ctx.alice.store, {
    certified,
    validate: () => 'no',
  });
  const applied = [];
  const outcome = await lib.revocation.rebuild({
    plan,
    source,
    context,
    apply: (opened) => applied.push(opened.header.opId),
  });
  assert.equal(outcome.complete, false);
  assert.deepEqual(outcome.missing, [b1.key]);
  assert.deepEqual(outcome.mismatched, [b2.key]);
  assert.equal(outcome.failed.length, 2);
  assert.deepEqual(applied, []);
});

test('a later checkpoint releases a held operation', async () => {
  const world = await partitioned();
  const { lib, ctx, ops, logC, texts } = world;
  const { alice } = ctx;
  const b3 = ops[3];
  const c2 = ops[5];
  const first = await certifierFor(world, world.covered);
  const state = await alice.state();
  const base = {
    state,
    scope: ctx.scope,
    userId: alice.userId,
    texts,
  };
  const snapshot = logC.export();
  const done = await lib.revocation.reconcile({
    ...base,
    snapshot,
    certified: first.certified,
  });
  const log = lib.log.createLog({ snapshot: done.snapshot });
  assert.equal(log.has(b3.opId), false);
  const all = [...world.covered, entryOf(ctx, b3)];
  const second = await kit.checkpointAt(ctx, all);
  const index = await kit.indexOf(lib, alice, alice.store);
  const wider = lib.checkpoint.createCertifier({ index });
  assert.equal(await wider.addSet(second.event.eventId, all), true);
  const released = await lib.revocation.releaseLog({
    snapshot: done.snapshot,
    scope: ctx.scope,
    userId: alice.userId,
    certified: wider.certified,
  });
  assert.deepEqual(released.released, [b3.key]);
  const again = lib.log.createLog({ snapshot: released.snapshot });
  const replica = kit.newReplica(lib);
  const context = contextOf(ctx, 'c', alice.store, {
    certified: wider.certified,
  });
  const drained = await lib.log.drain({
    log: again,
    context,
    apply: kit.applyTo(replica),
  });
  assert.equal(again.has(b3.opId), true);
  const status = again.get(b3.key);
  assert.equal(status.status, 'applied');
  assert.equal(again.get(c2.key).status, 'applied');
  assert.equal(drained.applied.length, 2);
  const view = kit.viewOf(replica);
  assert.equal(view['notes:n3'].includes('b three'), true);
  assert.equal(view['notes:n5'].includes('c after'), true);
});
