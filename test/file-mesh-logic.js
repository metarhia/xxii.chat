'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const STATIC = '../application/static/';
const OWNER = 'a'.repeat(64);
const PEER = 'b'.repeat(64);
const OTHER = 'c'.repeat(64);
const SCOPE = 'personal:' + OWNER;

const setup = async ({ scope = SCOPE, texts = ['one', 'two'] } = {}) => {
  const { createFileLinks } = await import(STATIC + 'protected-file-links.js');
  const { blobIdOf } = await import(STATIC + 'file-manifest.js');
  const bytes = texts.map((text) => new TextEncoder().encode(text));
  const ids = await Promise.all(bytes.map(blobIdOf));
  const stored = new Map(ids.map((id, index) => [id, bytes[index]]));
  let api;
  const proxy = {
    register: (name, methods) => {
      assert.equal(name, 'peerfiles');
      api = methods;
    },
  };
  const client = new EventEmitter();
  const found = { scope, ids: new Set(ids.slice(0, 1)) };
  let allowed = true;
  const files = createFileLinks({
    proxy,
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
    api,
    files,
    client,
    ids,
    stored,
    deny: () => {
      allowed = false;
    },
  };
};

test('peer inventory requires a verified link and scope', async () => {
  const { api, client, ids, deny } = await setup();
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

test('inventory replies stay bound to their browser and peer', async () => {
  const { api, files, client, ids } = await setup();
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

test('pending work ends when the verified bridge is replaced', async () => {
  const { files, client, ids } = await setup();
  const seen = Promise.withResolvers();
  client.on('peerfiles/request', seen.resolve);
  const answer = files.peer.get(PEER, SCOPE, ids[0]);
  await seen.promise;
  files.setReachable([PEER], new EventEmitter());
  await assert.rejects(answer, { code: 'file/peer-gone' });
});

test('peer ranges serve referenced ciphertext in blocks', async () => {
  const scope = `direct:${OWNER}_${OTHER}`;
  const data = 'ciphertext'.repeat(40000);
  const { api, client, ids } = await setup({ scope, texts: [data, 'secret'] });
  const complete = Promise.withResolvers();
  const blocks = [];
  const context = {
    client,
    createStream: () => ({
      write: (bytes) => Boolean(blocks.push(bytes)),
      drain: async () => {},
      end: complete.resolve,
      terminate: complete.reject,
    }),
  };
  const args = { device: PEER, scope, id: ids[0], stream: 'test', offset: 5 };
  assert.equal(await api.serveGet({ ...args, id: ids[1] }, context), null);
  const verified = await api.serveGet(args, context);
  assert.deepEqual(verified, {
    size: data.length - 5,
    total: data.length,
    offset: 5,
  });
  await complete.promise;
  assert.ok(blocks.length > 1);
  assert.ok(blocks.every((block) => block.length <= 256 * 1024));
  assert.equal(Buffer.concat(blocks).toString(), data.slice(5));
});
