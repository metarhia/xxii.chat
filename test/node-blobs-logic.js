'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { setImmediate } = require('node:timers/promises');
const { productStorage } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const CHAT = `direct:${'a1'.repeat(32)}_${'b2'.repeat(32)}`;
const OPERATION = 'AAAAAAAAAAAAAAAAAAAAAA';
const BYTES = new TextEncoder().encode('sealed chunk bytes');
const ID = createHash('sha256').update(BYTES).digest('hex');

const flush = async () => {
  for (let round = 0; round < 20; round++) await setImmediate();
};

const setup = async (t) => {
  const { createNodeBlobs } = await import(`${STATIC}node-blobs.js`);
  const { MetacomError } = await import(`${STATIC}metacom.js`);
  const io = await import(`${STATIC}binary-io.js`);
  const storage = await productStorage();
  t.after(() => storage.close());
  const node = {
    calls: [],
    released: [],
    answers: [],
    uploads: 0,
    onUpload: null,
    onDownload: null,
  };
  const transfer = async (args) => {
    node.calls.push(args);
    if (args.mode === 'release') {
      node.released.push(args.token);
      return true;
    }
    const answer = node.answers.shift();
    if (answer instanceof Error) throw answer;
    if (answer) return answer;
    const size = args.reference?.size ?? BYTES.length;
    const reference = { hash: 'sha256', digest: args.id, size };
    return { token: `token-${node.calls.length}`, reference };
  };
  const server = { active: true, load: async () => {}, api: {} };
  const copy = async (args) => {
    node.calls.push(args);
    const answer = node.answers.shift();
    if (answer instanceof Error) throw answer;
    return true;
  };
  server.api.blob = { transfer, copy };
  const sync = {
    upload: async (reference, options) => {
      node.uploads++;
      await node.onUpload?.(options);
    },
    download: async (reference, options) => {
      await node.onDownload?.(options);
      const { destination, published, signal } = options;
      const { namespace } = destination;
      const size = BYTES.length;
      const draft = await storage.binary.open({ namespace, size, signal });
      try {
        await io.writeBytes(draft, BYTES, 0, { signal });
        await draft.seal({ signal, published });
      } finally {
        await draft.close();
      }
    },
  };
  const wrapped = {
    binary: storage.binary,
    sync,
    collectBinary: (...args) => storage.collectBinary(...args),
  };
  const relay = createNodeBlobs({ connection: () => server, storage: wrapped });
  const nodeError = (code) => new MetacomError({ message: code, code });
  return { relay, node, nodeError, storage };
};

test('bytes the node has are not sent again', async (t) => {
  const { relay, node } = await setup(t);
  node.answers.push({ status: 'duplicate' });
  const result = await relay.putBytes(CHAT, OPERATION, ID, BYTES);
  assert.equal(result, 'duplicate');
  assert.equal(node.uploads, 0);
  assert.deepEqual(node.calls, [
    {
      chat: CHAT,
      operation: OPERATION,
      mode: 'write',
      id: ID,
      reference: { hash: 'sha256', digest: ID, size: BYTES.length },
    },
  ]);
  assert.deepEqual(node.released, []);
  assert.equal(await relay.putBytes(CHAT, OPERATION, ID, BYTES), 'stored');
  assert.equal(node.uploads, 1);
  assert.deepEqual(node.released, ['token-2']);
});

