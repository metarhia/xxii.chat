'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const STATIC = '../application/static/';
const DEVICE = 'a'.repeat(64);
const OTHER = 'c'.repeat(64);
const USER = 'b'.repeat(64);

const load = async () => ({
  mirror: await import(`${STATIC}mesh-mirror.js`),
  board: await import(`${STATIC}protection-board.js`),
});

const hopOf = (route = 'direct') => ({
  link: 'webrtc',
  network: true,
  encryption: 'dtls',
  authenticated: 'verified',
  name: 'peer',
  loopback: false,
  route,
});

const endpointOf = (extra = {}) => ({
  state: 'established',
  code: '',
  sealing: 'selected',
  binding: 'dtls',
  peer: { verified: true },
  ...extra,
});

const linked = (device = DEVICE, route = 'direct') => ({
  device,
  state: 'linked',
  owner: USER,
  until: 0,
  protection: { hops: [hopOf(route)], endpoint: endpointOf() },
});

const failed = (device = DEVICE, until = 5000) => ({
  device,
  state: 'failed',
  until,
  protection: {
    hops: [hopOf()],
    endpoint: endpointOf({ state: 'failed', code: 'EUNTRUSTED' }),
  },
});

const connecting = (device = DEVICE) => ({ device, state: 'connecting' });

const setup = async (options = {}) => {
  const lib = await load();
  const board = lib.board.createProtectionBoard();
  const link = new EventEmitter();
  link.view = { notes: [] };
  link.asked = [];
  link.state = async () => link.view;
  link.retryLink = async (args) => link.asked.push(args);
  const current = { link };
  const mirror = lib.mirror.createMirror({
    board,
    link: () => current.link,
    interval: options.interval ?? 3_600_000,
  });
  return { board, link, mirror, current };
};

const wait = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

const settle = () => wait(5);

test('a follower shows a label computed from the facts it gets', async (t) => {
  const { board, link, mirror } = await setup();
  t.after(() => mirror.stop());
  mirror.start();
  await settle();
  assert.equal(board.state(`mesh:${DEVICE}`), null);
  const note = { ...linked(), label: 'Trusted server' };
  link.emit('state', { notes: [note] });
  const state = board.state(`mesh:${DEVICE}`);
  assert.equal(state.description.label, 'Direct, end-to-end encrypted');
  assert.equal(board.describeOwner(USER).label, state.description.label);
  assert.equal(board.summary.notice, '');
  link.emit('state', { notes: [linked(DEVICE, 'relay')] });
  const relay = board.state(`mesh:${DEVICE}`).description.label;
  assert.match(relay, /^Through a relay/);
});

test('a follower mirrors a failure, connecting and an end', async (t) => {
  const { board, link, mirror } = await setup();
  t.after(() => mirror.stop());
  mirror.start();
  link.emit('state', { notes: [linked(), linked(OTHER)] });
  link.emit('state', { notes: [failed(), linked(OTHER)] });
  assert.equal(board.state(`mesh:${DEVICE}`), null);
  const found = board.state(`failed:${DEVICE}`);
  assert.equal(found.description.code, 'EUNTRUSTED');
  assert.equal(found.until, 5000);
  assert.equal(found.canRetry, true);
  assert.ok(board.state(`mesh:${OTHER}`));
  link.emit('state', { notes: [connecting(), linked(OTHER)] });
  assert.equal(board.state(`failed:${DEVICE}`), null);
  const waiting = board.state(`connecting:${DEVICE}`);
  assert.equal(waiting.description.label, 'Connecting…');
  assert.equal(waiting.canRetry, false);
  link.emit('state', { notes: [] });
  assert.equal(board.state(`connecting:${DEVICE}`), null);
  assert.equal(board.state(`mesh:${OTHER}`), null);
  assert.equal(board.summary.descriptions.length, 0);
});

test('a retry in a follower is asked of the leader, once', async (t) => {
  const { board, link, mirror } = await setup();
  t.after(() => mirror.stop());
  mirror.start();
  link.emit('state', { notes: [failed()] });
  assert.equal(board.retry(`failed:${DEVICE}`), true);
  assert.deepEqual(link.asked, [{ device: DEVICE }]);
  link.retryLink = async () => {
    throw new Error('worker gone');
  };
  assert.equal(board.retry(`failed:${DEVICE}`), true);
  await settle();
});

test('a notice that is not well formed shows nothing', async (t) => {
  const { board, link, mirror } = await setup();
  t.after(() => mirror.stop());
  mirror.start();
  const wild = { ...linked(), protection: { hops: [], endpoint: {} } };
  link.emit('state', { notes: [wild, { device: 'x' }, null, 'no'] });
  assert.equal(board.state(`mesh:${DEVICE}`), null);
  link.emit('state', null);
  link.emit('state', { notes: 'nope' });
  assert.equal(board.summary.descriptions.length, 0);
});

test('stopping clears every entry, and starting rebuilds them', async () => {
  const { board, link, mirror } = await setup();
  link.view = { notes: [linked(), failed(OTHER)] };
  mirror.start();
  await settle();
  assert.ok(board.state(`mesh:${DEVICE}`));
  assert.ok(board.state(`failed:${OTHER}`));
  mirror.stop();
  assert.equal(board.state(`mesh:${DEVICE}`), null);
  assert.equal(board.state(`failed:${OTHER}`), null);
  assert.equal(link.listenerCount('state'), 0);
  link.emit('state', { notes: [linked()] });
  assert.equal(board.state(`mesh:${DEVICE}`), null);
  mirror.start();
  await settle();
  assert.ok(board.state(`mesh:${DEVICE}`));
  mirror.stop();
  assert.equal(link.listenerCount('state'), 0);
});

test('a worker that restarted or fails clears what was shown', async (t) => {
  const { board, link, mirror } = await setup({ interval: 20 });
  t.after(() => mirror.stop());
  link.view = { notes: [linked()] };
  mirror.start();
  await settle();
  assert.ok(board.state(`mesh:${DEVICE}`));
  link.view = { notes: [] };
  await wait(60);
  assert.equal(board.state(`mesh:${DEVICE}`), null);
  link.view = { notes: [linked()] };
  await wait(60);
  assert.ok(board.state(`mesh:${DEVICE}`));
  link.state = async () => {
    throw new Error('worker restarting');
  };
  await wait(60);
  assert.equal(board.state(`mesh:${DEVICE}`), null);
});

test('a link that appears late, or changes, is followed', async (t) => {
  const { board, link, mirror, current } = await setup({ interval: 20 });
  t.after(() => mirror.stop());
  current.link = null;
  mirror.start();
  await wait(40);
  assert.equal(link.listenerCount('state'), 0);
  current.link = link;
  link.view = { notes: [linked()] };
  await wait(60);
  assert.equal(link.listenerCount('state'), 1);
  assert.ok(board.state(`mesh:${DEVICE}`));
  const next = new EventEmitter();
  next.state = async () => ({ notes: [] });
  current.link = next;
  await wait(60);
  assert.equal(link.listenerCount('state'), 0);
  assert.equal(next.listenerCount('state'), 1);
  assert.equal(board.state(`mesh:${DEVICE}`), null);
});
