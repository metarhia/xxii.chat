'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');
const files = require('./fixtures/files-kit.js');
const { productStorage } = require('./fixtures/storage.js');
const { createKit } = require('./fixtures/multi-device/chats-kit.js');
const { descriptorOf } = require('./fixtures/multi-device/session-client.js');

const STATIC = '../application/static/';
const LENGTH = 20 * 1024 * 1024;
const BREAK_AT = 10;
const LOGIN_MS = 20000;
const NOWHERE = '0'.repeat(64);

const stored = (reply, count) => {
  const statuses = reply.results.map(({ status, code }) => status || code);
  assert.deepEqual(statuses, Array(count).fill('stored'));
};

test('a restarted node keeps the ranges of this device', async (t) => {
  const { createNodeBlobs } = await import(`${STATIC}node-blobs.js`);
  const kit = await createKit({});
  const user = await kit.user('resuming');
  const chat = `personal:${user.userId}`;
  const operation = kit.randomId();
  const storage = await productStorage();
  harness.defer(t, () => storage.close());
  const dir = harness.temporary(t, 'xxii-resume-');
  let server;
  let client;
  const start = async () => {
    server = await harness.startCallServer(t, {}, dir);
    await harness.acceptAccount(user);
    client = await harness.connectAs(harness.ORIGIN, user);
    await client.load('blob', 'globalstorage');
  };
  const stop = async () => {
    client?.close();
    if (server) await harness.stopServer(server);
    server = null;
  };
  harness.defer(t, () => client?.close());
  await start();
  const size = 8 * files.MIB;
  const bytes = files.bytesOf(size);
  const draft = await storage.binary.open({ namespace: 'local', size });
  await draft.write(bytes, 0);
  const sealed = await draft.seal();
  await draft.close();
  const manifest = await storage.binary.manifest(sealed);
  const id = sealed.digest;
  const reference = { hash: 'sha256', digest: id, size };
  const grant = await client.api.blob.transfer({
    chat,
    operation,
    mode: 'write',
    id,
    reference,
  });
  await client.api.globalstorage.prepare({ ...grant, manifest });
  const end = manifest.chunkSize;
  const stream = client.createStream('partial', end);
  const writing = client.api.globalstorage.writeRanges({
    ...grant,
    ranges: [[0, end]],
    streamId: stream.id,
  });
  await stream.write(bytes.subarray(0, end));
  await stream.end();
  await writing;
  await stop();
  await start();
  const sent = [];
  const create = client.createStream.bind(client);
  client.createStream = (name, length) => {
    sent.push(length);
    return create(name, length);
  };
  const blobs = createNodeBlobs({ connection: () => client, storage });
  const put = () => blobs.putBytes(chat, operation, id, bytes);
  assert.equal(await put(), 'stored');
  assert.deepEqual(sent, [size - end]);
  assert.equal(await put(), 'duplicate');
});

