'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');
const fakes = require('./fixtures/multi-device/op-store.js');

const { INTERACTIVE } = build;

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('c', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const server = fakes.createOpStore(lib, alice);
  const devices = {};
  for (const label of ['a', 'b', 'c', 's']) {
    const device = await build.createDevice(lib, alice, label);
    device.transport = server.transportFor(device);
    device.timers = fakes.createTimers();
    devices[label] = device;
  }
  return { lib, alice, server, ...devices, devices };
};

const boot = async (device) => {
  device.running = device.service({
    transport: device.transport,
    timers: device.timers,
    now: () => device.timers.clock.now,
  });
  await device.running.start();
  await fakes.settle();
  return device.running;
};

const syncOf = (device) => device.running.active().sync;

const round = async (list) => {
  for (const device of list) await syncOf(device).kick();
  await fakes.settle();
};

const write = (device, target, text, extra = {}) =>
  device.running.api.mutate({
    entity: 'note',
    target,
    fields: { text, ...extra },
  });

const viewOf = async (device) => {
  const { items } = await device.running.api.query({ entity: 'note' });
  return JSON.stringify(items.sort((x, y) => (x.id < y.id ? -1 : 1)));
};

const states = (device) => device.running.active().store.outbox.counts();

test('devices that edit offline converge after reconnecting', async () => {
  const ctx = await setup();
  const { a, b, c, server } = ctx;
  for (const device of [a, b, c]) await boot(device);
  await round([a, b, c]);
  await round([a, b, c]);
  for (const device of [b, c]) {
    assert.equal(device.running.active().keys.state().keys, 1);
  }
  for (const device of [a, b, c]) device.transport.online = false;
  await write(a, 'shared', 'a first', { mark: 'a' });
  await write(a, 'only-a', 'from a');
  await write(b, 'shared', 'b later', { mark: 'b' });
  await write(b, 'only-b', 'from b');
  await write(c, 'shared', 'c latest', { mark: 'c' });
  await write(c, 'only-c', 'from c');
  for (const device of [a, b, c]) {
    assert.equal(states(device).committed >= 2, true);
  }
  assert.equal(server.ops.length, 0);
  a.transport.shuffle = true;
  b.transport.duplicate = true;
  c.transport.shuffle = true;
  c.transport.duplicate = true;
  server.dropReply = 1;
  for (const device of [a, b, c]) device.transport.online = true;
  for (let i = 0; i < 4; i++) {
    await round([a, b, c]);
    await fakes.settle();
    for (const device of [a, b, c]) await device.timers.fire();
  }
  assert.equal(server.ops.length, 6);
  const view = await viewOf(a);
  assert.equal(await viewOf(b), view);
  assert.equal(await viewOf(c), view);
  assert.equal(JSON.parse(view).length, 4);
  for (const device of [a, b, c]) {
    const counts = states(device);
    assert.equal(counts.committed + counts.queued, 0);
    assert.equal(counts.applied, 2);
  }
  const text = JSON.stringify([server.ops, server.envelopes]);
  assert.equal(text.includes('from a'), false);
  assert.equal(text.includes('c latest'), false);
});

test('a restart in the middle of a push keeps the pending state', async () => {
  const ctx = await setup();
  const { a, b, server } = ctx;
  await boot(a);
  await boot(b);
  await round([a, b]);
  await round([b]);
  a.transport.online = false;
  for (const name of ['n1', 'n2', 'n3']) await write(a, name, name);
  a.transport.online = true;
  server.failAfter = 2;
  await syncOf(a).kick();
  assert.equal(server.ops.length, 2);
  assert.equal(states(a).relayed, 0);
  await a.running.stop();
  assert.equal(a.transport.online, true);
  assert.equal(server.listeners.has(a.entry.deviceId), false);
  server.failAfter = null;
  await boot(a);
  await syncOf(a).kick();
  assert.equal(states(a).committed + states(a).queued, 3);
  assert.equal(server.ops.length, 2);
  await a.timers.fire();
  await round([a]);
  assert.equal(server.ops.length, 3);
  assert.equal(states(a).relayed + states(a).applied, 3);
  await round([b]);
  assert.equal(await viewOf(b), await viewOf(a));
  assert.equal(JSON.parse(await viewOf(b)).length, 3);
});

test('a crash while applying pulled records is repeated safely', async () => {
  const ctx = await setup();
  const { a, b, server } = ctx;
  await boot(a);
  await boot(b);
  await round([a, b]);
  await round([b]);
  b.transport.online = false;
  for (const name of ['n1', 'n2']) await write(a, name, name);
  await round([a]);
  b.transport.online = true;
  const { recordFaults } = require('./fixtures/multi-device/storage.js');
  const faults = recordFaults(
    b.storage,
    (_, args) => args[2]?.entity === 'scope-state',
  );
  faults.arm(0);
  await syncOf(b).kick();
  faults.disarm();
  assert.equal(b.reports.length > 0, true);
  await syncOf(b).stop();
  b.locks = require('./fakes.js').createLocks();
  await boot(b);
  await round([b]);
  assert.equal(await viewOf(b), await viewOf(a));
  assert.equal(b.running.active().store.stats().applied, 2);
  const { source } = syncOf(b).state();
  assert.equal(b.running.active().store.cursor(source), 2);
  assert.equal(server.ops.length, 2);
});

