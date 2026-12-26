'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createRequire } = require('node:module');

const facts = createRequire(__filename)('metacom/lib/protection.js');

const STATIC = '../application/static/';
const MODULE = `${STATIC}protection-board.js`;

const load = () => import(MODULE);
const bare = (text) => `${text ?? ''}`.replace(/[\u2068\u2069]/g, '');

const through = (url) => {
  const hops = [facts.serviceWorkerHop(), facts.urlHop('websocket', url, true)];
  return facts.describeProtection(hops);
};

const connectionOf = (url) => {
  const connection = new EventEmitter();
  connection.active = false;
  connection.protection = through(url);
  return connection;
};

const changes = (board) => {
  const seen = [];
  board.on('change', (summary) => seen.push(summary));
  return seen;
};

test('a direct connection is painted on open, change and close', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('wss://example.com');
  const seen = changes(board);
  board.watch('page', connection, { kind: 'ordinary' });
  assert.equal(bare(board.summary.label), 'Not connected');
  connection.active = true;
  connection.emit('open');
  assert.equal(
    bare(board.summary.label),
    'Connection to example.com, encrypted in transit only',
  );
  assert.equal(bare(board.summary.notice), '');
  connection.protection = through('ws://example.com');
  connection.emit('protection', connection.protection);
  assert.equal(board.summary.level, 'warning');
  assert.match(
    bare(board.summary.notice),
    /^Unencrypted connection to example.com/,
  );
  connection.emit('close');
  assert.equal(bare(board.summary.label), 'Not connected');
  assert.equal(bare(board.summary.notice), '');
  assert.equal(seen.length, 4);
});

test('a tab behind the proxy follows the status of the proxy', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('wss://example.com');
  board.watch('node', connection, { kind: 'node', proxied: true });
  assert.equal(bare(board.summary.label), 'Not connected');
  connection.active = true;
  connection.emit('open');
  assert.equal(bare(board.summary.label), 'Not connected');
  const secure = through('wss://example.com');
  connection.emit('status', { connected: true, protection: secure });
  assert.equal(
    bare(board.summary.label),
    'Server example.com, identity not verified',
  );
  assert.equal(bare(board.summary.notice), '');
  const plain = through('ws://other.example');
  connection.emit('status', { connected: true, protection: plain });
  assert.equal(board.summary.level, 'warning');
  assert.match(bare(board.summary.notice), /other.example/);
  connection.emit('status', { connected: false, protection: plain });
  assert.equal(board.summary.level, 'idle');
  assert.equal(bare(board.summary.notice), '');
});

test('a status without a description keeps the connection one', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('ws://example.com');
  board.watch('node', connection, { kind: 'node', proxied: true });
  connection.emit('status', { connected: true });
  assert.equal(board.summary.level, 'warning');
});

test('the development list is applied when it is configured', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('ws://localhost:8000');
  board.watch('node', connection, { kind: 'node', proxied: true });
  connection.emit('status', { connected: true });
  assert.equal(board.summary.level, 'warning');
  board.configure({ origins: ['http://localhost:8000'] });
  assert.equal(board.summary.level, 'development');
  assert.equal(bare(board.summary.notice), '');
  board.configure({ origins: [] });
  assert.equal(board.summary.level, 'warning');
  board.configure(null);
  assert.equal(board.summary.level, 'warning');
});

test('connections of one page share the notice', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const node = connectionOf('wss://example.com');
  const pieces = connectionOf('ws://example.com');
  board.watch('node', node, { kind: 'node', proxied: true });
  board.watch('pieces', pieces, { kind: 'ordinary', proxied: true });
  node.emit('status', { connected: true });
  pieces.emit('status', { connected: true });
  assert.equal(board.summary.level, 'warning');
  assert.match(bare(board.summary.label), /^Server example.com, identity not/);
  assert.match(bare(board.summary.label), /Connection to example.com$/);
  assert.match(
    bare(board.summary.notice),
    /Unencrypted connection to example.com/,
  );
  const stop = board.watch('late', connectionOf('ws://example.com'));
  stop();
  assert.equal(board.summary.descriptions.length, 2);
});

