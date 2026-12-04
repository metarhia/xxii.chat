'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/personal-build.js');
const fakes = require('./fixtures/multi-device/op-store.js');

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const lengthOf = async (user) => {
  const { head } = await user.store.status();
  return (await user.store.historyTo(head)).length;
};

const remoteOf = (lib, store) => {
  const sync = lib.sync.createMembershipSync({ members: async () => store });
  return { history: (args) => sync.serve(args), calls: 0 };
};

const load = async () => {
  const lib = await build.load();
  lib.sync = await import('../application/static/membership-sync.js');
  return lib;
};

const emptyOf = async (lib, user, count) => build.copyStore(lib, user, count);

test('a device fetches the history it does not know', async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-alice');
  await alice.admit('b', INTERACTIVE);
  const known = await lengthOf(alice);
  await alice.admit('c', INTERACTIVE);
  await alice.admit('d', INTERACTIVE);
  await alice.revoke('c');
  const store = await emptyOf(lib, alice, known);
  const learned = [];
  const sync = lib.sync.createMembershipSync({
    members: async () => store,
    onLearned: (info) => learned.push(info.learned),
  });
  const remote = remoteOf(lib, alice.store);
  const result = await sync.exchange(remote);
  assert.equal(result.learned, 3);
  assert.equal(result.relation, 'unknown');
  assert.deepEqual(learned, [3]);
  const mine = await store.status();
  const theirs = await alice.store.status();
  assert.equal(mine.head, theirs.head);
  assert.equal(mine.state.devices.size, theirs.state.devices.size);
  const again = await sync.exchange(remote);
  assert.equal(again.learned, 0);
  assert.deepEqual(learned, [3]);
});

test('a long history is fetched in pages', async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-long');
  for (let i = 0; i < 36; i++) {
    await alice.admit('d' + i, ['store-ciphertext'], 'none', 'server');
    if (i % 3 === 2) await alice.revoke('d' + (i - 1));
  }
  const length = await lengthOf(alice);
  assert.ok(length > 40);
  const store = await emptyOf(lib, alice, 0);
  const sync = lib.sync.createMembershipSync({ members: async () => store });
  const asked = [];
  const real = remoteOf(lib, alice.store);
  const remote = {
    history: (args) => {
      asked.push(args.after);
      return real.history({ ...args, limit: 8 });
    },
  };
  const result = await sync.exchange(remote);
  assert.ok(result.learned > 40);
  assert.ok(asked.length > 4);
  const mine = await store.status();
  assert.equal(mine.head, (await alice.store.status()).head);
});

test('a chain of another user is refused', async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-own');
  await alice.admit('b', INTERACTIVE);
  const mallory = await build.createUser(lib, 'ms-mallory');
  await mallory.admit('x', INTERACTIVE);
  await mallory.admit('y', INTERACTIVE);
  const store = await emptyOf(lib, alice);
  const sync = lib.sync.createMembershipSync({ members: async () => store });
  const remote = remoteOf(lib, mallory.store);
  await assert.rejects(sync.exchange(remote), {
    code: 'store/missing-predecessor',
  });
  const before = await alice.store.status();
  assert.equal((await store.status()).head, before.head);
});

test('a tampered event is refused and nothing is accepted', async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-tamper');
  await alice.admit('b', INTERACTIVE);
  const known = await lengthOf(alice);
  await alice.admit('c', INTERACTIVE);
  const store = await emptyOf(lib, alice, known);
  const real = remoteOf(lib, alice.store);
  const remote = {
    history: async (args) => {
      const page = await real.history(args);
      const events = page.events.map((text) => {
        const event = JSON.parse(text);
        const flip = event.sig.endsWith('A') ? 'B' : 'A';
        event.sig = event.sig.slice(0, -1) + flip;
        return lib.canonical.canonicalText(event);
      });
      return { ...page, events };
    },
  };
  const sync = lib.sync.createMembershipSync({ members: async () => store });
  await assert.rejects(sync.exchange(remote));
  const status = await store.status();
  assert.equal(status.state.devices.size, 2);
});

