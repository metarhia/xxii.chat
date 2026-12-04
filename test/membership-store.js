'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/membership-build.js');

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  return '';
};

const setup = async () => {
  const lib = await build.addStore(await build.load());
  const chain = await build.chain(lib);
  const backend = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend, genesis: chain.w.genesis.text });
  const store = await lib.store.openStore({ backend });
  return { lib, backend, store, ...chain };
};

const feed = async (store, events, count) => {
  for (const text of events.slice(0, count)) {
    const result = await store.submit(text);
    assert.equal(result.status, 'accepted');
  }
};

const reopen = (lib, backend) => lib.store.openStore({ backend });

const twoAdmits = async (lib, w, state) => {
  const { a, c, n } = w.devices;
  const perms = ['relay'];
  const one = await build.admitStep(lib, w, state, a, c, perms, 'none', 30);
  const two = await build.admitStep(lib, w, state, a, n, perms, 'none', 31);
  return [one, two];
};

const readIds = async (w, events) => {
  const lib = await build.load();
  const replay = await lib.membership.replay(w.genesis.text, events);
  return replay.ids;
};

test('a store needs an authenticated genesis before use', async () => {
  const lib = await build.addStore(await build.load());
  const { w } = await build.chain(lib);
  const backend = lib.store.createMemoryBackend();
  const closed = lib.store.openStore({ backend });
  assert.equal(await errorOf(closed), 'store/uninitialized');
  const wrong = lib.store.initStore({
    backend,
    genesis: w.genesis.text,
    expectedUserId: 'f'.repeat(64),
  });
  assert.equal(await errorOf(wrong), 'store/user-mismatch');
  const text = w.genesis.text;
  const expectedUserId = w.genesis.userId;
  await lib.store.initStore({ backend, genesis: text, expectedUserId });
  await lib.store.initStore({ backend, genesis: text, expectedUserId });
  const forged = JSON.parse(text);
  forged.created += 1;
  const bad = lib.store.initStore({ backend, genesis: forged });
  assert.ok((await errorOf(bad)).startsWith('genesis/'));
  const other = await build.world(lib);
  const b = other.devices.b;
  const second = await lib.records.createGenesis({
    device: b.body,
    signPrivate: b.keys.signPrivate,
    created: build.created,
    nonce: new Uint8Array(16),
  });
  const conflict = lib.store.initStore({ backend, genesis: second.text });
  assert.equal(await errorOf(conflict), 'store/genesis-conflict');
  const store = await lib.store.openStore({ backend });
  assert.equal((await store.status()).seq, 0);
});

test('accepted events persist and survive a restart', async () => {
  const { lib, backend, store, events, state } = await setup();
  await feed(store, events, events.length);
  const status = await store.status();
  assert.equal(status.head, state.head);
  assert.equal(status.seq, 8);
  assert.equal(status.count, 8);
  assert.equal(status.conflict, null);
  assert.equal(status.mutable, true);
  const again = await reopen(lib, backend);
  const restored = await again.status();
  assert.equal(restored.head, state.head);
  assert.equal(restored.state.admin, state.admin);
  assert.deepEqual(
    [...restored.state.devices.keys()],
    [...state.devices.keys()],
  );
});

test('submissions are idempotent by event id', async () => {
  const { backend, store, events } = await setup();
  await feed(store, events, 3);
  const before = backend.data.get('log');
  const result = await store.submit(events[1]);
  assert.equal(result.status, 'duplicate');
  assert.equal(result.seq, 3);
  assert.equal(backend.data.get('log'), before);
  const last = await store.submit(events[2]);
  assert.equal(last.status, 'duplicate');
});

test('unknown heads are accepted only with the missing history', async () => {
  const { store, events, w } = await setup();
  const gap = await store.submit(events[2]).catch((error) => error);
  assert.equal(gap.code, 'store/missing-predecessor');
  assert.equal(gap.missing, (await readIds(w, events))[1]);
  assert.equal((await store.status()).seq, 0);
  assert.equal(await store.assessHead(gap.missing), 'unknown');
  const result = await store.submitChain(events.slice(0, 3));
  assert.deepEqual(
    result.results.map((item) => item.status),
    ['accepted', 'accepted', 'accepted'],
  );
  assert.equal(result.seq, 3);
  const limit = store.submitChain(new Array(65).fill(events[0]));
  assert.equal(await errorOf(limit), 'store/chain-limit');
});

test('invalid events are rejected and not stored', async () => {
  const { lib, backend, store, events } = await setup();
  await feed(store, events, 2);
  const record = JSON.parse(events[2]);
  record.payload.perms = ['read-personal'];
  const text = lib.canonical.canonicalText(record);
  assert.equal(await errorOf(store.submit(text)), 'event/signature');
  assert.equal((await store.status()).count, 2);
  assert.equal(backend.data.get('log').split('\n').length, 3);
});

