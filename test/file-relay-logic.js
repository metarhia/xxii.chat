'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { openProductStorage } = require('./fixtures/multi-device/storage.js');

const STATIC = '../application/static/';
const SCOPE = 'personal:' + 'a'.repeat(64);

const setup = async (t, overrides = {}) => {
  const { createBlobRelay } = await import(STATIC + 'file-relay.js');
  const { blobIdOf } = await import(STATIC + 'file-manifest.js');
  const native = await openProductStorage();
  t.after(() => native.close());
  const calls = [];
  const sent = [];
  const inbound = Uint8Array.of(1, 2, 3);
  const digest = createHash('sha256').update(inbound).digest('hex');
  const reference = {
    namespace: 'opaque-remote',
    hash: 'sha256',
    digest,
    size: inbound.length,
  };
  const api = {
    have: async (args) => (calls.push(['have', args]), { ids: ['x'] }),
    list: async (args) => (calls.push(['list', args]), { ids: [] }),
    remove: async (args) => (calls.push(['remove', args]), { removed: 0 }),
    transfer: async (args) => {
      calls.push([args.mode, args]);
      if (args.mode === 'release') return true;
      const ref =
        args.mode === 'read'
          ? reference
          : { ...args.reference, namespace: reference.namespace };
      return { token: 'scoped', reference: ref };
    },
    ...overrides,
  };
  const server = { active: true, load: async () => {}, api: { blob: api } };
  const { binary } = native;
  const sync = {
    async download(ref, options) {
      assert.deepEqual(ref, reference);
      assert.equal(options.connection, server);
      assert.equal(options.token, 'scoped');
      await options.access.binary('write', options.destination);
      const file = await binary.open({
        namespace: options.destination.namespace,
      });
      try {
        await file.write(inbound);
        await file.seal({ published: options.published });
      } finally {
        await file.close();
      }
    },
    async upload(ref, options) {
      assert.equal(ref.namespace, reference.namespace);
      assert.equal(options.connection, server);
      assert.equal(options.token, 'scoped');
      await options.access.binary('read', options.source);
      const reader = await binary.openSealed(options.source);
      try {
        sent.push(await reader.read(0, ref.size));
      } finally {
        await reader.close();
      }
    },
  };
  const storage = { binary, sync };
  const relay = createBlobRelay({ connection: () => server, storage });
  return { relay, calls, server, sent, blobIdOf, inbound };
};

test('scoped blob grants transfer native ciphertext references', async (t) => {
  const { relay, calls, sent, blobIdOf, inbound } = await setup(t);
  const incoming = await blobIdOf(inbound);
  const outgoing = Uint8Array.of(9);
  const id = await blobIdOf(outgoing);
  assert.deepEqual(await relay.have(SCOPE, ['x', 'y']), ['x']);
  assert.deepEqual(await relay.get(SCOPE, incoming), inbound);
  assert.deepEqual(await relay.put(SCOPE, id, outgoing), { status: 'stored' });
  assert.deepEqual(sent, [outgoing]);
  await relay.list(SCOPE, 'a');
  await relay.remove(SCOPE, ['b']);
  assert.deepEqual(
    calls.map((call) => call[0]),
    ['have', 'read', 'release', 'write', 'release', 'list', 'remove'],
  );
  assert.deepEqual(calls[1][1], { scope: SCOPE, id: incoming, mode: 'read' });
  assert.equal(calls[3][1].scope, SCOPE);
  assert.equal(calls[3][1].id, id);
  assert.equal(calls[3][1].reference.size, 1);
});

test('failures become coded errors and missing blobs are null', async (t) => {
  const quota = Object.assign(new Error('protected/quota'), { code: 402 });
  const missing = new Error('protected/missing');
  const { relay, server, blobIdOf } = await setup(t, {
    transfer: async ({ mode }) => {
      throw mode === 'write' ? quota : missing;
    },
  });
  const bytes = Uint8Array.of(1);
  const id = await blobIdOf(bytes);
  await assert.rejects(relay.put(SCOPE, id, bytes), {
    code: 'protected/quota',
  });
  assert.equal(await relay.get(SCOPE, 'b'), null);
  server.active = false;
  assert.equal(relay.available(), false);
  await assert.rejects(relay.have(SCOPE, []), { code: 'sync/offline' });
  await assert.rejects(relay.get(SCOPE, 'b'), { code: 'sync/offline' });
});

test('remote recordings become library entries', async () => {
  const client = await import(STATIC + 'file-client.js');
  const item = {
    fileId: 'A'.repeat(22),
    name: 'Standup',
    mime: 'video/webm',
    length: 5,
    at: 7,
    kind: 'recording',
    status: 'partial',
    present: 1,
    chunks: 4,
  };
  const entry = client.remoteRecordingOf(item);
  assert.equal(entry.id, `remote-${item.fileId}`);
  assert.equal(entry.state, 'done');
  assert.equal(entry.remote.fileId, item.fileId);
  assert.equal(client.remoteLabelOf(entry.remote), 'On another device · 25%');
  assert.equal(client.remoteLabelOf({ status: 'complete' }), 'On this device');
  const none = { status: 'unavailable', present: 0, chunks: 4 };
  assert.equal(client.remoteLabelOf(none), 'Not available');
  const reply = { url: '/recording', mime: item.mime };
  const api = {
    recordings: async () => ({ items: [item] }),
    url: async () => reply,
  };
  const remote = client.createRemote(() => api);
  assert.deepEqual(await remote.list(), [item]);
  assert.deepEqual(await remote.url('f'), reply);
  const off = client.createRemote(() => undefined);
  assert.deepEqual(await off.list(), []);
});

test('the write request names the id as a SHA-256 digest', async (t) => {
  const { relay, calls, blobIdOf } = await setup(t);
  const bytes = Uint8Array.of(4, 5, 6);
  const id = await blobIdOf(bytes);
  await relay.put(SCOPE, id, bytes);
  const { reference } = calls.find(([mode]) => mode === 'write')[1];
  assert.equal(reference.hash, 'sha256');
  assert.equal(reference.digest, id);
});

test('bytes that do not hash to the id are refused both ways', async (t) => {
  const { relay, calls, sent, blobIdOf, inbound } = await setup(t);
  const other = await blobIdOf(Uint8Array.of(7));
  await assert.rejects(relay.get(SCOPE, other), { code: 'protected/record' });
  const bytes = Uint8Array.of(8);
  await assert.rejects(relay.put(SCOPE, other, bytes), {
    code: 'protected/record',
  });
  assert.deepEqual(sent, []);
  assert.equal(
    calls.some(([mode]) => mode === 'write'),
    false,
  );
  assert.deepEqual(await relay.get(SCOPE, await blobIdOf(inbound)), inbound);
});
