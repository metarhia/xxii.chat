'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');

const { INTERACTIVE } = build;

const text = (value) => new TextEncoder().encode(value);
const plain = (bytes) => new TextDecoder().decode(bytes);

const setup = async (labels = ['b']) => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  for (const label of labels) await alice.admit(label, INTERACTIVE);
  const scope = lib.scopes.personalScope(alice.userId);
  const resolve = build.resolverOf(alice);
  const rings = new Map([['a', lib.keyring.createKeyring()]]);
  const sender = await build.senderOf(alice, 'a');
  const groups = [{ state: await alice.state() }];
  const owner = alice.userId;
  const keyring = rings.get('a');
  const sent = await lib.envelopes.distribute({
    scope,
    owner,
    groups,
    keyring,
    sender,
  });
  for (const label of labels) {
    const ring = lib.keyring.createKeyring();
    rings.set(label, ring);
    const { deviceId } = alice.devices[label];
    const item = sent.envelopes.find((e) => e.recipient === deviceId);
    await lib.envelopes.acceptEnvelope({
      text: item.text,
      local: build.localOf(alice, label),
      resolve,
      keyring: ring,
    });
  }
  return { lib, alice, scope, resolve, rings, counters: new Map() };
};

const seal = async (ctx, label, body, extra = {}) => {
  const { lib, alice, scope, rings, counters } = ctx;
  const device = alice.devices[label];
  const ctr = (counters.get(label) ?? 0) + 1;
  counters.set(label, ctr);
  return lib.operations.sealOperation({
    keyring: rings.get(label),
    scope,
    state: await alice.state(),
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    type: 'delta',
    plaintext: text(body),
    ctr,
    ...extra,
  });
};

const replicaOf = (ctx, label, extra = {}) => {
  const { lib, alice, resolve, rings } = ctx;
  const log = lib.log.createLog(extra.log);
  const state = { log, done: [], values: new Map() };
  const context = {
    resolve,
    keyring: rings.get(label),
    validate: () => true,
    local: { userId: alice.userId, deviceId: alice.devices[label].deviceId },
    ...extra.context,
  };
  const apply =
    extra.apply ??
    ((opened) => {
      for (const dep of opened.header.deps) assert.equal(log.has(dep), true);
      state.done.push(opened.header.opId);
      state.values.set(opened.header.opId, plain(opened.plaintext));
    });
  state.options = { log, context, apply };
  state.ingest = (input, more = {}) =>
    lib.log.ingest({ ...state.options, text: input.text ?? input, ...more });
  return state;
};

test('identical bytes are idempotent, conflicting bytes refused', async () => {
  const ctx = await setup();
  const replica = replicaOf(ctx, 'b');
  const first = await seal(ctx, 'a', 'one');
  const one = await replica.ingest(first);
  assert.equal(one.result.status, 'applied');
  assert.deepEqual(one.applied, [first.opId]);
  const again = await replica.ingest(first);
  assert.equal(again.result.duplicate, true);
  assert.equal(again.result.status, 'applied');
  assert.deepEqual(again.applied, []);
  const clash = await seal(ctx, 'a', 'two', { opId: first.opId });
  const refused = await replica.ingest(clash);
  assert.deepEqual(
    [refused.result.status, refused.result.code],
    ['rejected', 'log/conflict'],
  );
  assert.deepEqual(replica.done, [first.opId]);
  assert.equal(replica.log.evidence().at(-1).kind, 'conflict');
  const other = await seal(ctx, 'b', 'same id other device', {
    opId: first.opId,
  });
  assert.equal((await replica.ingest(other)).result.status, 'applied');
  assert.equal(replica.done.length, 2);
});

