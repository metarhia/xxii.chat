'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/protected-build.js');

const SCOPE = `personal:${'a'.repeat(64)}`;
const ids = [];

const setup = async (options = {}) => {
  const lib = await build.load();
  for (let i = ids.length; i < 6; i++) {
    ids.push(await build.idOf(lib, `outbox-${i}`));
  }
  const clock = { time: 1000 };
  const outbox = lib.outbox.createOutbox({ now: () => clock.time, ...options });
  return { lib, clock, outbox };
};

const add = (outbox, i, text = `record ${i}`) =>
  outbox.enqueue({ opId: ids[i], scope: SCOPE, text });

test('an operation moves from committed to remotely applied', async () => {
  const { outbox } = await setup();
  assert.equal(add(outbox, 0).state, 'committed');
  assert.equal(outbox.attempt(ids[0]).state, 'queued');
  assert.equal(outbox.relayed(ids[0], 'relay-1').state, 'relayed');
  assert.equal(outbox.attempt(ids[0]).state, 'relayed');
  const view = outbox.remoteApplied(ids[0], 'd'.repeat(64));
  assert.equal(view.state, 'applied');
  assert.deepEqual(view.relays, ['relay-1']);
  assert.deepEqual(outbox.counts(), {
    committed: 0,
    queued: 0,
    relayed: 0,
    applied: 1,
    quarantined: 0,
  });
  assert.equal(outbox.prune(), 1);
  assert.equal(outbox.size(), 0);
});

test('ids are stable and equal retries are idempotent', async () => {
  const { outbox } = await setup();
  add(outbox, 0);
  outbox.attempt(ids[0]);
  const again = add(outbox, 0);
  assert.equal(again.state, 'queued');
  assert.equal(outbox.size(), 1);
  assert.throws(() => add(outbox, 0, 'other bytes'), {
    code: 'outbox/conflict',
  });
  assert.throws(() => outbox.enqueue({ opId: 'x', scope: SCOPE, text: 'a' }), {
    code: 'outbox/shape',
  });
  assert.throws(() => outbox.attempt(ids[3]), { code: 'outbox/unknown' });
});

test('direct delivery does not cancel a pending relay upload', async () => {
  const { lib, clock, outbox } = await setup({ relayAfterApply: true });
  add(outbox, 0);
  outbox.attempt(ids[0]);
  assert.equal(outbox.remoteApplied(ids[0], 'peer').state, 'applied');
  const resumed = lib.outbox.createOutbox({
    now: () => clock.time,
    relayAfterApply: true,
    snapshot: outbox.export(),
  });
  assert.equal(resumed.prune(), 0);
  assert.equal(resumed.nextDue(), 2000);
  clock.time += 2000;
  assert.equal(resumed.due()[0]?.opId, ids[0]);
  resumed.relayed(ids[0], 'server#1');
  assert.equal(resumed.nextDue(), null);
  assert.equal(resumed.prune(), 1);
});

test('a quarantine report holds the operation for a decision', async () => {
  const { outbox } = await setup();
  add(outbox, 0);
  const view = outbox.remoteQuarantined(ids[0], 'e'.repeat(64), 'op/revoked');
  assert.equal(view.state, 'quarantined');
  assert.equal(outbox.prune(), 0);
  assert.equal(outbox.remoteApplied(ids[0], 'f'.repeat(64)).state, 'applied');
  add(outbox, 1);
  outbox.remoteQuarantined(ids[1], 'e'.repeat(64), 'op/revoked');
  assert.throws(() => outbox.discard(ids[0]), { code: 'outbox/state' });
  outbox.discard(ids[1]);
  assert.equal(outbox.get(ids[1]), null);
});