test('peers are described without a client connection', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const fingerprints = {
    local: `sha-256 ${'AB:'.repeat(31)}AB`,
    remote: `sha-256 ${'CD:'.repeat(31)}CD`,
  };
  const hop = facts.webrtcHop('peer-1', { fingerprints, route: 'relay' });
  const protection = facts.describeProtection([hop]);
  board.set('swarm:peer-1', { protection, kind: 'swarm' });
  assert.equal(bare(board.summary.label), 'Through a relay, peer not verified');
  assert.equal(bare(board.summary.notice), '');
  board.remove('swarm:peer-1');
  assert.equal(board.summary.level, 'idle');
  assert.equal(bare(board.summary.label), '');
});

test('stopping a watch forgets the connection', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('ws://example.com');
  const stop = board.watch('node', connection, { proxied: true });
  connection.emit('status', { connected: true });
  assert.equal(board.summary.level, 'warning');
  stop();
  assert.equal(board.summary.level, 'idle');
  assert.equal(connection.listenerCount('status'), 0);
  assert.equal(connection.listenerCount('protection'), 0);
  assert.equal(connection.listenerCount('open'), 0);
  assert.equal(connection.listenerCount('close'), 0);
});

test('a change that repeats the summary is not announced', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('wss://example.com');
  board.watch('node', connection, { kind: 'node', proxied: true });
  const seen = changes(board);
  const protection = through('wss://example.com');
  connection.emit('status', { connected: true, protection });
  connection.emit('status', { connected: true, protection });
  connection.emit('protection', protection);
  assert.equal(seen.length, 1);
});

test('the description of one connection is read by its key', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('ws://example.com');
  assert.equal(board.describe('node'), null);
  board.watch('node', connection, { kind: 'node', proxied: true });
  connection.emit('status', { connected: true });
  const description = board.describe('node');
  assert.equal(description.kind, 'node');
  assert.equal(description.level, 'warning');
  assert.equal(board.describe('other'), null);
});

test('a shared connection is watched once', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('wss://example.com');
  const options = { kind: 'node', proxied: true };
  const first = board.watch('node', connection, options);
  const second = board.watch('pieces', connection, { kind: 'ordinary' });
  assert.notEqual(second, first);
  assert.equal(connection.listenerCount('status'), 1);
  assert.equal(connection.listenerCount('close'), 1);
  assert.equal(board.summary.descriptions.length, 1);
  first();
  second();
  const again = board.watch('pieces', connection, { kind: 'ordinary' });
  assert.notEqual(again, first);
  assert.equal(connection.listenerCount('open'), 1);
  assert.equal(connection.listenerCount('status'), 1);
  again();
  assert.equal(connection.listenerCount('open'), 0);
});

test('plain connections under one name keep their own entries', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const first = connectionOf('ws://example.com');
  const second = connectionOf('ws://other.example');
  const stopFirst = board.watch('signal', first);
  board.watch('signal', second);
  first.active = true;
  first.emit('open');
  second.active = true;
  second.emit('open');
  assert.equal(board.summary.descriptions.length, 2);
  assert.match(bare(board.summary.notice), /example.com/);
  assert.match(bare(board.summary.notice), /other.example/);
  stopFirst();
  assert.equal(board.summary.descriptions.length, 1);
  assert.equal(board.summary.level, 'warning');
  assert.match(
    bare(board.summary.notice),
    /^Unencrypted connection to other.example/,
  );
  first.emit('close');
  second.emit('close');
  assert.equal(board.summary.level, 'idle');
  assert.equal(bare(board.describe('signal').label), 'Not connected');
});

test('a connection that drops does not change another one', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const first = connectionOf('ws://example.com');
  const second = connectionOf('ws://example.com');
  board.watch('signal', first);
  board.watch('signal', second);
  for (const connection of [first, second]) {
    connection.active = true;
    connection.emit('open');
  }
  first.emit('close');
  assert.equal(board.summary.level, 'warning');
  assert.match(
    bare(board.summary.notice),
    /Unencrypted connection to example.com/,
  );
});

