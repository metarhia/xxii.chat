'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const load = () => import('../application/static/personal-mesh.js');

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
  mesh.reached = [];
  mesh.accepted = [];
  mesh.paired = [];
  mesh.syncOut = (message) => mesh.sent.push(message);
  mesh.reach = (scope) => mesh.reached.push(scope);
  mesh.acceptScopes = (kind, scopes) => mesh.accepted.push([kind, scopes]);
  mesh.pairingOut = (message) => mesh.paired.push(message);
  const link = new EventEmitter();
  link.reported = [];
  link.inbounds = [];
  link.peers = async (args) => link.reported.push(args);
  link.inbound = async (args) => link.inbounds.push(args);
  const peerchat = new EventEmitter();
  peerchat.reported = [];
  peerchat.frames = [];
  peerchat.devices = async (args) => peerchat.reported.push(args);
  peerchat.frame = async (args) => peerchat.frames.push(args);
  const direct = new EventEmitter();
  const peerfiles = new EventEmitter();
  const interval = 3600000;
  const options = { mesh, link, peerchat, direct, peerfiles, interval };
  return { ...options, bind: () => bindWorker(options) };
};

test('pairing and sync report distinct link payloads', async (t) => {
  const { mesh, link, peerchat, bind } = await setup();
  t.after(bind());
  assert.deepEqual(link.reported[0].devices, mesh.devices);
  assert.deepEqual(peerchat.reported[0], {
    devices: [
      { deviceId: 'd1', userId: 'u1' },
      { deviceId: 'x1', userId: 'u2' },
    ],
  });
  mesh.emit('links');
  assert.equal(link.reported.length, 2);
  assert.equal(peerchat.reported.length, 2);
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
  const { mesh, link, peerchat, direct, bind } = await setup();
  bind()();
  mesh.emit('links');
  assert.equal(link.reported.length, 1);
  assert.equal(peerchat.reported.length, 1);
  assert.equal(mesh.listenerCount('links'), 0);
  assert.equal(mesh.listenerCount('sync'), 0);
  assert.equal(mesh.listenerCount('pairing'), 0);
  assert.equal(link.listenerCount('outbound'), 0);
  assert.equal(peerchat.listenerCount('outbound'), 0);
  assert.equal(peerchat.listenerCount('reach'), 0);
  assert.equal(direct.listenerCount('state'), 0);
  t.after(bind());
  mesh.emit('links');
  assert.equal(link.reported.length, 3);
  assert.equal(peerchat.reported.length, 3);
});

test('pairing and sync frames cross between the mesh and worker', async (t) => {
  const { mesh, link, peerchat, bind } = await setup();
  t.after(bind());
  const frame = { from: 'd1', text: '{"t":"hello"}' };
  mesh.emit('sync', frame);
  assert.deepEqual(peerchat.frames, [frame]);
  const outbound = { device: 'd1', text: 'out' };
  peerchat.emit('outbound', outbound);
  assert.deepEqual(mesh.sent, [outbound]);
  peerchat.emit('reach', { scope: 'direct:x' });
  assert.deepEqual(mesh.reached, ['direct:x']);
  const incoming = { from: 'a', kind: 'message', id: 'i', text: 't' };
  mesh.emit('pairing', incoming);
  assert.deepEqual(link.inbounds, [incoming]);
  const outgoing = { device: 'b', kind: 'closed', id: 'i', text: '' };
  link.emit('outbound', outgoing);
  assert.deepEqual(mesh.paired, [outgoing]);
});

test('accepted direct chats reach the mesh as scopes', async (t) => {
  const { mesh, direct, bind } = await setup();
  const row = (chat, state, blocked = false) => ({ chat, state, blocked });
  direct.state = async () => ({ conversations: [row('direct:z', 'open')] });
  t.after(bind());
  await Promise.resolve();
  assert.deepEqual(mesh.accepted.splice(0), [['direct', ['direct:z']]]);
  direct.emit('state', {
    conversations: [
      row('direct:a', 'open'),
      row('direct:b', 'incoming'),
      row('direct:c', 'open', true),
      row('direct:d', 'open'),
    ],
  });
  direct.emit('state', {});
  assert.deepEqual(mesh.accepted, [
    ['direct', ['direct:a', 'direct:d']],
    ['direct', []],
  ]);
});

test('an inventory goes to the worker with its original entry', async (t) => {
  const { mesh, peerfiles, bind } = await setup();
  t.after(bind());
  const replies = [];
  peerfiles.replyHave = async (reply) => replies.push(reply);
  const frame = {
    request: 'r',
    device: 'd',
    scope: 's',
    operation: 'op',
    blob: 'b',
    ids: ['one', 'two'],
  };
  mesh.protectedFile = async () => ['two'];
  peerfiles.emit('request', frame);
  await new Promise(setImmediate);
  assert.deepEqual(replies, [{ ...frame, ids: ['two'] }]);
});