test('rejections and quarantine are recorded and stay recorded', async () => {
  const ctx = await setup();
  const replica = replicaOf(ctx, 'b');
  const sealed = await seal(ctx, 'a', 'x');
  const record = JSON.parse(sealed.text);
  const start = record.ct.startsWith('A') ? 'B' : 'A';
  record.ct = start + record.ct.slice(1);
  const tampered = ctx.lib.canonical.canonicalText(record);
  const bad = await replica.ingest(tampered);
  assert.deepEqual(
    [bad.result.status, bad.result.code],
    ['rejected', 'op/signature'],
  );
  const garbage = await replica.ingest('not json');
  assert.deepEqual(
    [garbage.result.status, garbage.result.code, garbage.result.key],
    ['rejected', 'op/parse', null],
  );
  assert.equal(bad.result.key, null);
  const again = await replica.ingest(tampered);
  assert.equal(again.result.code, 'op/signature');
  assert.equal(replica.log.stats().entries, 0);
  const real = await replica.ingest(sealed);
  assert.equal(real.result.status, 'applied');
  const mine = await seal(ctx, 'b', 'made as a member');
  await ctx.alice.revoke('b');
  const held = await replica.ingest(mine);
  assert.deepEqual(
    [held.result.status, held.result.code],
    ['quarantined', 'op/revoked'],
  );
  assert.equal(replica.log.stats().quarantined, 1);
  assert.deepEqual(replica.done, [sealed.opId]);
  const kept = await replica.ingest(mine);
  assert.equal(kept.result.duplicate, true);
});

test('missing dependencies wait and are applied in causal order', async () => {
  const ctx = await setup();
  const accepted = new Set();
  const context = {
    validate: ({ header }) => header.deps.every((id) => accepted.has(id)),
  };
  const replica = replicaOf(ctx, 'b', { context });
  const apply = replica.options.apply;
  replica.options.apply = async (opened) => {
    await apply(opened);
    accepted.add(opened.header.opId);
  };
  const one = await seal(ctx, 'a', 'one');
  const two = await seal(ctx, 'a', 'two', { deps: [one.opId] });
  const three = await seal(ctx, 'a', 'three', { deps: [two.opId] });
  const late = await replica.ingest(three);
  assert.deepEqual([late.result.status, late.result.wait], ['pending', 'deps']);
  assert.equal((await replica.ingest(two)).result.status, 'pending');
  assert.equal(replica.log.stats().pending, 2);
  const last = await replica.ingest(one);
  assert.deepEqual(last.applied, [one.opId, two.opId, three.opId]);
  assert.equal(replica.log.stats().pending, 0);
  assert.equal(replica.log.stats().pendingBytes, 0);
  assert.deepEqual(replica.done, [one.opId, two.opId, three.opId]);
});

test('operations wait for keys and membership, then resume', async () => {
  const ctx = await setup();
  const { lib, alice, scope } = ctx;
  const empty = lib.keyring.createKeyring();
  const keyless = replicaOf(ctx, 'b', { context: { keyring: empty } });
  const sealed = await seal(ctx, 'a', 'needs a key');
  const waiting = await keyless.ingest(sealed);
  assert.deepEqual(
    [waiting.result.status, waiting.result.wait],
    ['pending', 'key'],
  );
  const ref = ctx.rings.get('b').latest(scope, alice.userId);
  await empty.add({
    scope,
    owner: alice.userId,
    epoch: ref.epoch,
    keyId: ref.keyId,
    key: ctx.rings.get('b').material(ref),
  });
  assert.equal((await lib.log.drain(keyless.options)).applied.length, 0);
  assert.equal(keyless.log.wake('key'), 1);
  const resumed = await lib.log.drain(keyless.options);
  assert.deepEqual(resumed.applied, [sealed.opId]);
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: alice.genesis.text });
  const short = await lib.store.openStore({ backend });
  const events = await alice.store.historyTo((await alice.status()).head);
  const behind = replicaOf(ctx, 'b', {
    context: { resolve: async () => short },
  });
  const newer = await seal(ctx, 'a', 'newer head');
  const unknown = await behind.ingest(newer);
  assert.deepEqual(
    [unknown.result.status, unknown.result.wait],
    ['pending', 'head'],
  );
  const twice = await behind.ingest(newer);
  assert.equal(twice.result.duplicate, true);
  assert.equal(behind.log.stats().pending, 1);
  for (const event of events) await short.submit(event);
  behind.log.wake('head');
  assert.equal((await lib.log.drain(behind.options)).applied.length, 1);
  assert.equal(behind.log.stats().pending, 0);
});