test('head assessment distinguishes current, behind and unknown', async () => {
  const { store, events, w } = await setup();
  const ids = await readIds(w, events);
  await feed(store, events, 4);
  assert.equal(await store.assessHead(ids[3]), 'current');
  assert.equal(await store.assessHead(ids[1]), 'behind');
  assert.equal(await store.assessHead('9'.repeat(64)), 'unknown');
  const history = await store.historyTo(ids[2]);
  assert.deepEqual(history, events.slice(0, 3));
});

test('a rolled back log is detected and refused', async () => {
  const { lib, backend, store, events } = await setup();
  await feed(store, events, 6);
  const older = backend.data.get('log').split('\n').slice(0, 3).join('\n');
  backend.data.set('log', older + '\n');
  assert.equal(await errorOf(reopen(lib, backend)), 'store/rollback');
  assert.equal(await errorOf(store.status()), 'store/rollback');
  backend.data.set('log', '');
  assert.equal(await errorOf(reopen(lib, backend)), 'store/rollback');
});

test('an edited or reordered log is refused', async () => {
  const { lib, backend, store, events } = await setup();
  await feed(store, events, 4);
  const lines = backend.data.get('log').split('\n');
  const swapped = [lines[1], lines[0], lines[2], lines[3], ''].join('\n');
  const fresh = lib.store.createMemoryBackend();
  fresh.data.set('genesis', backend.data.get('genesis'));
  fresh.data.set('log', swapped);
  assert.equal(await errorOf(reopen(lib, fresh)), 'store/corrupt');
  const tampered = lines.slice();
  tampered[2] = tampered[2].replace('"seq":3', '"seq":4');
  fresh.data.set('log', tampered.join('\n'));
  assert.ok(await errorOf(reopen(lib, fresh)));
  const torn = lines.slice(0, 3).join('\n') + '\n{"v"';
  fresh.data.set('log', torn);
  assert.equal(await errorOf(reopen(lib, fresh)), 'store/torn-log');
});

test('the event is durable before submit resolves', async () => {
  const { lib, backend, events, w } = await setup();
  const wrapped = build.faulty(backend);
  const store = await lib.store.openStore({ backend: wrapped.backend });
  await feed(store, events, 2);
  wrapped.control.failAt = wrapped.control.writes + 1;
  const failure = await store.submit(events[2]).catch((error) => error);
  assert.equal(failure.message, 'injected failure');
  assert.ok(wrapped.control.failed);
  const log = backend.data.get('log');
  assert.equal(log.split('\n').length, 3);
  const retry = await reopen(lib, backend);
  const result = await retry.submit(events[2]);
  assert.equal(result.status, 'accepted');
  assert.ok(w);
});

test('a crash between append and meta update is repaired', async () => {
  const { lib, backend, events } = await setup();
  const wrapped = build.faulty(backend);
  const store = await lib.store.openStore({ backend: wrapped.backend });
  await feed(store, events, 2);
  wrapped.control.failAt = wrapped.control.writes + 2;
  const failure = await store.submit(events[2]).catch((error) => error);
  assert.equal(failure.message, 'injected failure');
  assert.equal(backend.data.get('log').split('\n').length, 4);
  const meta = JSON.parse(backend.data.get('meta'));
  assert.equal(meta.count, 2);
  const retry = await reopen(lib, backend);
  const status = await retry.status();
  assert.equal(status.seq, 3);
  assert.equal(JSON.parse(backend.data.get('meta')).count, 3);
  const duplicate = await retry.submit(events[2]);
  assert.equal(duplicate.status, 'duplicate');
});

test('every single write failure leaves a consistent store', async () => {
  const { lib, events } = await setup();
  for (let failAt = 1; failAt <= 7; failAt++) {
    for (const after of [false, true]) {
      const raw = lib.store.createMemoryBackend();
      const { w } = await build.chain(lib);
      await lib.store.initStore({ backend: raw, genesis: w.genesis.text });
      const wrapped = build.faulty(raw);
      Object.assign(wrapped.control, { failAt, after });
      const opened = lib.store.openStore({ backend: wrapped.backend });
      const store = await opened.catch(() => null);
      for (const text of events.slice(0, 3)) {
        await store?.submit(text).catch(() => null);
      }
      assert.ok(wrapped.control.failed, `${failAt} ${after}`);
      const reopened = await reopen(lib, raw);
      for (const text of events.slice(0, 3)) await reopened.submit(text);
      const status = await reopened.status();
      assert.equal(status.seq, 3, `${failAt} ${after}`);
      assert.equal(status.count, 3);
      assert.equal(status.conflict, null);
    }
  }
});