test('releasing one holder keeps the entry for the others', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('ws://example.com');
  connection.active = true;
  const first = board.watch('node', connection);
  const second = board.watch('pieces', connection);
  assert.equal(board.summary.level, 'warning');
  first();
  first();
  assert.equal(board.summary.level, 'warning');
  assert.equal(connection.listenerCount('close'), 1);
  second();
  assert.equal(board.summary.descriptions.length, 0);
  assert.equal(connection.listenerCount('close'), 0);
});

test('a proxied connection that is up reads its current state', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('ws://example.com');
  connection.active = true;
  board.watch('pieces', connection, { proxied: true });
  assert.equal(board.summary.level, 'warning');
  const waiting = new EventEmitter();
  waiting.active = true;
  waiting.protection = facts.describeProtection([
    facts.serviceWorkerHop(),
    facts.unknownHop(),
  ]);
  board.watch('node', waiting, { kind: 'node', proxied: true });
  assert.equal(bare(board.describe('node').label), 'Not connected');
  waiting.emit('status', { connected: true, protection: through('wss://a.b') });
  assert.equal(board.describe('node').level, 'basic');
});

const printOf = (pair) => {
  const bytes = new Array(32).fill(pair);
  return `sha-256 ${bytes.join(':')}`;
};

const peerOf = (route) => {
  const fingerprints = { local: printOf('AA'), remote: printOf('BB') };
  const hop = facts.webrtcHop('peer-1', { fingerprints, route });
  return facts.describeProtection([hop]);
};

const failedOf = (code, protection = peerOf('direct')) => ({
  ...protection,
  endpoint: { ...protection.endpoint, state: 'failed', code },
});

test('an entry is tracked by name and released by its handle', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const first = board.track('mesh:a', { protection: peerOf('direct') });
  const second = board.track('mesh:a', { protection: peerOf('relay') });
  assert.equal(
    board.state('mesh:a').description.label.includes('Direct'),
    true,
  );
  first.release();
  first.release();
  const left = board.state('mesh:a').description;
  assert.match(bare(left.label), /^Through a relay/);
  second.update({ protection: peerOf('direct') });
  assert.match(bare(board.state('mesh:a').description.label), /^Direct/);
  second.release();
  second.update({ protection: peerOf('relay') });
  assert.equal(board.state('mesh:a'), null);
  assert.equal(board.describe('mesh:a'), null);
});

test('mesh entries never reach the notice of the whole app', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const seen = changes(board);
  const protection = failedOf('EUNTRUSTED');
  board.track('mesh:a', { protection, kind: 'mesh' });
  assert.equal(bare(board.summary.notice), '');
  assert.equal(board.summary.blocking, null);
  assert.equal(board.summary.descriptions.length, 0);
  assert.equal(seen.length, 0);
  assert.equal(board.state('mesh:a').description.level, 'blocked');
});

test('a view hears every change of an entry, once', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const names = [];
  board.on('update', (name) => names.push(name));
  const entry = board.track('mesh:a', { protection: peerOf('direct') });
  entry.update({ protection: peerOf('direct') });
  assert.deepEqual(names, ['mesh:a']);
  entry.update({ protection: peerOf('relay') });
  entry.update({ protection: peerOf('relay'), until: 5 });
  entry.release();
  assert.deepEqual(names, ['mesh:a', 'mesh:a', 'mesh:a', 'mesh:a']);
});

test('the retry of an entry is run by its name', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const runs = [];
  const retry = () => runs.push('retry');
  const protection = failedOf('EHANDSHAKE');
  board.track('failed:a', { protection, kind: 'mesh', until: 99, retry });
  board.track('failed:b', { protection, kind: 'mesh' });
  assert.equal(board.state('failed:a').until, 99);
  assert.equal(board.state('failed:a').canRetry, true);
  assert.equal(board.state('failed:b').canRetry, false);
  assert.equal(board.retry('failed:a'), true);
  assert.equal(board.retry('failed:b'), false);
  assert.equal(board.retry('failed:c'), false);
  assert.deepEqual(runs, ['retry']);
});