test('unverified entries survive a log export and restore', async () => {
  const ctx = await setup();
  const { lib, alice } = ctx;
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: alice.genesis.text });
  const short = await lib.store.openStore({ backend });
  const behind = replicaOf(ctx, 'b', {
    context: { resolve: async () => short },
  });
  const newer = await seal(ctx, 'a', 'newer head');
  const waiting = await behind.ingest(newer);
  assert.equal(waiting.result.status, 'pending');
  const saved = JSON.parse(JSON.stringify(behind.log.export()));
  assert.ok(saved.entries.some((entry) => entry.key.startsWith('pre/')));
  const again = lib.log.createLog({ snapshot: saved });
  assert.deepEqual(again.export().entries, saved.entries);
  assert.equal(again.stats().pending, 1);
});

test('the cursor never passes data that was not processed', async () => {
  const ctx = await setup();
  const failing = { broken: true };
  const replica = replicaOf(ctx, 'b', {
    apply: (opened) => {
      if (failing.broken) throw new Error('disk full');
      replica.done.push(opened.header.opId);
    },
  });
  const first = await seal(ctx, 'a', 'one');
  const second = await seal(ctx, 'a', 'two');
  const options = { source: 'relay', position: 0 };
  await assert.rejects(replica.ingest(first, options), /disk full/);
  assert.equal(replica.log.cursor('relay'), 0);
  assert.equal(replica.log.get(`${first.header.deviceId}/${first.opId}`), null);
  failing.broken = false;
  await replica.ingest(second, { source: 'relay', position: 1 });
  assert.equal(replica.log.cursor('relay'), 0);
  await replica.ingest(first, options);
  assert.equal(replica.log.cursor('relay'), 2);
  replica.log.mark('relay', 4);
  replica.log.mark('relay', 3);
  assert.equal(replica.log.cursor('relay'), 2);
  replica.log.mark('relay', 2);
  assert.equal(replica.log.cursor('relay'), 5);
  assert.equal(replica.log.cursor('other'), 0);
  const parse = await replica.ingest('junk', { source: 'relay', position: 5 });
  assert.equal(parse.result.status, 'rejected');
  assert.equal(replica.log.cursor('relay'), 6);
  const small = replicaOf(ctx, 'b', { log: { limits: { maxAhead: 2 } } });
  small.log.mark('s', 1);
  small.log.mark('s', 2);
  assert.throws(() => small.log.mark('s', 5), { code: 'log/ahead' });
});

test('advance joins processed positions up to the next gap', async () => {
  const lib = await build.load();
  const log = lib.log.createLog();
  for (const at of [2, 5, 4, 7]) log.mark('relay', at);
  assert.equal(log.advance('relay', 4), 6);
  assert.equal(log.advance('relay', 3), 6);
  const snapshot = log.export();
  const expected = { source: 'relay', done: 6, ahead: [7] };
  assert.deepEqual(snapshot.cursors, [expected]);
  const restored = lib.log.createLog({ snapshot });
  assert.equal(restored.mark('relay', 6), 8);
});

test('pending operations are bounded and overflow is quarantined', async () => {
  const ctx = await setup();
  const replica = replicaOf(ctx, 'b', { log: { limits: { maxPending: 3 } } });
  const root = await seal(ctx, 'a', 'root');
  const children = [];
  for (let i = 0; i < 5; i++) {
    children.push(await seal(ctx, 'a', `child ${i}`, { deps: [root.opId] }));
  }
  for (const child of children) await replica.ingest(child);
  const stats = replica.log.stats();
  assert.equal(stats.pending, 3);
  assert.equal(stats.quarantined, 2);
  const lost = replica.log.get(
    `${children[0].header.deviceId}/${children[0].opId}`,
  );
  assert.deepEqual([lost.status, lost.code], ['quarantined', 'log/overflow']);
  const done = await replica.ingest(root);
  assert.equal(done.applied.length, 4);
  await replica.ingest(children[0]);
  await replica.ingest(children[1]);
  assert.equal(replica.done.length, 6);
  assert.equal(replica.log.stats().pendingBytes, 0);
  const tight = replicaOf(ctx, 'b', {
    log: { limits: { maxPendingBytes: 10 } },
  });
  const kept = await tight.ingest(children[2]);
  assert.equal(kept.result.status, 'pending');
  assert.equal(tight.log.stats().pending, 1);
});