test('fork evidence is kept and independent of arrival order', async () => {
  const { lib, backend, store, events, w, states } = await setup();
  await feed(store, events, 1);
  const [one, two] = await twoAdmits(lib, w, states[0]);
  await store.submit(one.text);
  await store.submit(two.text);
  const status = await store.status();
  assert.equal(status.conflict.kind, 'fork');
  assert.equal(status.conflict.at, states[0].head);
  assert.deepEqual(status.conflict.events, [one.eventId, two.eventId].sort());
  assert.equal(status.mutable, false);
  assert.equal(status.distribution, false);
  assert.equal(status.head, states[0].head);
  assert.equal(status.seq, 1);
  assert.equal(status.state.devices.size, 2);
  const reversed = lib.store.createMemoryBackend();
  await lib.store.initStore({ backend: reversed, genesis: w.genesis.text });
  const other = await lib.store.openStore({ backend: reversed });
  await feed(other, events, 1);
  await other.submit(two.text);
  await other.submit(one.text);
  const swapped = await other.status();
  assert.deepEqual(swapped.conflict, status.conflict);
  assert.equal(swapped.head, status.head);
  const local = store.submit(events[1], { local: true });
  assert.equal(await errorOf(local), 'store/conflict');
  const again = await reopen(lib, backend);
  assert.deepEqual((await again.status()).conflict, status.conflict);
});

test('events on either fork branch are kept as evidence', async () => {
  const { lib, store, events, w, states } = await setup();
  await feed(store, events, 1);
  const [one, two] = await twoAdmits(lib, w, states[0]);
  await store.submit(one.text);
  await store.submit(two.text);
  const { a } = w.devices;
  const follow = await lib.membership.createPermissions({
    state: one.state,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: w.devices.c.deviceId,
    perms: ['relay', 'send-message'],
    time: build.created + 40,
  });
  const result = await store.submit(follow.text);
  assert.equal(result.status, 'conflict');
  assert.equal(result.conflict.tips.length, 2);
  assert.equal(result.mutable, false);
});

test('conflicting administrative transfers are reported as such', async () => {
  const { lib, store, events, w, states } = await setup();
  const { a, b, c } = w.devices;
  await feed(store, events, 2);
  const state = states[1];
  const toB = await build.transferStep(lib, state, a, b, 50);
  const toC = await build.transferStep(lib, state, a, c, 51);
  await store.submit(toB.text);
  const second = await store.submit(toC.text);
  assert.equal(second.conflict.kind, 'transfer');
  assert.equal(second.distribution, false);
  assert.equal(second.state.admin, a.deviceId);
});

test('restored admin storage double signing is a fork', async () => {
  const { lib, store, events, w, states } = await setup();
  const { a, c } = w.devices;
  await feed(store, events, 3);
  const restored = states[1];
  const revoke = await lib.membership.createRevoke({
    state: restored,
    issuer: a.deviceId,
    signPrivate: a.keys.signPrivate,
    device: c.deviceId,
    reason: 'lost',
    time: build.created + 60,
  });
  const result = await store.submit(revoke.text);
  assert.equal(result.conflict.kind, 'fork');
  assert.equal(result.conflict.at, states[1].head);
  assert.equal(result.seq, 2);
});

test('concurrent submissions are serialized by the lock', async () => {
  const { lib, backend, store, events } = await setup();
  const lock = lib.store.queueLock();
  const [first, other] = await Promise.all([
    lib.store.openStore({ backend, lock }),
    lib.store.openStore({ backend, lock }),
  ]);
  assert.ok(store);
  const results = await Promise.all([
    first.submit(events[0]),
    other.submit(events[0]),
    first.submit(events[1]),
    other.submit(events[1]),
  ]);
  const statuses = results.map((item) => item.status).sort();
  assert.deepEqual(statuses, [
    'accepted',
    'accepted',
    'duplicate',
    'duplicate',
  ]);
  assert.equal((await other.status()).seq, 2);
  assert.equal(backend.data.get('log').split('\n').length, 3);
});

test('two instances sharing one lock stay consistent', async () => {
  const { lib, backend, events } = await setup();
  const lock = lib.store.queueLock();
  const first = await lib.store.openStore({ backend, lock });
  const second = await lib.store.openStore({ backend, lock });
  await first.submit(events[0]);
  const seen = await second.status();
  assert.equal(seen.seq, 1);
  await second.submit(events[1]);
  assert.equal((await first.status()).seq, 2);
  await Promise.all(events.slice(2).map((text) => first.submit(text)));
  const results = await second.status();
  assert.ok(results.seq >= 2);
});

test('inspect relates a claimed head to the canonical one', async () => {
  const { store, w, events } = await setup();
  await feed(store, events, 3);
  const lib = await build.load();
  const replay = await lib.membership.replay(w.genesis.text, events);
  const [first, , third] = replay.ids;
  const current = await store.inspect(third);
  assert.equal(current.relation, 'current');
  assert.equal(current.known.seq, 3);
  assert.equal(current.head, third);
  const behind = await store.inspect(first);
  assert.equal(behind.relation, 'behind');
  assert.equal(behind.known.seq, 1);
  assert.equal(behind.state.seq, 3);
  const unknown = await store.inspect('a'.repeat(64));
  assert.equal(unknown.relation, 'unknown');
  assert.equal(unknown.known, null);
  const start = await store.inspect(w.genesis.userId);
  assert.equal(start.relation, 'behind');
  assert.equal(start.known.seq, 0);
});