test('the outbox is bounded and never drops unsent data', async () => {
  const { outbox } = await setup({ max: 3 });
  for (let i = 0; i < 3; i++) add(outbox, i);
  assert.throws(() => add(outbox, 3), { code: 'outbox/full' });
  assert.equal(outbox.size(), 3);
  outbox.remoteApplied(ids[0], 'd'.repeat(64));
  outbox.prune();
  add(outbox, 3);
  assert.equal(outbox.size(), 3);
  for (let i = 0; i < 64; i++) outbox.relayed(ids[1], `relay-${i}`);
  assert.throws(() => outbox.relayed(ids[1], 'one more'), {
    code: 'outbox/targets',
  });
});

test('retries back off on the injected clock', async () => {
  const { outbox, clock } = await setup();
  add(outbox, 0);
  add(outbox, 1);
  assert.deepEqual(
    outbox.due().map((item) => item.opId),
    [ids[0], ids[1]],
  );
  outbox.attempt(ids[0]);
  assert.deepEqual(
    outbox.due().map((item) => item.opId),
    [ids[1]],
  );
  clock.time += 2000;
  assert.deepEqual(
    outbox.due().map((item) => item.opId),
    [ids[0], ids[1]],
  );
  outbox.attempt(ids[0]);
  assert.equal(outbox.get(ids[0]).next, clock.time + 4000);
  outbox.relayed(ids[0], 'relay');
  clock.time += 10 ** 6;
  assert.deepEqual(
    outbox.due().map((item) => item.opId),
    [ids[1]],
  );
  assert.equal(outbox.due()[0].text, 'record 1');
  for (let i = 0; i < 40; i++) outbox.attempt(ids[1]);
  assert.equal(outbox.get(ids[1]).next, clock.time + 60000);
  assert.equal(outbox.due(1).length, 0);
});

test('the outbox survives a restart', async () => {
  const { lib, outbox, clock } = await setup();
  add(outbox, 0);
  add(outbox, 1);
  outbox.attempt(ids[0]);
  outbox.relayed(ids[0], 'relay');
  outbox.remoteQuarantined(ids[1], 'e'.repeat(64), 'op/revoked');
  const snapshot = JSON.parse(JSON.stringify(outbox.export()));
  const reopened = lib.outbox.createOutbox({ now: () => clock.time, snapshot });
  assert.deepEqual(reopened.list(), outbox.list());
  assert.equal(add(reopened, 0).state, 'relayed');
  assert.throws(
    () => lib.outbox.createOutbox({ snapshot: { ...snapshot, v: 9 } }),
    { code: 'outbox/snapshot' },
  );
});

test('batches keep queue order across retries and relays', async () => {
  const { clock, outbox } = await setup();
  for (const i of [4, 2, 0, 3, 1]) add(outbox, i);
  outbox.attempt(ids[4]);
  outbox.relayed(ids[2], 'a#1');
  outbox.remoteQuarantined(ids[0], 'a#', 'refused');
  outbox.remoteApplied(ids[3], 'peer');
  outbox.prune();
  add(outbox, 3);
  add(outbox, 1);
  const snapshot = outbox.export();
  const { outbox: restored } = await setup({ snapshot, now: () => clock.time });
  const batch = (limit, relay) =>
    restored.due(limit, relay).map(({ opId }) => opId);
  assert.deepEqual(batch(0, 'a#'), []);
  assert.deepEqual(batch(2, 'a#'), [ids[1], ids[3]]);
  assert.deepEqual(batch(2, 'b#'), [ids[2], ids[0]]);
  clock.time += 2000;
  assert.deepEqual(batch(2, 'a#'), [ids[4], ids[1]]);
  assert.deepEqual(restored.export(), snapshot);
});

test('restore keeps the last occurrence in delivery order', async () => {
  const { outbox } = await setup();
  add(outbox, 0);
  add(outbox, 1);
  const snapshot = outbox.export();
  const [first, second] = snapshot.entries;
  snapshot.entries.push(first);
  const { outbox: restored } = await setup({ snapshot });
  assert.deepEqual(
    restored.due(1).map(({ opId }) => opId),
    [ids[1]],
  );
  assert.deepEqual(restored.export().entries, [second, first]);
});
