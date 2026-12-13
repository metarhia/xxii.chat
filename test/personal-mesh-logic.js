'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const build = require('./fixtures/multi-device/protected-build.js');

const load = () => import('../application/static/personal-mesh.js');
const admin = () => import('../application/static/device-admin.js');

test('mesh pins follow only verified local device admission', async () => {
  const { Mesh } = await import('../application/static/mesh.js');
  const deviceId = 'c'.repeat(64);
  const own = { userId: 'a'.repeat(64), deviceId: 'd'.repeat(64) };
  const former = 'b'.repeat(64);
  let membership = { userId: own.userId, state: 'ready', conflict: null };
  const mesh = new Mesh({ identity: { membership: async () => membership } });
  mesh.local = own;
  mesh.pins.set(deviceId, former);
  membership.devices = [];
  assert.deepEqual(await mesh.expected(deviceId), { deviceId, userId: former });
  membership = { ...membership, userId: former, devices: [{ deviceId }] };
  assert.deepEqual(await mesh.expected(deviceId), { deviceId, userId: former });
  membership = {
    ...membership,
    userId: own.userId,
    conflict: { kind: 'fork' },
  };
  assert.deepEqual(await mesh.expected(deviceId), { deviceId, userId: former });
  membership = { ...membership, conflict: null };
  assert.deepEqual(await mesh.expected(deviceId), {
    deviceId,
    userId: own.userId,
  });
  assert.equal(mesh.pins.get(deviceId), own.userId);
});

const setup = async () => {
  const { bindWorker } = await load();
  const mesh = new EventEmitter();
  mesh.local = { userId: 'u1', deviceId: 'd0' };
  mesh.devices = [
    { deviceId: 'd1', userId: 'u1', name: 'Phone' },
    { deviceId: 'x1', userId: 'u2', name: 'Contact' },
  ];
  mesh.reachable = () => mesh.devices;
  mesh.board = new EventEmitter();
  mesh.listed = [{ device: 'd1', state: 'linked' }];
  mesh.notes = () => mesh.listed;
  mesh.retried = [];
  mesh.retry = async (device) => mesh.retried.push(device);
  mesh.sent = [];
  mesh.dropped = [];
  mesh.paired = [];
  mesh.syncOut = (message) => mesh.sent.push(message);
  mesh.dropDevice = (device) => mesh.dropped.push(device);
  mesh.pairingOut = (message) => mesh.paired.push(message);
  const link = new EventEmitter();
  link.reported = [];
  link.inbounds = [];
  link.peers = async (args) => link.reported.push(args);
  link.inbound = async (args) => link.inbounds.push(args);
  const peersync = new EventEmitter();
  peersync.reported = [];
  peersync.frames = [];
  peersync.devices = async (args) => peersync.reported.push(args);
  peersync.frame = async (args) => peersync.frames.push(args);
  const bind = () => bindWorker({ mesh, link, peersync, interval: 3600000 });
  return { mesh, link, peersync, bind };
};

test('pairing and sync report distinct link payloads', async (t) => {
  const { mesh, link, peersync, bind } = await setup();
  t.after(bind());
  assert.deepEqual(link.reported[0].devices, mesh.devices);
  assert.deepEqual(peersync.reported[0], { devices: ['d1'], others: ['x1'] });
  mesh.emit('links');
  assert.equal(link.reported.length, 2);
  assert.equal(peersync.reported.length, 2);
});

test('the notes of the mesh go to the worker with the devices', async (t) => {
  const { mesh, link, bind } = await setup();
  t.after(bind());
  assert.deepEqual(link.reported[0].notes, mesh.listed);
  mesh.listed = [{ device: 'd1', state: 'failed' }];
  mesh.emit('links');
  assert.deepEqual(link.reported[1].notes, mesh.listed);
});

test('a change of a link entry is reported once, soon', async (t) => {
  const { mesh, link, bind } = await setup();
  t.after(bind());
  const before = link.reported.length;
  mesh.board.emit('update', 'swarm:a');
  mesh.board.emit('update', 'connecting:d1');
  mesh.board.emit('update', 'failed:d1');
  mesh.board.emit('update', 'mesh:d1');
  await Promise.resolve();
  assert.equal(link.reported.length, before + 1);
  await Promise.resolve();
  assert.equal(link.reported.length, before + 1);
});