test('a forked chain becomes a conflict and stops distribution', async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-fork');
  await alice.admit('b', INTERACTIVE);
  const mine = await emptyOf(lib, alice);
  const theirs = await emptyOf(lib, alice);
  const { state } = await alice.store.status();
  const admin = alice.devices.a;
  const first = await build.deviceOf(lib, 'ms-fork-x', 'x', 'desktop');
  const second = await build.deviceOf(lib, 'ms-fork-y', 'y', 'desktop');
  const args = [lib, null, state, admin];
  const one = await build.admitStep(...args, first, INTERACTIVE, 'full', 90);
  const two = await build.admitStep(...args, second, INTERACTIVE, 'full', 91);
  await mine.submit(one.text);
  await theirs.submit(two.text);
  const seen = [];
  const sync = lib.sync.createMembershipSync({
    members: async () => mine,
    onLearned: (info) => seen.push(info),
  });
  const remote = remoteOf(lib, theirs);
  const result = await sync.exchange(remote);
  assert.ok(result.conflict !== null);
  assert.equal(result.conflict.kind, 'fork');
  const status = await mine.status();
  assert.equal(status.distribution, false);
  assert.equal(status.mutable, false);
  assert.equal(seen.length, 1);
});

test('a device that is ahead announces what the other lacks', async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-ahead');
  await alice.admit('b', INTERACTIVE);
  const known = await lengthOf(alice);
  const lagging = await emptyOf(lib, alice, known);
  await alice.admit('c', INTERACTIVE);
  await alice.revoke('b');
  const sent = [];
  const sync = lib.sync.createMembershipSync({
    members: async () => alice.store,
  });
  const real = remoteOf(lib, lagging);
  const remote = {
    history: real.history,
    announce: async ({ events }) => {
      sent.push(events.length);
      await lagging.submitChain(events);
    },
  };
  const result = await sync.exchange(remote);
  assert.equal(result.learned, 0);
  assert.deepEqual(sent, [2]);
  assert.equal(
    (await lagging.status()).head,
    (await alice.store.status()).head,
  );
});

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

const setup = async () => {
  const lib = await load();
  const alice = await build.createUser(lib, 'ms-svc');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('c', INTERACTIVE);
  const known = await lengthOf(alice);
  const members = await build.copyStore(lib, alice);
  const server = fakes.createOpStore(lib, alice, members);
  const devices = {};
  for (const label of ['a', 'b', 'c']) {
    const extra = label === 'b' ? { known } : {};
    const device = await build.createDevice(lib, alice, label, extra);
    device.transport = server.transportFor(device);
    device.timers = fakes.createTimers();
    devices[label] = device;
  }
  return { lib, alice, server, known, ...devices };
};

test('a service learns a new head through the server and rotates', async () => {
  const ctx = await setup();
  const { lib, alice, a, b, c, server } = ctx;
  for (const device of [a, b, c]) await boot(device);
  await a.running.active().sync.kick();
  await b.running.active().sync.kick();
  await c.running.active().sync.kick();
  await alice.admit('d', INTERACTIVE);
  await alice.revoke('c');
  await build.learn(lib, a);
  await a.running.membershipChanged();
  await a.running.active().sync.kick();
  assert.equal(
    (await server.members.status()).head,
    (await alice.store.status()).head,
  );
  const before = b.running.active().keys.state().epoch;
  await b.running.active().sync.kick();
  await fakes.settle();
  const learned = await b.store.status();
  assert.equal(learned.head, (await alice.store.status()).head);
  assert.ok(learned.state.revoked.has(c.entry.deviceId));
  const items = b.running.active().queue.list(100);
  assert.ok(items.every((item) => item.recipient !== c.entry.deviceId));
  const after = b.running.active().keys.state().epoch;
  assert.ok(after >= before);
});

test('a revoked device cannot use the server afterwards', async () => {
  const ctx = await setup();
  const { lib, alice, a, c } = ctx;
  await boot(a);
  await boot(c);
  await alice.revoke('c');
  await build.learn(lib, a);
  await a.running.membershipChanged();
  await a.running.active().sync.kick();
  await c.running.active().sync.kick();
  const state = c.running.active().sync.state();
  assert.ok(['blocked', 'failed'].includes(state.state));
});
