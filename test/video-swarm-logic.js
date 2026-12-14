'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const STATIC = '../application/static/';

const listen = async (t, onSocket) => {
  const sockets = new Set();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    onSocket(socket);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return server;
};

const swarmAt = async (t, server) => {
  const { port } = server.address();
  const origin = `http://127.0.0.1:${port}`;
  const previous = globalThis.location;
  globalThis.location = { origin, hostname: '127.0.0.1' };
  t.after(() => {
    globalThis.location = previous;
  });
  const { VideoSwarm } = await import(`${STATIC}video-swarm.js`);
  const swarm = new VideoSwarm({ room: 'room', id: 'a'.repeat(64) });
  swarm.pieces = { restore: async () => {}, poster: null };
  t.after(() => swarm.close());
  return swarm;
};

test('closing a swarm while it connects ends start quietly', async (t) => {
  const server = await listen(t, () => {});
  const swarm = await swarmAt(t, server);
  const connected = once(server, 'connection');
  const starting = swarm.start();
  await connected;
  swarm.close();
  assert.equal(await starting, undefined);
  assert.equal(swarm.api, undefined);
});

test('a swarm that cannot connect still fails to start', async (t) => {
  const server = await listen(t, (socket) => socket.destroy());
  const swarm = await swarmAt(t, server);
  await assert.rejects(swarm.start(), /Connection closed/);
  assert.equal(swarm.closed, false);
});

const linkedSwarm = async (t, receive) => {
  const { VideoSwarm } = await import(`${STATIC}video-swarm.js`);
  const swarm = new VideoSwarm({ room: 'room', id: 'a'.repeat(64) });
  const manifest = { hashes: ['b'.repeat(64)], details: null };
  const pieces = { get: async () => null, has: () => false };
  swarm.pieces = { ...pieces, manifest, receive };
  const link = swarm.connect('peer');
  link.open = async () => {};
  link.ready = true;
  link.full = true;
  t.after(() => swarm.close());
  return swarm;
};

test('a piece that fails once is asked for again', async (t) => {
  const bytes = new ArrayBuffer(8);
  let asked = 0;
  const swarm = await linkedSwarm(t, async () => {
    if (++asked === 1) throw new Error('Synchronization detached');
    return bytes;
  });
  assert.equal(await swarm.get(0), bytes);
  assert.equal(asked, 2);
});

test('a peer that keeps failing is asked a bounded number', async (t) => {
  let asked = 0;
  const swarm = await linkedSwarm(t, async () => {
    asked++;
    throw new Error('Peer transfer is offline');
  });
  const failed = assert.rejects(swarm.get(0), /Waiting for a peer/);
  await delay(4000);
  assert.equal(asked, 5);
  swarm.close();
  await failed;
});

test('a peer without the piece is asked once', async (t) => {
  let asked = 0;
  const swarm = await linkedSwarm(t, async () => {
    asked++;
    return null;
  });
  const failed = assert.rejects(swarm.get(0), /Waiting for a peer/);
  await delay(1500);
  assert.equal(asked, 1);
  swarm.close();
  await failed;
});
