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

const setup = async () => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'gaps');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('c', INTERACTIVE);
  const server = fakes.createOpStore(lib, alice);
  const devices = {};
  for (const label of ['a', 'b', 'c']) {
    const device = await build.createDevice(lib, alice, label);
    device.transport = server.transportFor(device);
    device.timers = fakes.createTimers();
    devices[label] = device;
  }
  return { lib, alice, server, ...devices };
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

test('keys of one epoch are bounded per scope and owner', async () => {
  const lib = await build.load();
  const ring = lib.keyring.createKeyring();
  const scope = lib.scopes.personalScope('a'.repeat(64));
  const owner = 'a'.repeat(64);
  for (let i = 0; i < 32; i++) {
    await ring.generate({ scope, owner, epoch: 3 });
  }
  await assert.rejects(ring.generate({ scope, owner, epoch: 3 }), {
    code: 'keyring/epoch-full',
  });
  await ring.generate({ scope, owner, epoch: 4 });
  assert.equal(ring.chain(scope, owner).length, 33);
  assert.equal(ring.latest(scope, owner).epoch, 4);
});

test('the envelope cursor survives a restart', async () => {
  const ctx = await setup();
  const { a, b, c, server } = ctx;
  await boot(a);
  await boot(b);
  await boot(c);
  await a.running.active().sync.kick();
  await b.running.active().sync.kick();
  await c.running.active().sync.kick();
  assert.equal(b.running.active().keys.state().keys, 1);
  const seen = [];
  const pull = b.transport.pull;
  b.transport.pull = async (args) => {
    seen.push(args.envelopesAfter);
    return pull(args);
  };
  await b.running.stop();
  assert.ok(server.envelopes.length >= 2);
  await boot(b);
  await b.running.active().sync.kick();
  assert.ok(seen.length > 0);
  assert.ok(
    seen.every((value) => value > 0),
    JSON.stringify(seen),
  );
});

test('the cursor skips envelopes meant for other devices', async () => {
  const ctx = await setup();
  const { a, b, server } = ctx;
  await boot(a);
  await boot(b);
  await a.running.active().sync.kick();
  await b.running.active().sync.kick();
  const state = b.running.active().sync.state();
  assert.equal(state.envelopeCursor, server.envelopes.length);
  const stored = await b.running.active().sync.state();
  assert.equal(stored.failures, 0);
});
