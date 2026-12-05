'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('globalstorage');

const STATIC = '../application/static/';
const OWNER = 'a'.repeat(64);
const PEER = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);
const SCOPE = 'personal:' + OWNER;

const setup = async (t, { scope = SCOPE, texts = ['one', 'two'] } = {}) => {
  const { createFileLinks } = await import(STATIC + 'protected-file-links.js');
  const { createPeerTransfer } = await import(STATIC + 'peer-transfer.js');
  const { blobIdOf } = await import(STATIC + 'file-manifest.js');
  const bytes = texts.map((text) => new TextEncoder().encode(text));
  const ids = await Promise.all(bytes.map(blobIdOf));
  const stored = new Map(ids.map((id, index) => [id, bytes[index]]));
  const storage = await open({ memory: true });
  t.after(() => storage.close());
  const units = {};
  const proxy = {
    register: (name, methods) => {
      units[name] = methods;
    },
  };
  const transfer = createPeerTransfer(storage, proxy);
  const client = new EventEmitter();
  const found = { scope, ids: new Set(ids.slice(0, 1)) };
  let allowed = true;
  const files = createFileLinks({
    proxy,
    storage,
    transfer,
    authorize: async (device, name) =>
      allowed && device === PEER && name === scope,
    referenced: async () => found,
    blobs: {
      has: (id) => stored.has(id),
      read: async (id) => stored.get(id),
    },
  });
  files.setReachable([PEER], client);
  return {
    api: units.peerfiles,
    units,
    files,
    client,
    ids,
    stored,
    deny: () => {
      allowed = false;
    },
  };
};

test('peer inventory requires a verified link and scope', async (t) => {
  const { api, client, ids, deny } = await setup(t);
  const own = { device: PEER, scope: SCOPE, ids };
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [ids[0]] });
  for (const request of [
    { ...own, device: OTHER },
    { ...own, scope: 'personal:' + OTHER },
    { ...own, ids: [ids[0], ids[0]] },
  ]) {
    assert.deepEqual(await api.serveHave(request, { client }), { ids: [] });
  }
  deny();
  assert.deepEqual(await api.serveHave(own, { client }), { ids: [] });
});

test('inventory replies stay bound to their browser and peer', async (t) => {
  const { api, files, client, ids } = await setup(t);
  const seen = Promise.withResolvers();
  client.on('peerfiles/request', seen.resolve);
  const answer = files.peer.have(PEER, SCOPE, ids.slice(0, 1));
  const asked = await seen.promise;
  for (const [reply, context] of [
    [asked, { client: new EventEmitter() }],
    [{ ...asked, device: OTHER }, { client }],
    [{ ...asked, scope: 'personal:' + OTHER }, { client }],
    [{ ...asked, ids: ids.slice(1) }, { client }],
  ]) {
    assert.equal(await api.replyHave(reply, context), false);
  }
  assert.equal(await api.replyHave(asked, { client }), true);
  assert.deepEqual(await answer, ids.slice(0, 1));
});

test('pending work ends when the verified bridge is replaced', async (t) => {
  const { files, client, ids } = await setup(t);
  const seen = Promise.withResolvers();
  client.on('peertransfer/request', seen.resolve);
  const answer = files.peer.get(PEER, SCOPE, ids[0]);
  await seen.promise;
  files.setReachable([PEER], new EventEmitter());
  await assert.rejects(answer, { code: 'file/peer-gone' });
});

test('peer grants recheck the resource and calling browser', async (t) => {
  const { api, units, files, client, ids, deny } = await setup(t);
  const input = { device: PEER, scope: SCOPE, id: ids[0] };
  const grant = await api.openTransfer(input, { client });
  assert.equal((await units.peerbinary.manifest(grant, { client })).size, 3);
  const stray = { client: new EventEmitter() };
  assert.equal((await units.peerbinary.manifest(grant, stray)).code, 403);
  deny();
  assert.equal((await units.peerbinary.manifest(grant, { client })).code, 403);
  files.setReachable([], client);
  assert.equal((await units.peerbinary.manifest(grant, { client })).code, 403);
});

test('one browser bridge cannot relay another link’s grant', async (t) => {
  const { createPeerTransferLink } = await import(
    STATIC + 'peer-transfer-link.js'
  );
  const released = [];
  const worker = {
    active: true,
    api: {
      peerbinary: {
        manifest: async () => ({ size: 3 }),
        release: async ({ token }) => released.push(token),
      },
    },
  };
  const connect = (deviceId) => {
    const verified = { deviceId };
    const link = createPeerTransferLink({
      principal: () => verified,
      browser: () => worker,
      report: assert.fail,
      openResource: () => ({ token: deviceId }),
    });
    t.after(() => link.close());
    let api;
    link.serve({ register: (name, methods) => (api = methods) });
    return { link, api };
  };
  const a = connect(PEER);
  const b = connect(OTHER);
  const args = await a.api.request({ method: 'open', args: {} });
  const request = { method: 'manifest', args };
  assert.deepEqual(await a.api.request(request), { size: 3 });
  await assert.rejects(b.api.request(request), { code: 403 });
  a.link.close();
  assert.deepEqual(released, [PEER]);
  await assert.rejects(a.api.request(request), { code: 403 });
});

test('peer ciphertext uses the shared manifest and range routes', async (t) => {
  const scope = `direct:${OWNER}_${OTHER}`;
  const data = 'ciphertext'.repeat(500000);
  const { api, units, files, client, ids } = await setup(t, {
    scope,
    texts: [data, 'secret'],
  });
  assert.equal(
    await api.openTransfer({ device: PEER, scope, id: ids[1] }, { client }),
    null,
  );
  const methods = [];
  client.on('peertransfer/request', (frame) => {
    async function receive() {
      const { request, device, method, args } = frame;
      methods.push(method);
      let stream;
      let complete;
      const parts = [];
      const context = {
        client,
        createStream(name, size, id) {
          stream = id;
          complete = Promise.withResolvers();
          return {
            write: (bytes) => Boolean(parts.push(bytes)),
            end: complete.resolve,
            terminate: complete.resolve,
          };
        },
        getStream: () => ({
          async *[Symbol.asyncIterator]() {
            await complete.promise;
            yield* parts;
          },
          terminate: async () => complete.resolve(),
        }),
      };
      const result =
        method === 'open'
          ? await api.openTransfer({ ...args, device }, context)
          : await units.peerbinary[method](args, context);
      if (result instanceof Error) {
        await units.peertransfer.reply({ request, error: result }, context);
      } else {
        await units.peertransfer.reply({ request, result, stream }, context);
      }
      assert.ok(parts.every((part) => part.length <= 64 * 1024));
    }
    receive().catch((error) => assert.fail(error));
  });
  const received = await files.peer.get(PEER, scope, ids[0]);
  assert.equal(Buffer.from(received).toString(), data);
  assert.deepEqual(methods, [
    'open',
    'manifest',
    'readRange',
    'readRange',
    'release',
  ]);
});