test('an owner is described by its first live entry', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const owner = 'u'.repeat(8);
  board.track('mesh:a', { protection: peerOf('relay'), kind: 'mesh' });
  assert.equal(board.describeOwner(owner), null);
  const handle = board.track('mesh:b', {
    protection: peerOf('direct'),
    kind: 'mesh',
    owner,
  });
  board.track('mesh:c', {
    protection: peerOf('relay'),
    connected: false,
    kind: 'mesh',
    owner,
  });
  assert.match(bare(board.describeOwner(owner).label), /^Direct/);
  handle.release();
  assert.equal(board.describeOwner(owner), null);
});

test('a blocked connection is described with its code and retry', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const seen = changes(board);
  const protection = failedOf('EHANDSHAKE');
  const retry = () => {};
  board.set('swarm:a', { protection, kind: 'swarm', retry });
  const { blocking, level, notice } = board.summary;
  assert.equal(level, 'blocked');
  assert.equal(blocking.code, 'EHANDSHAKE');
  assert.equal(blocking.name, 'swarm:a');
  assert.equal(blocking.retry, true);
  assert.equal(blocking.review, false);
  assert.match(bare(notice), /^Connection blocked \(EHANDSHAKE\)/);
  assert.equal(seen.length, 1);
  board.remove('swarm:a');
  assert.equal(board.summary.blocking, null);
});

test('a retry is offered only when the entry can run one', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const protection = failedOf('EHANDSHAKE');
  board.set('swarm:a', { protection, kind: 'swarm' });
  assert.equal(board.summary.blocking.retry, false);
  assert.equal(board.describe('swarm:a').retry, false);
  assert.equal(board.retry('swarm:a'), false);
  const retry = () => {};
  board.set('swarm:a', { protection, kind: 'swarm', retry });
  assert.equal(board.summary.blocking.retry, true);
  assert.equal(board.describe('swarm:a').retry, true);
  board.set('swarm:a', { protection, kind: 'swarm', retry: null });
  assert.equal(board.summary.blocking.retry, false);
});

test('only an untrusted server asks for a review of its identity', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const node = failedOf('EUNTRUSTED', through('wss://example.com'));
  board.set('node', { protection: node, kind: 'node' });
  assert.equal(board.summary.blocking.review, true);
  assert.equal(board.summary.blocking.code, 'EUNTRUSTED');
  board.set('node', { protection: failedOf('EHANDSHAKE', node), kind: 'node' });
  assert.equal(board.summary.blocking.review, false);
  const peer = failedOf('EUNTRUSTED');
  board.set('node', { protection: peer, kind: 'swarm' });
  assert.equal(board.summary.blocking.review, false);
  board.set('node', { protection: node, kind: 'node' });
  const seen = changes(board);
  board.set('node', { protection: failedOf('ERECORD', node), kind: 'node' });
  assert.equal(seen.length, 1);
  assert.equal(board.summary.blocking.code, 'ERECORD');
});

test('a text is followed by the label of the link of its owner', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const owner = 'u'.repeat(8);
  assert.equal(board.annotate('webrtc', owner), 'webrtc');
  const entry = board.track('mesh:a', {
    protection: peerOf('direct'),
    kind: 'mesh',
    owner,
  });
  const text = 'webrtc · Direct connection, peer not verified';
  assert.equal(board.annotate('webrtc', owner), text);
  assert.equal(board.annotate('webrtc', ''), 'webrtc');
  assert.equal(board.annotate('webrtc', 'other'), 'webrtc');
  entry.release();
  assert.equal(board.annotate('webrtc', owner), 'webrtc');
});

