'use strict';

const { randomUUID } = require('node:crypto');
const { createClient } = require('./multi-device/session-client.js');
const { createKit } = require('./multi-device/chats-kit.js');

const guestPair = async (domain, network) => {
  const isRefused = (answer) => Boolean(answer?.code);
  const kit = await createKit({ domain, network, isRefused });
  const alice = await kit.user(`guest-${network}`);
  const bob = await kit.user(`local-${network}`);
  await kit.add(bob, 'b');
  await kit.add(bob, 'c');
  const locals = [];
  for (const label of ['a', 'b', 'c']) {
    const client = await kit.login(bob, label);
    const peer = bob.devices[label].deviceId;
    domain.presence.announce(client, { peer, nick: label });
    locals.push({ client, peer, endpoint: `${peer}:tab` });
  }
  const { userId } = alice;
  const { deviceId } = alice.devices.a;
  const peer = bob.userId;
  const conversation = kit.lib.ids.conversationIdOf(userId, peer);
  const chat = `direct:${conversation}`;
  const request = 'a'.repeat(64);
  const { guests, accounts, conversation: talks } = domain;
  await talks.load();
  const entry = {
    from: userId,
    to: peer,
    foreign: userId,
    digest: request,
    accept: true,
  };
  talks.table.set(conversation, entry);
  const pairs = talks.byUser.get(peer) ?? new Set();
  talks.byUser.set(peer, pairs.add(conversation));
  accounts.foreign.set(userId, { state: alice.state() });
  const connect = () => {
    const client = createClient(`${network}.99`);
    domain.auth.stateOf(client).guest = 'https://away.example';
    const controller = new AbortController();
    guests.sessions.set(client, {
      userId,
      deviceId,
      peer,
      conversation,
      chat,
      request,
      sessionId: randomUUID(),
      controller,
      signal: controller.signal,
      usedAt: Date.now(),
    });
    kit.clients.push(client);
    return client;
  };
  const close = () => {
    for (const client of kit.clients) client.close();
    talks.table.delete(conversation);
    pairs.delete(conversation);
    accounts.foreign.delete(userId);
  };
  return {
    kit,
    bob,
    client: connect(),
    connect,
    locals,
    entry,
    chat,
    peer,
    deviceId,
    userId,
    endpoint: `${deviceId}:guest`,
    close,
  };
};

const secureNode = async (t, harness) => {
  const net = require('node:net');
  const tls = require('node:tls');
  const fs = require('node:fs/promises');
  const { once } = require('node:events');
  const port = await harness.reservePort();
  const environment = {
    XXII_PORT: port,
    XXII_ICE_PORT: await harness.reservePort(),
    XXII_ICE_BIND_HOST: '127.0.0.1',
  };
  let running = await harness.startCallServer(t, environment);
  const stop = () => harness.stopServer(running);
  const start = async () => {
    running = await harness.startCallServer(t, environment, running.xxiiData);
  };
  const read = (name) => fs.readFile(`application/cert/default/${name}`);
  const key = await read('key.pem');
  const cert = await read('cert.pem');
  const sockets = new Set();
  let target = port;
  const server = tls.createServer({ key, cert }, (socket) => {
    const node = net.connect(target, '127.0.0.1');
    node.on('error', () => socket.destroy());
    socket.on('error', () => node.destroy());
    socket.on('close', () => node.destroy());
    node.on('close', () => socket.destroy());
    node.pipe(socket).pipe(node);
  });
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const disconnect = () => {
    for (const socket of sockets) socket.destroy();
  };
  harness.defer(t, () => server[Symbol.asyncDispose](), 'servers');
  harness.defer(t, disconnect, 'servers');
  const url = `https://127.0.0.1:${server.address().port}`;
  const redirect = (other) => {
    target = other.port;
    disconnect();
  };
  return { url, port, disconnect, stop, start, redirect };
};

module.exports = { guestPair, secureNode };
