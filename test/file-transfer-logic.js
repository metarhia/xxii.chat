'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const USER = 'cd'.repeat(32);
const KEY_ID = 'BAQEBAQEBAQEBAQEBAQEBA';
const CHUNK = 1024;
const MEDIA = { name: 'clip.bin', mime: 'application/octet-stream' };

const load = async () => ({
  keyring: await import(STATIC + 'keyring.js'),
  scopes: await import(STATIC + 'scopes.js'),
  manifests: await import(STATIC + 'file-manifest.js'),
  chunks: await import(STATIC + 'file-chunks.js'),
  stream: await import(STATIC + 'file-stream.js'),
  fetch: await import(STATIC + 'file-fetch.js'),
  upload: await import(STATIC + 'file-upload.js'),
});

const bytesOf = (length) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 7 + (i >> 8)) & 255;
  return bytes;
};

const makeFile = async (lib, count, extra = 0) => {
  const scope = lib.scopes.filesScope(USER);
  const keyring = lib.keyring.createKeyring();
  const key = new Uint8Array(32).fill(5);
  await keyring.add({ scope, owner: USER, epoch: 0, keyId: KEY_ID, key });
  const writer = lib.stream.createFileWriter({
    keyring,
    scope,
    owner: USER,
    media: MEDIA,
    chunkSize: CHUNK,
  });
  const content = bytesOf(count * CHUNK + extra);
  const blobs = new Map();
  for await (const sealed of writer.write([content])) {
    blobs.set(sealed.id, sealed.bytes);
  }
  const manifest = await writer.finish({ at: 1 });
  return { keyring, manifest, blobs, content };
};

const source = (options) => ({
  id: 'peer',
  kind: 'mesh',
  cost: 1,
  has: () => true,
  refresh: async () => {},
  ...options,
});

const empty = { read: async () => null };
const limits = () => ({ perSource: 2 });

test('verified ciphertext wins over a corrupted source', async () => {
  const lib = await load();
  const { manifest, blobs, keyring, content } = await makeFile(lib, 4);
  let tampered = 0;
  const sources = [
    source({
      id: 'unauthorized',
      cost: 0,
      authorized: false,
      get: () => assert.fail('unverified source accessed'),
    }),
    source({
      id: 'tampered',
      get: async (id) => {
        tampered++;
        const bytes = blobs.get(id).slice();
        bytes[7] ^= 0xff;
        return bytes;
      },
    }),
    source({
      id: 'verified',
      kind: 'server',
      cost: 2,
      get: (id) => blobs.get(id),
    }),
  ];
  const fetcher = lib.fetch.createFetcher({
    blobs: empty,
    sources: () => sources,
    limits,
  });
  const plaintext = [];
  for (let index = 0; index < manifest.chunks.length; index++) {
    const bytes = await fetcher.chunk(manifest, index);
    plaintext.push(
      await lib.chunks.openChunk({ keyring, manifest, index, bytes }),
    );
  }
  assert.deepEqual(new Uint8Array(Buffer.concat(plaintext)), content);
  assert.equal(tampered, manifest.chunks.length);
  await fetcher.chunk(manifest, 0);
  assert.equal(tampered, manifest.chunks.length);
});

test('a verified local copy avoids corrupted remote copies', async () => {
  const lib = await load();
  const { manifest, blobs } = await makeFile(lib, 3);
  const ids = manifest.chunks.map((entry) => entry.slice(0, 64));
  const network = [];
  const sources = () => [
    source({
      get: async (id) => {
        network.push(id);
        return blobs.get(id).subarray(0, 7);
      },
    }),
  ];
  const local = { read: async (id) => (id === ids[0] ? blobs.get(id) : null) };
  const fetcher = lib.fetch.createFetcher({ blobs: local, sources, limits });
  assert.deepEqual(await fetcher.chunk(manifest, 0), blobs.get(ids[0]));
  assert.deepEqual(network, []);
  await assert.rejects(fetcher.chunk(manifest, 1), {
    code: 'file/unavailable',
  });
  assert.deepEqual(network, [ids[1]]);
});

test('backpressure limits outstanding reads per source', async () => {
  const lib = await load();
  const { manifest, blobs } = await makeFile(lib, 3);
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let active = 0;
  const network = source({
    get: async (id) => {
      active++;
      if (active === 2) entered.resolve();
      await release.promise;
      return blobs.get(id);
    },
  });
  const sources = () => [network];
  const fetcher = lib.fetch.createFetcher({ blobs: empty, sources, limits });
  const first = fetcher.chunk(manifest, 0);
  const second = fetcher.chunk(manifest, 1);
  await entered.promise;
  await assert.rejects(fetcher.chunk(manifest, 2), { code: 'file/busy' });
  release.resolve();
  await Promise.all([first, second]);
  const bytes = await fetcher.chunk(manifest, 2);
  assert.ok(bytes instanceof Uint8Array);
});

test('an upload skips verified remote inventory it already holds', async () => {
  const lib = await load();
  const { manifest, blobs, keyring } = await makeFile(lib, 4);
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  const manifestId = sealed.id;
  blobs.set(manifestId, new TextEncoder().encode(sealed.text));
  const ids = manifest.chunks.map((entry) => entry.slice(0, 64));
  const remoteIds = new Set(ids.slice(0, 2));
  const sent = new Set();
  const remote = {
    have: async (scope, wanted) => {
      assert.equal(scope, manifest.scope);
      return wanted.filter((id) => remoteIds.has(id));
    },
    put: async (scope, id, bytes) => {
      assert.equal(scope, manifest.scope);
      assert.equal(await lib.manifests.blobIdOf(bytes), id);
      sent.add(id);
    },
  };
  const store = {
    has: (id) => blobs.has(id),
    read: (id) => blobs.get(id),
  };
  const uploader = lib.upload.createUploader({ blobs: store, remote });
  const done = await uploader.push({
    scope: manifest.scope,
    manifest,
    manifestId,
  });
  assert.deepEqual(done, { sent: 3, skipped: 2, failed: 0, state: 'complete' });
  assert.deepEqual(sent, new Set([manifestId, ...ids.slice(2)]));
});
