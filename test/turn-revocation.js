'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const path = require('node:path');
const { once } = require('node:events');
const { test } = require('node:test');
const { stun } = require('metaice');

const build = require('./fixtures/multi-device/account-build.js');
const { createKit } = require('./fixtures/multi-device/chats-kit.js');
const {
  appendOn,
  connectGuest,
} = require('./fixtures/multi-device/node-client.js');
const { productStorage } = require('./fixtures/storage.js');
const harness = require('./harness.js');
const { ORIGIN, startCallServer, stopServer, connectAs } = harness;

const { METHODS, ATTRIBUTES } = stun;
const HOST = '127.0.0.1';
const REPLY_MS = 5000;
const UDP = Buffer.from([17, 0, 0, 0]);

// A client of TURN on a socket of its own: `allocate` and `refresh` give
// the error code of the reply, 0 for success
const createTurn = async (t, port, { username, credential }) => {
  const socket = dgram.createSocket('udp4');
  harness.defer(t, () => socket.close());
  socket.connect(port, HOST);
  await once(socket, 'connect');
  const access = { realm: null, nonce: null };
  const ask = async (method, extra) => {
    const attributes = extra.slice();
    const { realm, nonce } = access;
    if (realm !== null) {
      const name = Buffer.from(username);
      attributes.push({ type: ATTRIBUTES.username, value: name });
      attributes.push({ type: ATTRIBUTES.realm, value: realm });
      attributes.push({ type: ATTRIBUTES.nonce, value: nonce });
    }
    const key =
      realm === null ? null : stun.longTermKey(username, realm, credential);
    const type = stun.typeOf(method, 'request');
    const transactionId = crypto.randomBytes(12);
    socket.send(stun.encode({ type, transactionId, attributes, key }));
    const signal = AbortSignal.timeout(REPLY_MS);
    const [bytes] = await once(socket, 'message', { signal });
    const reply = stun.decode(bytes);
    const error = stun.find(reply, ATTRIBUTES.errorCode)?.value;
    if (error === undefined) return 0;
    access.realm = stun.find(reply, ATTRIBUTES.realm)?.value ?? realm;
    access.nonce = stun.find(reply, ATTRIBUTES.nonce)?.value ?? nonce;
    return error[2] * 100 + error[3];
  };
  const transport = { type: ATTRIBUTES.requestedTransport, value: UDP };
  const allocate = () => ask(METHODS.allocate, [transport]);
  const refresh = () => ask(METHODS.refresh, []);
  assert.equal(await allocate(), 401);
  return { allocate, refresh };
};

const credentialOf = async (client) => {
  const [, turn] = await client.api.ice.servers({ host: HOST });
  return turn;
};

const environmentOf = (port) => ({
  XXII_ICE_PORT: `${port}`,
  XXII_TURN_SECRET: crypto.randomBytes(32).toString('hex'),
  XXII_TURN_PUBLIC_ADDRESS: HOST,
});

const untilRefused = async (relay) => {
  const deadline = Date.now() + REPLY_MS;
  let code = 0;
  while (code === 0 && Date.now() < deadline) code = await relay.refresh();
  assert.equal(code, 401);
};

const options = { timeout: 120000 };

test('A removed device loses its relay for good', options, async (t) => {
  const port = await harness.reservePort();
  const environment = environmentOf(port);
  const dataPath = path.join(harness.temporary(t, 'xxii-turn-'), 'data');
  const server = await startCallServer(t, environment, dataPath);
  const user = await build.createUser(await build.load(), 'turn-owner');
  await user.add('b');
  await harness.acceptAccount(user);

  const connect = async (label) => {
    const client = await connectAs(ORIGIN, user, label);
    harness.defer(t, () => client.close());
    await client.load('presence', 'ice', 'account');
    const { deviceId: peer } = user.devices[label];
    await client.api.presence.announce({ peer, nick: label });
    return client;
  };
  const owner = await connect('a');
  const second = await connect('b');
  const kept = await credentialOf(owner);
  const lost = await credentialOf(second);
  const keeper = await createTurn(t, port, kept);
  const relay = await createTurn(t, port, lost);
  assert.equal(await keeper.allocate(), 0);
  assert.equal(await relay.allocate(), 0);
  assert.equal(await relay.refresh(), 0);

  const { userId } = user;
  const events = [await user.remove('b')];
  await owner.api.account.append({ userId, events });
  await untilRefused(relay);
  assert.equal(await keeper.refresh(), 0);

  await stopServer(server);
  await startCallServer(t, environment, dataPath);
  const again = await createTurn(t, port, lost);
  assert.equal(await again.allocate(), 401);
  const fresh = await createTurn(t, port, kept);
  assert.equal(await fresh.allocate(), 0);
});

test('Guests of an address share a relay name', options, async (t) => {
  const port = await harness.reservePort();
  const environment = { ...environmentOf(port), XXII_NODE_ACCESS: 'public' };
  await startCallServer(t, environment);
  const kit = await createKit({});
  const user = await kit.user('turn-links');
  await harness.acceptAccount(user);
  const owner = await connectAs(ORIGIN, user, 'a');
  harness.defer(t, () => owner.close());
  await owner.load('chats', 'files', 'blob');
  const storage = await productStorage();
  harness.defer(t, () => storage.close());
  const { createNodeBlobs } =
    await import('../application/static/node-blobs.js');
  const blobs = createNodeBlobs({ connection: () => owner, storage });
  const chat = `personal:${user.userId}`;

  const share = async () => {
    const bytes = new Uint8Array(crypto.randomBytes(64));
    const digest = crypto.hash('sha256', bytes);
    const made = await kit.personalEntry(user, 'a', {
      type: 'set',
      clear: `v:${digest}`,
      prev: 0,
      blobs: [digest],
    });
    await blobs.putBytes(chat, made.opId, digest, bytes);
    await appendOn(owner, chat, [made.text]);
    const token = crypto.randomBytes(32);
    const hash = crypto.hash('sha256', token, 'base64url');
    await owner.api.files.link({ digest, operation: made.opId, hash });
    return { room: digest, token: token.toString('base64url'), hash };
  };

  const watch = async ({ room, token }) => {
    const guest = await connectGuest(ORIGIN);
    harness.defer(t, () => guest.close());
    await guest.load('video');
    const peer = crypto.randomUUID();
    const args = { room, peer, token, host: HOST };
    const { iceServers } = await guest.api.video.announce(args);
    return iceServers[1];
  };

  const nameOf = ({ username }) => username.split(':')[1];
  const [one, two, three] = [await share(), await share(), await share()];
  const first = await watch(one);
  const second = await watch(two);
  assert.match(nameOf(first), /^guest-[\w-]{43}$/);
  assert.equal(nameOf(second), nameOf(first));
  const relay = await createTurn(t, port, first);
  assert.equal(await relay.allocate(), 0);
  await owner.api.files.unlink({ hash: one.hash });
  assert.equal(await relay.refresh(), 0);
  await owner.api.files.unlink({ hash: two.hash });
  const next = await watch(three);
  await untilRefused(relay);
  assert.equal(nameOf(next), nameOf(first));
  const fresh = await createTurn(t, port, next);
  assert.equal(await fresh.allocate(), 0);
});