test('a large draft recovers beyond the first 64 MiB', async (t) => {
  const { BinaryStore, createMemoryFiles } = require('globalstorage');
  const { withTransfer } = require('globalstorage/lib/sync-transfer.js');
  const { Metacom } = require('metacom');
  const { createHub } = require('./fixtures/uplink-hub.js');
  const { createNodeBlobs } = await import(`${STATIC}node-blobs.js`);
  const chunkSize = 4 * 1024 * 1024;
  const size = 19 * chunkSize;
  const bytes = new Uint8Array(size).fill(7);
  const hash = (part) => createHash('sha256').update(part).digest('hex');
  const digest = hash(bytes);
  const reference = { namespace: 'files', hash: 'sha256', digest, size };
  const chunk = bytes.subarray(0, chunkSize);
  const chunks = Array(19).fill(hash(chunk));
  const manifest = { hash: 'sha256', digest, size, chunkSize, chunks };
  const files = createMemoryFiles();
  const binary = new BinaryStore(files);
  const uploads = new Map();
  const partial = async (draft) => {
    await draft.write(chunk, 0);
    const tail = bytes.subarray(chunkSize, size - chunkSize);
    const folder = 'binaries/files/bodies';
    await files.binary.write(folder, draft.id, chunkSize, tail);
  };
  await withTransfer(binary, reference, manifest, partial, { uploads });
  await binary.close();
  const routes = ['prepare', 'writeRanges', 'finish'];
  const hub = await createHub(t, { files: { ...files }, routes });
  const { permissions, server } = hub;
  server.register('blob', {
    transfer(args, { client }) {
      if (args.mode === 'release') return permissions.revoke(args.token);
      const rules = [{ namespace: 'files', write: true }];
      const token = permissions.grant(rules, { client, requireUpload: true });
      const access = permissions.use(token, { client });
      for (const [name, id] of uploads) access.uploads.set(name, id);
      return { token, reference };
    },
  });
  const { port } = server.httpServer.address();
  const client = await Metacom.connect(`ws://127.0.0.1:${port}/`);
  t.after(() => client.close());
  const sent = [];
  const create = client.createStream.bind(client);
  client.createStream = (name, length) => {
    sent.push(length);
    return create(name, length);
  };
  const storage = await productStorage();
  t.after(() => storage.close());
  const relay = createNodeBlobs({ connection: () => client, storage });
  const result = await relay.putBytes(CHAT, OPERATION, digest, bytes);
  assert.equal(result, 'stored');
  assert.deepEqual(sent, [chunkSize]);
  assert.equal(await hub.storage.binary.has(reference), true);
});

test('a write may carry the signed entry', async (t) => {
  const { relay, node } = await setup(t);
  const op = '{"signed":"entry"}';
  assert.equal(
    await relay.putBytes(CHAT, OPERATION, ID, BYTES, { op }),
    'stored',
  );
  assert.equal(node.calls[0].op, op);
  assert.equal(node.calls[0].mode, 'write');
  await relay.putBytes(CHAT, OPERATION, ID, BYTES);
  assert.equal('op' in node.calls[2], false);
});

test('a copy names both entries and sends no bytes', async (t) => {
  const { relay, node, nodeError } = await setup(t);
  const from = { chat: CHAT, operation: 'B'.repeat(22) };
  const ids = [ID];
  assert.equal(await relay.copy(CHAT, OPERATION, from, ids), true);
  assert.deepEqual(node.calls, [
    { chat: CHAT, operation: OPERATION, from, ids },
  ]);
  assert.equal(node.uploads, 0);
  node.answers.push(nodeError('protected/missing'));
  await assert.rejects(relay.copy(CHAT, OPERATION, from, ids), {
    code: 'protected/missing',
  });
  assert.equal(node.calls.length, 2);
});

test('a read names the chat and the id and gives the bytes', async (t) => {
  const { relay, node } = await setup(t);
  const bytes = await relay.get(CHAT, ID, {
    operation: OPERATION,
    limit: 1024,
  });
  assert.deepEqual(bytes, BYTES);
  const read = { chat: CHAT, mode: 'read', id: ID, operation: OPERATION };
  assert.deepEqual(node.calls[0], read);
  assert.deepEqual(node.released, ['token-1']);
});

test('a missing blob reads as nothing', async (t) => {
  const { relay, node, nodeError } = await setup(t);
  node.answers.push(nodeError('protected/missing'));
  assert.equal(await relay.get(CHAT, ID, { limit: 1024 }), null);
  node.answers.push(nodeError('blob/missing'));
  assert.equal(await relay.get(CHAT, ID, { limit: 99 }), null);
});

