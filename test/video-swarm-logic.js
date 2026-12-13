'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');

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