test('a revoked device gets no new key and its late ops wait', async () => {
  const ctx = await setup();
  const { lib, alice, a, b, c, server } = ctx;
  for (const device of [a, b, c]) await boot(device);
  await round([a, b, c]);
  await round([a, b, c]);
  b.transport.online = false;
  await write(b, 'late', 'written offline by b');
  const [late] = b.running.active().store.outbox.due(10);
  await alice.revoke('b');
  await build.learn(lib, a);
  await build.learn(lib, c);
  await a.running.membershipChanged();
  await round([a, c]);
  const chain = ctx.a.running
    .active()
    .keyring.chain(lib.scopes.personalScope(alice.userId), alice.userId);
  assert.equal(chain.length >= 2, true);
  assert.equal(chain.at(-1).epoch, 1);
  const forB = server.envelopes.filter(
    (item) => item.recipient === b.entry.deviceId,
  );
  assert.equal(forB.length, 1);
  assert.equal(JSON.parse(forB[0].text).epoch, 0);
  b.transport.online = true;
  await syncOf(b).kick();
  assert.equal(b.running.state().sync.state, 'blocked');
  assert.equal(b.running.state().sync.code, 'auth/revoked');
  assert.equal(
    server.ops.some((item) => item.text === late.text),
    false,
  );
  server.inject(late.text);
  await round([a, c]);
  const held = a.running.active().store.stats();
  assert.equal(held.quarantined, 1);
  const seen = await a.running.api.query({ target: 'late' });
  assert.equal(seen.items[0].value, null);
  assert.equal(b.running.active().keys.state().keys, 1);
  await write(a, 'after', 'new key only');
  await round([a, c]);
  const after = await c.running.api.query({ target: 'after' });
  assert.equal(after.items[0].value.text, 'new key only');
  await build.learn(lib, b);
  const refused = write(b, 'again', 'x');
  await assert.rejects(refused, { code: 'personal/not-member' });
});

test('a storage device holds ciphertext and can not read it', async () => {
  const ctx = await setup();
  const { lib, alice, a, s, server } = ctx;
  await boot(a);
  await round([a]);
  await write(a, 'secret', 'the private sentence');
  await round([a]);
  const raw = await s.transport.pull({ after: 0, limit: 10 });
  assert.equal(raw.records.length, 1);
  assert.deepEqual(raw.envelopes, []);
  assert.equal(JSON.stringify(raw).includes('private sentence'), false);
  const opened = await lib.operations.openOperation({
    text: raw.records[0].text,
    resolve: async () => s.store,
    keyring: lib.keyring.createKeyring(),
    validate: () => true,
    local: { userId: alice.userId, deviceId: s.entry.deviceId },
  });
  assert.equal(opened.ok, false);
  assert.equal(opened.code, 'op/no-access');
  const own = await boot(s);
  assert.equal((await own.api.state()).state, 'no-access');
  assert.equal(server.pushes > 0, true);
});

test('retries back off, share one timer and leave no listener', async () => {
  const ctx = await setup();
  const { a, server } = ctx;
  a.transport.online = false;
  await boot(a);
  assert.equal(a.timers.tasks.size, 1);
  assert.equal(syncOf(a).state().state, 'offline');
  for (let i = 0; i < 4; i++) await a.timers.fire();
  const delays = a.timers.delays.slice(0, 5);
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000]);
  assert.equal(a.timers.tasks.size, 1);
  assert.equal(server.listeners.size, 1);
  a.transport.online = true;
  await a.timers.fire();
  const recovered = await fakes.until(() => syncOf(a).state().state === 'idle');
  assert.equal(recovered, true);
  assert.equal(syncOf(a).state().failures, 0);
  await a.running.stop();
  assert.equal(a.timers.tasks.size, 0);
  assert.equal(server.listeners.size, 0);
});

test('a server notification pulls without a manual kick', async () => {
  const ctx = await setup();
  const { a, b } = ctx;
  await boot(a);
  await boot(b);
  await round([a, b]);
  await round([b]);
  await write(a, 'live', 'pushed to b');
  const arrived = await fakes.until(async () => {
    const seen = await b.running.api.query({ target: 'live' });
    return seen.items[0].value !== null;
  });
  assert.equal(arrived, true);
  const seen = await b.running.api.query({ target: 'live' });
  assert.equal(seen.items[0].value.text, 'pushed to b');
});

test('an envelope the server cannot place yet is retried', async () => {
  const ctx = await setup();
  const { a, b, server } = ctx;
  server.lagging = 1000;
  await boot(a);
  await syncOf(a).kick();
  assert.equal(a.running.active().queue.size(), 2);
  server.lagging = 0;
  await a.timers.fire();
  await round([a]);
  assert.equal(a.running.active().queue.size(), 0);
  await boot(b);
  await round([b]);
  assert.equal(b.running.active().keys.state().keys, 1);
});

test('an envelope the server keeps refusing is dropped', async () => {
  const ctx = await setup();
  const { a, server } = ctx;
  server.lagging = 1000;
  await boot(a);
  for (let i = 0; i < 10; i++) {
    await syncOf(a).kick();
    await a.timers.fire();
  }
  assert.equal(a.running.active().queue.size(), 0);
});