test('every token is released: error, cancel, wrong size', async (t) => {
  const { relay, node } = await setup(t);
  node.onUpload = async () => {
    throw new Error('broken');
  };
  await assert.rejects(relay.putBytes(CHAT, OPERATION, ID, BYTES), /broken/);
  assert.deepEqual(node.released, ['token-1']);
  const controller = new AbortController();
  node.onUpload = async ({ signal }) => {
    controller.abort(new Error('cancelled'));
    signal.throwIfAborted();
  };
  const { signal } = controller;
  const cancelled = relay.putBytes(CHAT, OPERATION, ID, BYTES, { signal });
  await assert.rejects(cancelled, /cancelled/);
  assert.equal(node.released.length, 2);
  const size = BYTES.length;
  node.answers.push({
    token: 'large',
    reference: { hash: 'sha256', digest: ID, size: size * 2 },
  });
  const large = relay.get(CHAT, ID, { limit: size });
  await assert.rejects(large, { code: 'protected/size' });
  assert.equal(node.released.at(-1), 'large');
  const reads = node.calls.filter(({ mode }) => mode === 'read');
  assert.equal(reads.length, 1);
});

test('a busy node is waited out with growing pauses', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { relay, node, nodeError } = await setup(t);
  node.answers.push(nodeError('blob/busy'), nodeError('chats/rate'));
  let waits = 0;
  const onWait = () => waits++;
  const reading = relay.get(CHAT, ID, { limit: 1024, onWait });
  await flush();
  assert.equal(waits, 1);
  mock.timers.tick(999);
  await flush();
  assert.equal(node.calls.length, 1);
  mock.timers.tick(1);
  await flush();
  assert.equal(node.calls.length, 2);
  assert.equal(waits, 2);
  mock.timers.tick(1999);
  await flush();
  assert.equal(node.calls.length, 2);
  mock.timers.tick(1);
  assert.deepEqual(await reading, BYTES);
  assert.equal(node.calls.filter(({ mode }) => mode === 'read').length, 3);
});

test('a cancel during a pause stops at once', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const { relay, node, nodeError } = await setup(t);
  node.answers.push(nodeError('blob/busy'));
  const controller = new AbortController();
  const { signal } = controller;
  const writing = relay.putBytes(CHAT, OPERATION, ID, BYTES, { signal });
  await flush();
  controller.abort(new Error('stop'));
  await assert.rejects(writing, /stop/);
  assert.equal(node.calls.length, 1);
});

test('a transfer that outlives its token goes on with a new one', async (t) => {
  mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  t.after(() => mock.timers.reset());
  const { relay, node, nodeError } = await setup(t);
  let attempts = 0;
  node.onUpload = async () => {
    attempts++;
    if (attempts > 1) return;
    mock.timers.tick(101_000);
    throw nodeError('EACCESS');
  };
  assert.equal(await relay.putBytes(CHAT, OPERATION, ID, BYTES), 'stored');
  assert.equal(attempts, 2);
  assert.deepEqual(node.released, ['token-1', 'token-3']);
  node.onUpload = async () => {
    throw nodeError('EACCESS');
  };
  await assert.rejects(relay.putBytes(CHAT, OPERATION, ID, BYTES), {
    code: 'EACCESS',
    away: true,
  });
});

test('only failures of the node are marked away', async (t) => {
  const { relay, node, nodeError } = await setup(t);
  node.answers.push(nodeError('ECONNRESET'));
  await assert.rejects(relay.get(CHAT, ID, { limit: 1024 }), { away: true });
  node.onDownload = async () => {
    throw new DOMException('full', 'QuotaExceededError');
  };
  await assert.rejects(relay.get(CHAT, ID, { limit: 1024 }), (error) => {
    assert.equal(error.name, 'QuotaExceededError');
    assert.notEqual(error.away, true);
    return true;
  });
});