test('a retry asked through the worker is run by the mesh', async (t) => {
  const { mesh, link, bind } = await setup();
  const stop = bind();
  t.after(stop);
  link.emit('retry', { device: 'd1' });
  link.emit('retry', null);
  link.emit('retry', { device: 7 });
  assert.deepEqual(mesh.retried, ['d1']);
  stop();
  link.emit('retry', { device: 'd1' });
  assert.deepEqual(mesh.retried, ['d1']);
  assert.equal(link.listenerCount('retry'), 0);
  assert.equal(mesh.board.listenerCount('update'), 0);
});

test('stopping a leader removes registrations before rebinding', async (t) => {
  const { mesh, link, peersync, bind } = await setup();
  bind()();
  mesh.emit('links');
  assert.equal(link.reported.length, 1);
  assert.equal(peersync.reported.length, 1);
  assert.equal(mesh.listenerCount('links'), 0);
  assert.equal(mesh.listenerCount('sync'), 0);
  assert.equal(mesh.listenerCount('pairing'), 0);
  assert.equal(link.listenerCount('outbound'), 0);
  assert.equal(peersync.listenerCount('outbound'), 0);
  assert.equal(peersync.listenerCount('denied'), 0);
  t.after(bind());
  mesh.emit('links');
  assert.equal(link.reported.length, 3);
  assert.equal(peersync.reported.length, 3);
});

test('pairing and sync frames cross between the mesh and worker', async (t) => {
  const { mesh, link, peersync, bind } = await setup();
  t.after(bind());
  mesh.emit('sync', { from: 'd1', text: '{"t":"hello"}' });
  assert.deepEqual(peersync.frames, [{ from: 'd1', text: '{"t":"hello"}' }]);
  peersync.emit('outbound', { device: 'd1', text: 'out' });
  assert.deepEqual(mesh.sent, [{ device: 'd1', text: 'out' }]);
  peersync.emit('denied', { device: 'd1' });
  assert.deepEqual(mesh.dropped, ['d1']);
  const incoming = { from: 'a', kind: 'message', id: 'i', text: 't' };
  mesh.emit('pairing', incoming);
  assert.deepEqual(link.inbounds, [incoming]);
  const outgoing = { device: 'b', kind: 'closed', id: 'i', text: '' };
  link.emit('outbound', outgoing);
  assert.deepEqual(mesh.paired, [outgoing]);
});

const adminOf = async (label = 'a') => {
  const lib = await build.load();
  const alice = await build.createUser(lib, 'adm');
  const perms = [
    'read-direct',
    'read-personal',
    'receive-call',
    'relay',
    'send-message',
    'store-ciphertext',
    'write-personal',
  ];
  await alice.admit('b', perms);
  await alice.admit('c', perms);
  const device = alice.devices[label];
  const events = [];
  const identity = {
    api: {
      identity: async () => ({
        userId: alice.userId,
        deviceId: device.deviceId,
      }),
    },
    use: async (task) => task({ signPrivate: device.keys.signPrivate }),
    useMembership: async (task) => task(alice.store),
  };
  const { createDeviceAdmin } = await admin();
  const service = createDeviceAdmin({
    identity,
    onChanged: async () => void events.push('changed'),
  });
  return { alice, service, events };
};

test('the admin device revokes another device', async () => {
  const { alice, service, events } = await adminOf();
  const target = alice.devices.b.deviceId;
  const done = await service.revoke({ deviceId: target, reason: 'lost' });
  assert.equal(done.status, 'accepted');
  const { state } = await alice.store.status();
  assert.ok(state.revoked.has(target));
  assert.ok(!state.devices.has(target));
  assert.deepEqual(events, ['changed']);
});

test('revocation is admin only and narrow', async () => {
  const { alice, service } = await adminOf();
  const own = alice.devices.a.deviceId;
  const b = alice.devices.b.deviceId;
  await assert.rejects(service.revoke({ deviceId: own }), {
    code: 'admin/self',
  });
  await assert.rejects(service.revoke({ deviceId: 'f'.repeat(64) }), {
    code: 'admin/unknown',
  });
  await assert.rejects(service.revoke({ deviceId: 'nope' }), {
    code: 'admin/device',
  });
  await assert.rejects(service.revoke({ deviceId: b, reason: 'because' }), {
    code: 'admin/reason',
  });
  const other = await adminOf('b');
  const c = other.alice.devices.c.deviceId;
  await assert.rejects(other.service.revoke({ deviceId: c }), {
    code: 'admin/not-admin',
  });
});
