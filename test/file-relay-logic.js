'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const SCOPE = 'personal:' + 'a'.repeat(64);

const setup = async (overrides = {}) => {
  const { createBlobRelay } = await import(STATIC + 'file-relay.js');
  const calls = [];
  const api = {
    have: async (args) => (calls.push(['have', args]), { ids: ['x'] }),
    list: async (args) => (calls.push(['list', args]), { ids: [] }),
    remove: async (args) => (calls.push(['remove', args]), { removed: 0 }),
    get: async (args) => (calls.push(['get', args]), { id: 's', size: 3 }),
    put: async (args) => (calls.push(['put', args]), { status: 'stored' }),
    ...overrides,
  };
  const server = { active: true, load: async () => {}, api: { blob: api } };
  const relay = createBlobRelay({
    connection: () => server,
    send: async (client, blob, call) => call('upload-1'),
    read: async (client, call) => {
      await call('read-1');
      return new Blob([Uint8Array.of(1, 2, 3)]);
    },
  });
  return { relay, calls, server };
};

test('calls reach the blob unit with the scope', async () => {
  const { relay, calls } = await setup();
  assert.deepEqual(await relay.have(SCOPE, ['x', 'y']), ['x']);
  assert.deepEqual(await relay.get(SCOPE, 'b'), Uint8Array.of(1, 2, 3));
  await relay.put(SCOPE, 'b', Uint8Array.of(9));
  await relay.list(SCOPE, 'a');
  await relay.remove(SCOPE, ['b']);
  assert.deepEqual(
    calls.map((call) => call[0]),
    ['have', 'get', 'put', 'list', 'remove'],
  );
  assert.deepEqual(calls[2][1], { scope: SCOPE, id: 'b', stream: 'upload-1' });
  assert.deepEqual(calls[1][1], { scope: SCOPE, id: 'b', stream: 'read-1' });
});

test('failures become coded errors and missing blobs are null', async () => {
  const quota = Object.assign(new Error('protected/quota'), { code: 402 });
  const missing = new Error('protected/missing');
  const { relay, server } = await setup({
    put: async () => Promise.reject(quota),
    get: async () => Promise.reject(missing),
  });
  await assert.rejects(relay.put(SCOPE, 'b', Uint8Array.of(1)), {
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