// Two real nodes: each person stages a file on the own node and, as
// guest, on the contact's; the guest connection breaks in the middle of
// a part and the upload goes on. The contact then opens the file from
// its own node with the sender offline
test('a 20 MiB file each way reaches both nodes', async (t) => {
  const { Metacom } = require('metacom');
  const lib = await files.load();
  const { createContactNodes } = await import(`${STATIC}contact-nodes.js`);
  const { createUpstreamAuth } = await import(`${STATIC}upstream-auth.js`);
  const { createNodeBlobs } = await import(`${STATIC}node-blobs.js`);
  const { answerChallenge } = await import(`${STATIC}auth.js`);
  const records = await import(`${STATIC}conversation-record.js`);
  const kit = await createKit({});
  const connect = (url, options) =>
    Metacom.create(url.replace('wss:', 'ws:'), options);

  const side = async (name) => {
    const server = await harness.startCallServer(t, {
      XXII_PORT: await harness.reservePort(),
      XXII_ICE_PORT: await harness.reservePort(),
    });
    const address = `127.0.0.1:${server.xxiiPorts[0]}`;
    const origin = `https://${address}`;
    const user = await kit.user(name);
    await harness.acceptAccount(user, `http://${address}`);
    const { userId } = user;
    const { deviceId, keys } = user.devices.a;
    const descriptor = await descriptorOf(user.devices.a);
    const identity = {
      api: { identity: async () => ({ userId, deviceId, descriptor }) },
      snapshot: () => ({ state: 'ready' }),
      use: (task) => task({ deviceId, ...keys }),
      useAccount: (task) => task(user),
      respond: (args) =>
        answerChallenge({
          ...args,
          userId,
          descriptor,
          keys: { deviceId, ...keys },
        }),
    };
    const own = { client: null };
    const online = async () => {
      if (own.client) return own.client;
      const protection = { session: 'required', verify: async () => true };
      const client = connect(`wss://${address}`, { protection });
      harness.defer(t, () => client.close());
      await client.open();
      const login = createUpstreamAuth({ identity, origin });
      assert.equal((await login.restore(client)).state, 'authenticated');
      await client.load('nodeinfo', 'protected', 'chats');
      own.client = client;
      return client;
    };
    const offline = () => {
      own.client.close();
      own.client = null;
    };
    const client = await online();
    const nonce = crypto.randomUUID();
    const info = await client.api.nodeinfo.describe({
      endpoint: origin,
      nonce,
    });
    const { fingerprint, replica } = info;
    const home = { endpoint: origin, fingerprint, replica };
    const { seq, head } = user.state();
    const signer = { ...kit.signer(user, 'a'), home, seq, head };
    const storage = await productStorage();
    harness.defer(t, () => storage.close());
    const nodeBlobs = createNodeBlobs({
      connection: () => (own.client?.active ? own.client : null),
      storage,
    });
    const known = new Map();
    const keyOf = async (chat, operation, blob) =>
      known.get(`${chat} ${operation} ${blob}`) ?? null;
    const service = lib.service.createFileService({
      storage,
      account: async () => ({ userId, deviceId }),
      keyOf,
      nodeBlobs,
    });
    const device = { service, storage };
    const api = () => own.client.api;
    const self = { user, identity, home, signer, device, known, api };
    return { ...self, online, offline };
  };

  // The guest sessions of `from` on the node of `to`, held for long
  // uploads; the newest connection carries them, and the tenth part
  // put on it loses the connection once its stream has begun
  const visit = (from, to, request) => {
    const opened = [];
    const capture = (url, options) => {
      const client = connect(url, options);
      opened.push(client);
      return client;
    };
    const { conversation } = request.body;
    const { userId, deviceId } = from.signer;
    const peer = to.user.userId;
    const { digest } = request;
    const route = (id) => {
      const home = to.home;
      return {
        conversation: id,
        userId,
        deviceId,
        peer,
        home,
        here: from.home.endpoint,
        request: digest,
      };
    };
    const { identity } = from;
    const nodes = createContactNodes({ identity, route, connect: capture });
    harness.defer(t, () => nodes.close());
    harness.defer(
      t,
      nodes.hold(conversation, () => {}),
    );
    const current = () => opened.at(-1) ?? null;
    const call = (method, args) => nodes.call(conversation, method, args);
    const ready = async (chat) => {
      const deadline = Date.now() + LOGIN_MS;
      const ops = [[kit.randomId(), NOWHERE]];
      for (;;) {
        try {
          return await call('chats/have', { chat, ops });
        } catch (error) {
          if (Date.now() > deadline) throw error;
          await delay(250);
        }
      }
    };
    const blobs = createNodeBlobs({
      connection: () => (current()?.active ? current() : null),
      storage: from.device.storage,
    });
    const results = [];
    const breaks = [];
    const breaking = () => {
      const client = current();
      breaks.push(client);
      const { createStream } = client;
      client.createStream = (...params) => {
        const stream = createStream.apply(client, params);
        setImmediate(() => client.close());
        return stream;
      };
    };
    const target = {
      putBytes: async (...args) => {
        const isTenth = results.length === BREAK_AT - 1;
        if (isTenth && breaks.length === 0) breaking();
        const result = await blobs.putBytes(...args);
        results.push(result);
        return result;
      },
    };
    const close = () => nodes.close();
    return { nodes, call, ready, target, results, close };
  };

  const a = await side('first');
  const b = await side('second');
  const secret = crypto.getRandomValues(new Uint8Array(32));
  const token = kit.lib.canonical.b64u(secret);
  const hash = kit.lib.canonical.b64u(await kit.lib.suite.sha256(secret));
  await b.api().protected.invite({ hash });
  const request = await records.createRequest({
    ...a.signer,
    peer: b.user.userId,
    peerHome: b.home,
    hash,
  });
  const { conversation } = request.body;
  const chat = `direct:${conversation}`;
  const local = await records.createAccept({
    ...a.signer,
    request,
    local: true,
  });
  await a
    .api()
    .protected.request({ text: request.text, local: local.text, hash });
  const toB = visit(a, b, request);
  await toB.nodes.introduce(conversation, { text: request.text, token });
  const { text } = await records.createAccept({ ...b.signer, request });
  await b.api().protected.accept({ text });
  const toA = visit(b, a, request);
  await toA.nodes.introduce(conversation, { text });
  const both = [a.user, b.user];
  a.keys = await kit.keysFor(a.user, 'a', chat, both);
  b.keys = await kit.keysFor(b.user, 'a', chat, both);

  const send = async (sender, contact, receiver, seed) => {
    const content = files.bytesOf(LENGTH, seed);
    const { service } = sender.device;
    const meta = { name: 'clip.bin' };
    const held = await files.holdBytes(sender.device, chat, content, meta);
    const opId = kit.randomId();
    await service.claim(chat, opId, [held]);
    const sealed = await service.seal(chat, opId, [held]);
    const { blobs, parts } = sealed;
    assert.equal((await service.stage(chat, opId)).parts, parts);
    const body = { ...kit.message('a file'), files: sealed.files };
    const fields = { scope: chat, type: 'message', opId, blobs, parts };
    const op = await kit.seal(sender.user, 'a', sender.keys.key, {
      ...fields,
      body,
    });
    const ops = [sender.keys.text, op];
    stored(await sender.api().chats.append({ chat, ops }), 2);

    await contact.ready(chat);
    const entry = { chat, op, opId, files: sealed.files };
    await assert.rejects(service.place(entry, contact.target));
    assert.equal(contact.results.length, BREAK_AT - 1);
    await contact.ready(chat);
    assert.deepEqual(await service.place(entry, contact.target), {
      blobs,
      parts,
    });
    const again = contact.results.slice(BREAK_AT - 1, 2 * BREAK_AT - 2);
    assert.deepEqual(again, Array(BREAK_AT - 1).fill('duplicate'));
    stored(await contact.call('chats/append', { chat, ops }), 2);
    sender.offline();
    contact.close();

    await receiver.online();
    const item = sealed.files[0];
    const key = lib.manifests.readFileKey(item.key);
    receiver.known.set(`${chat} ${opId} ${item.blob}`, key);
    const route = files.routeOf(chat, item, opId);
    const read = await files.readAll(receiver.device, route, LENGTH);
    assert.equal(files.sha256(read), files.sha256(content));
  };

  await send(a, toB, b, 7);
  await send(b, toA, a, 9);
});
