'use strict';

const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const ORIGIN = 'https://chat.example';

const printOf = (pair) => `sha-256 ${new Array(32).fill(pair).join(':')}`;

const noteOf = (device, extra = {}) => ({
  device,
  state: 'linked',
  owner: 'b'.repeat(64),
  until: 0,
  protection: {
    hops: [
      {
        link: 'webrtc',
        network: true,
        encryption: 'dtls',
        authenticated: 'verified',
        name: 'peer',
        loopback: false,
        route: 'direct',
        fingerprints: { local: printOf('AA'), remote: printOf('BB') },
      },
    ],
    endpoint: {
      state: 'established',
      code: '',
      sealing: 'selected',
      binding: 'dtls',
      peer: { verified: true, credential: { secret: 1 } },
      exporter: 'SECRET',
    },
  },
  ...extra,
});

const lineOf = () => ({ deviceId: 'c'.repeat(64), name: 'Phone', userId: '' });

const bareService = async (clock) => {
  const { createPairingService } = await import(`${STATIC}pairing-service.js`);
  const seen = [];
  const service = createPairingService({
    identity: {},
    relay: { on: () => {} },
    journal: { entries: async () => [] },
    origin: ORIGIN,
    now: () => clock.time,
    broadcast: (name, data) => seen.push([name, data]),
  });
  return { service, seen };
};

test('the worker passes on the link notes of the leader, bounded', async () => {
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const device = 'c'.repeat(64);
  const notes = [noteOf(device), { device: 'x', state: 'linked' }];
  await service.api.peers({ devices: [lineOf()], notes });
  const [name, view] = seen.at(-1);
  assert.equal(name, 'link/state');
  assert.equal(view.notes.length, 1);
  assert.equal(view.notes[0].device, device);
  assert.equal(JSON.stringify(view).includes('SECRET'), false);
  assert.equal(JSON.stringify(view).includes('sha-256'), false);
  await service.api.peers({ devices: [lineOf()], notes: 'nope' });
  assert.deepEqual(seen.at(-1)[1].notes, []);
  await service.api.peers({ devices: [lineOf()], notes });
  assert.equal((await service.api.state()).notes.length, 1);
  clock.time += 29_000;
  assert.equal((await service.api.state()).notes.length, 1);
  clock.time += 2_000;
  assert.deepEqual((await service.api.state()).notes, []);
});

test('a retry asked by a tab goes to the leader as an event', async () => {
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const device = 'c'.repeat(64);
  assert.deepEqual(await service.api.retryLink({ device }), { sent: true });
  assert.deepEqual(seen.at(-1), ['link/retry', { device }]);
  const before = seen.length;
  const refused = await service.api.retryLink({ device: 'x' });
  assert.deepEqual(refused, { sent: false });
  assert.deepEqual(await service.api.retryLink(), { sent: false });
  assert.equal(seen.length, before);
});

const closing = (listener) => listener.listenerCount('close');

test('the notes go when the tab that reported them closes', async () => {
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const client = new EventEmitter();
  const device = 'c'.repeat(64);
  const notes = [noteOf(device)];
  await service.api.peers({ devices: [lineOf()], notes }, { client });
  assert.equal(seen.at(-1)[1].notes.length, 1);
  const before = seen.length;
  client.emit('close');
  assert.equal(seen.length, before + 1);
  assert.deepEqual(seen.at(-1), ['link/state', seen.at(-1)[1]]);
  assert.deepEqual(seen.at(-1)[1].notes, []);
  assert.deepEqual((await service.api.state()).notes, []);
  assert.equal(closing(client), 0);
  service.stop();
});

test('the notes go when the reporter falls silent', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const client = new EventEmitter();
  const notes = [noteOf('c'.repeat(64))];
  const report = () => service.api.peers({ devices: [], notes }, { client });
  await report();
  clock.time += 20_000;
  t.mock.timers.tick(20_000);
  assert.equal(seen.at(-1)[1].notes.length, 1);
  await report();
  clock.time += 20_000;
  t.mock.timers.tick(20_000);
  assert.equal(seen.at(-1)[1].notes.length, 1);
  const before = seen.length;
  clock.time += 10_000;
  t.mock.timers.tick(10_000);
  assert.equal(seen.length, before + 1);
  assert.deepEqual(seen.at(-1)[1].notes, []);
  clock.time += 60_000;
  t.mock.timers.tick(60_000);
  assert.equal(seen.length, before + 1);
  service.stop();
});

test('a report without notes needs no timer to stay empty', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const client = new EventEmitter();
  await service.api.peers({ devices: [], notes: [] }, { client });
  const before = seen.length;
  clock.time += 60_000;
  t.mock.timers.tick(60_000);
  assert.equal(seen.length, before);
  service.stop();
});

test('a new reporter replaces the notes of the old one', async () => {
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const first = new EventEmitter();
  const second = new EventEmitter();
  const one = 'c'.repeat(64);
  const two = 'd'.repeat(64);
  await service.api.peers(
    { devices: [], notes: [noteOf(one)] },
    { client: first },
  );
  await service.api.peers(
    { devices: [], notes: [noteOf(two)] },
    { client: second },
  );
  assert.deepEqual(
    seen.at(-1)[1].notes.map((note) => note.device),
    [two],
  );
  assert.equal(closing(first), 0);
  assert.equal(closing(second), 1);
  first.emit('close');
  assert.equal(seen.at(-1)[1].notes.length, 1);
  second.emit('close');
  assert.deepEqual(seen.at(-1)[1].notes, []);
  service.stop();
});

test('a retry for one device is passed on at most once a second', async () => {
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const device = 'c'.repeat(64);
  const other = 'd'.repeat(64);
  const events = () => seen.filter(([name]) => name === 'link/retry');
  assert.deepEqual(await service.api.retryLink({ device }), { sent: true });
  clock.time += 999;
  assert.deepEqual(await service.api.retryLink({ device }), { sent: false });
  assert.deepEqual(await service.api.retryLink({ device: other }), {
    sent: true,
  });
  assert.equal(events().length, 2);
  clock.time += 1;
  assert.deepEqual(await service.api.retryLink({ device }), { sent: true });
  assert.equal(events().length, 3);
});

test('the memory of recent retries stays bounded', async () => {
  const clock = { time: 1_000_000 };
  const { service, seen } = await bareService(clock);
  const sent = [];
  for (let i = 0; i < 200; i++) {
    const device = i.toString(16).padStart(64, '0');
    sent.push((await service.api.retryLink({ device })).sent);
  }
  const passed = sent.filter(Boolean).length;
  assert.ok(passed <= 64, String(passed));
  assert.ok(passed > 0);
  assert.equal(seen.filter(([name]) => name === 'link/retry').length, passed);
  clock.time += 1000;
  const fresh = 'e'.repeat(64);
  assert.deepEqual(await service.api.retryLink({ device: fresh }), {
    sent: true,
  });
});