test('the log survives a restart with its pending data', async () => {
  const ctx = await setup();
  const replica = replicaOf(ctx, 'b');
  const one = await seal(ctx, 'a', 'one');
  const two = await seal(ctx, 'a', 'two', { deps: [one.opId] });
  await replica.ingest(two, { source: 'relay', position: 1 });
  const snapshot = JSON.parse(JSON.stringify(replica.log.export()));
  const reopened = replicaOf(ctx, 'b', { log: { snapshot } });
  assert.equal(reopened.log.stats().pending, 1);
  assert.equal(reopened.log.cursor('relay'), 0);
  const result = await reopened.ingest(one, { source: 'relay', position: 0 });
  assert.deepEqual(result.applied, [one.opId, two.opId]);
  assert.equal(reopened.log.cursor('relay'), 2);
  const repeat = await reopened.ingest(two);
  assert.equal(repeat.result.duplicate, true);
  const bad = { ...snapshot, entries: [{ ...snapshot.entries[0], key: 'x' }] };
  assert.throws(() => ctx.lib.log.createLog({ snapshot: bad }), {
    code: 'log/snapshot',
  });
});

test('a reused counter is kept as evidence without refusing data', async () => {
  const ctx = await setup();
  const replica = replicaOf(ctx, 'b');
  const first = await seal(ctx, 'a', 'one');
  const clone = await seal(ctx, 'a', 'two', { ctr: first.header.ctr });
  assert.equal((await replica.ingest(first)).result.status, 'applied');
  assert.equal((await replica.ingest(clone)).result.status, 'applied');
  const [item] = replica.log.evidence();
  assert.equal(item.kind, 'ctr-reuse');
  assert.equal(item.ctr, 1);
});

const shuffled = (items, seed) => {
  const list = items.slice();
  let state = seed;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
};

test('three devices converge under shuffled delivery', async () => {
  const ctx = await setup(['b', 'c']);
  const labels = ['a', 'b', 'c'];
  const all = [];
  const heads = new Map();
  for (let round = 0; round < 10; round++) {
    for (const label of labels) {
      const deps = [];
      if (heads.has(label)) deps.push(heads.get(label));
      const peer = labels[(labels.indexOf(label) + round) % 3];
      if (peer !== label && heads.has(peer)) deps.push(heads.get(peer));
      const unique = [...new Set(deps)].sort();
      const body = `${label}:${round}`;
      const sealed = await seal(ctx, label, body, { deps: unique });
      heads.set(label, sealed.opId);
      all.push(sealed);
    }
  }
  const replicas = labels.map((label) => replicaOf(ctx, label));
  for (const [index, replica] of replicas.entries()) {
    const order = shuffled(all, 7 + index);
    const dupes = shuffled(all, 99 + index).slice(0, 12);
    for (const sealed of [...order, ...dupes]) await replica.ingest(sealed);
  }
  const expected = all.map((item) => item.opId).sort();
  for (const replica of replicas) {
    assert.deepEqual(replica.done.toSorted(), expected);
    assert.equal(replica.done.length, all.length);
    assert.equal(replica.log.stats().pending, 0);
    assert.equal(replica.log.stats().rejected, 0);
  }
  const views = replicas.map((r) => [...r.values].sort().join('|'));
  assert.equal(new Set(views).size, 1);
  assert.notDeepEqual(replicas[0].done, replicas[1].done);
});