test('an entry that is connecting reads as connecting', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const entry = board.track('connecting:a', {
    protection: null,
    kind: 'mesh',
    connecting: true,
  });
  const found = board.state('connecting:a').description;
  assert.equal(bare(found.label), 'Connecting…');
  assert.equal(found.level, 'idle');
  entry.update({ protection: failedOf('EHANDSHAKE'), kind: 'mesh' });
  assert.equal(board.state('connecting:a').description.level, 'blocked');
});

const established = (url, fingerprint) => {
  const hop = facts.urlHop('websocket', url, true);
  const peer = { fingerprint, algorithm: 'ECDSA-P256', verified: true };
  const endpoint = {
    state: 'established',
    role: 'initiator',
    sealing: 'selected',
    peer,
  };
  return facts.describeProtection([facts.serviceWorkerHop(), hop], endpoint);
};

test('a node is a trusted server once its pin is announced', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('wss://example.com');
  const print = `sha-256:${'a'.repeat(64)}`;
  connection.active = true;
  connection.protection = established('wss://example.com', print);
  board.watch('node', connection, { kind: 'node', proxied: true });
  connection.emit('status', {
    connected: true,
    protection: connection.protection,
  });
  assert.equal(
    bare(board.summary.label),
    'Server example.com, identity not verified',
  );
  const updates = [];
  board.on('update', (name) => updates.push(name));
  board.pin('node', print);
  assert.equal(bare(board.summary.label), 'Trusted server example.com');
  assert.deepEqual(updates, ['node']);
  board.pin('node', print);
  assert.deepEqual(updates, ['node']);
  board.pin('node', `sha-256:${'b'.repeat(64)}`);
  assert.equal(
    bare(board.summary.label),
    'Server example.com, identity not verified',
  );
  board.pin('node', print);
  board.pin('node', '');
  assert.equal(
    bare(board.summary.label),
    'Server example.com, identity not verified',
  );
});

test('an entry released while its pin changes stays released', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const print = `sha-256:${'a'.repeat(64)}`;
  const protection = established('wss://example.com', print);
  const handle = board.track('node', { protection, kind: 'node' });
  board.on('update', () => handle.release());
  board.pin('node', print);
  assert.equal(board.state('node'), null);
});

test('a pin announced before the connection waits for it', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const print = `sha-256:${'a'.repeat(64)}`;
  board.pin('node', print);
  const connection = connectionOf('wss://example.com');
  connection.active = true;
  connection.protection = established('wss://example.com', print);
  board.watch('node', connection, { kind: 'node', proxied: true });
  connection.emit('status', {
    connected: true,
    protection: connection.protection,
  });
  assert.equal(bare(board.summary.label), 'Trusted server example.com');
  board.pin('node', 7);
  assert.equal(
    bare(board.summary.label),
    'Server example.com, identity not verified',
  );
});

test('a blocked node link offers the retry that was given', async () => {
  const { createProtectionBoard } = await load();
  const board = createProtectionBoard();
  const connection = connectionOf('wss://example.com');
  const hop = facts.urlHop('websocket', 'wss://example.com', true);
  const endpoint = { state: 'failed', code: 'EUNTRUSTED', role: 'initiator' };
  const failed = facts.describeProtection(
    [facts.serviceWorkerHop(), hop],
    endpoint,
  );
  connection.active = true;
  connection.protection = failed;
  const asked = [];
  const retry = () => asked.push('open');
  board.watch('node', connection, { kind: 'node', proxied: true, retry });
  connection.emit('status', { connected: true, protection: failed });
  assert.equal(board.summary.blocking.retry, true);
  assert.equal(board.summary.blocking.review, true);
  assert.equal(board.retry('node'), true);
  assert.deepEqual(asked, ['open']);
  const bare = createProtectionBoard();
  bare.watch('node', connection, { kind: 'node', proxied: true });
  connection.emit('status', { connected: true, protection: failed });
  assert.equal(bare.summary.blocking.retry, false);
  assert.equal(bare.retry('node'), false);
});
