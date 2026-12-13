'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { productStorage } = require('./fixtures/storage.js');

const STATIC = '../application/static/';
const USER = 'cd'.repeat(32);
const KEY_ID = 'BAQEBAQEBAQEBAQEBAQEBA';
const CHUNK = 1024;
const MEDIA = { name: 'clip.bin', mime: 'application/octet-stream' };

const load = async () => ({
  keyring: await import(`${STATIC}keyring.js`),
  scopes: await import(`${STATIC}scopes.js`),
  manifests: await import(`${STATIC}file-manifest.js`),
  chunks: await import(`${STATIC}file-chunks.js`),
  stream: await import(`${STATIC}file-stream.js`),
  fetch: await import(`${STATIC}file-fetch.js`),
  upload: await import(`${STATIC}file-upload.js`),
});

const bytesOf = (length) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 7 + (i >> 8)) & 255;
  return bytes;
};

const makeFile = async (lib, count, extra = 0) => {
  const scope = lib.scopes.personalScope(USER);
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

test('hosted attachments bridge a late binary publication', async (t) => {
  const { createLocalAttachments } = await import(
    `${STATIC}local-attachments.js`
  );
  const storage = await productStorage();
  t.after(() => storage.close());
  const bytes = Uint8Array.of(7, 8, 9);
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const file = { id: 'a-hosted-file', checksum, size: bytes.length };
  const account = () => ({ userId: USER, deviceId: 'ab'.repeat(32) });
  let api;
  const proxy = {
    register(name, methods) {
      assert.equal(name, 'chatfiles');
      api = methods;
    },
    broadcast() {},
  };
  let attempts = 0;
  createLocalAttachments({
    storage,
    proxy,
    account,
    report: assert.fail,
    async fetchRemote({ id }, { destination, published }) {
      assert.equal(id, file.id);
      if (++attempts === 1) {
        throw Object.assign(new Error('Binary is unavailable'), { code: 404 });
      }
      const draft = await storage.binary.open(destination);
      try {
        await draft.write(bytes);
        return await draft.seal({ published });
      } finally {
        await draft.close();
      }
    },
  });
  assert.equal(await api.fetch(file), true);
  assert.deepEqual(await api.have({ files: [file] }), [checksum]);
  assert.equal(attempts, 2);
});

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

test('manifest bytes that miss their id are banned per source', async () => {
  const lib = await load();
  const bytes = bytesOf(300);
  const id = await lib.manifests.blobIdOf(bytes);
  const kept = [];
  let forged = 0;
  const sources = [
    source({
      id: 'forged',
      cost: 0,
      get: async () => {
        forged++;
        return bytesOf(301);
      },
    }),
    source({ id: 'honest', cost: 1, get: async () => bytes }),
  ];
  const blobs = {
    read: async () => null,
    put: async (key, value) => kept.push([key, value]),
  };
  const fetcher = lib.fetch.createFetcher({
    blobs,
    sources: () => sources,
    limits,
  });
  assert.deepEqual(await fetcher.manifestBytes(id), bytes);
  assert.deepEqual(kept, [[id, bytes]]);
  assert.deepEqual(await fetcher.manifestBytes(id), bytes);
  assert.equal(forged, 1);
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
  assert.deepEqual(done, {
    sent: 3,
    skipped: 2,
    failed: 0,
    busy: 0,
    state: 'complete',
  });
  assert.deepEqual(sent, new Set([manifestId, ...ids.slice(2)]));
});

test('uploads check receipts before retrying transient failures', async () => {
  const lib = await load();
  const { manifest, blobs, keyring } = await makeFile(lib, 4);
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  const manifestId = sealed.id;
  blobs.set(manifestId, new TextEncoder().encode(sealed.text));
  const ids = manifest.chunks.map((entry) => entry.slice(0, 64));
  const [acknowledged, busy, revoked, missing] = ids;
  blobs.delete(missing);
  const present = new Set();
  const attempts = new Map();
  const { signal } = new AbortController();
  const remote = {
    have: async (scope, wanted) => wanted.filter((id) => present.has(id)),
    async put(scope, id, bytes, abort) {
      assert.equal(abort, signal);
      assert.equal(await lib.manifests.blobIdOf(bytes), id);
      const count = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, count);
      if (id === revoked) throw Object.assign(new Error(), { code: 403 });
      if (id === busy && count === 1) {
        throw Object.assign(new Error(), { code: 423 });
      }
      present.add(id);
      if (id === acknowledged && count === 1) {
        throw Object.assign(new Error(), { code: 503 });
      }
    },
  };
  const store = { read: (id) => blobs.get(id) ?? null };
  const uploader = lib.upload.createUploader({ blobs: store, remote });
  const done = await uploader.push({
    scope: manifest.scope,
    manifest,
    manifestId,
    signal,
  });
  assert.deepEqual(done, {
    sent: 2,
    skipped: 1,
    failed: 2,
    busy: 0,
    state: 'failed',
  });
  assert.equal(attempts.get(acknowledged), 1);
  assert.equal(attempts.get(busy), 2);
  assert.equal(attempts.get(revoked), 1);
  assert.equal(attempts.has(missing), false);
});

test('uploads retry a busy library error once', async () => {
  const lib = await load();
  const { manifest, blobs, keyring } = await makeFile(lib, 1);
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  blobs.set(sealed.id, new TextEncoder().encode(sealed.text));
  const attempts = new Map();
  const remote = {
    have: async () => [],
    async put(scope, id) {
      const count = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, count);
      if (count === 1) throw Object.assign(new Error(), { code: 'EBUSY' });
    },
  };
  const store = { read: (id) => blobs.get(id) ?? null };
  const uploader = lib.upload.createUploader({ blobs: store, remote });
  const done = await uploader.push({
    scope: manifest.scope,
    manifest,
    manifestId: sealed.id,
  });
  assert.equal(done.state, 'complete');
  assert.equal(done.failed, 0);
  for (const count of attempts.values()) assert.equal(count, 2);
});

test('a quota race at finish ends uploads in the quota state', async () => {
  const lib = await load();
  const { manifest, blobs, keyring } = await makeFile(lib, 1);
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  blobs.set(sealed.id, new TextEncoder().encode(sealed.text));
  const limited = () =>
    Object.assign(new Error('Limit exceeded'), {
      code: 'Limit exceeded',
      status: 413,
    });
  const store = { read: (id) => blobs.get(id) ?? null };
  const outcomes = [
    () => limited(),
    (count) =>
      count === 1
        ? limited()
        : Object.assign(new Error(), {
            code: 'protected/quota',
          }),
  ];
  for (const failure of outcomes) {
    const attempts = new Map();
    const remote = {
      have: async () => [],
      async put(scope, id) {
        const count = (attempts.get(id) ?? 0) + 1;
        attempts.set(id, count);
        throw failure(count);
      },
    };
    const uploader = lib.upload.createUploader({ blobs: store, remote });
    const done = await uploader.push({
      scope: manifest.scope,
      manifest,
      manifestId: sealed.id,
    });
    assert.equal(done.state, 'quota');
    assert.equal(done.sent, 0);
  }
});

test('a refused range burst is busy, then retried', async (t) => {
  const lib = await load();
  const tooMany = () =>
    Object.assign(new Error('Too many requests'), {
      code: 'Too many requests',
      status: 429,
    });
  const { manifest, blobs, keyring } = await makeFile(lib, 1);
  const refused = source({
    kind: 'server',
    get: async () => {
      throw tooMany();
    },
  });
  const fetcher = lib.fetch.createFetcher({
    blobs: empty,
    sources: () => [refused],
    limits,
    report: assert.fail,
  });
  await assert.rejects(fetcher.chunk(manifest, 0), { code: 'file/busy' });
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  blobs.set(sealed.id, new TextEncoder().encode(sealed.text));
  const attempts = new Map();
  const remote = {
    have: async () => [],
    async put(scope, id) {
      const count = (attempts.get(id) ?? 0) + 1;
      attempts.set(id, count);
      if (count === 1) throw tooMany();
    },
  };
  const store = { read: (id) => blobs.get(id) ?? null };
  const uploader = lib.upload.createUploader({ blobs: store, remote });
  const done = await uploader.push({
    scope: manifest.scope,
    manifest,
    manifestId: sealed.id,
  });
  assert.equal(done.state, 'complete');
  const { createLocalAttachments } = await import(
    `${STATIC}local-attachments.js`
  );
  const storage = await productStorage();
  t.after(() => storage.close());
  const bytes = Uint8Array.of(4, 2);
  const checksum = createHash('sha256').update(bytes).digest('hex');
  const file = { id: 'a-busy-file', checksum, size: bytes.length };
  let api;
  const proxy = {
    register(name, methods) {
      api = methods;
    },
    broadcast() {},
  };
  let downloads = 0;
  createLocalAttachments({
    storage,
    proxy,
    account: () => ({ userId: USER, deviceId: 'ab'.repeat(32) }),
    report: assert.fail,
    async fetchRemote(input, { destination, published }) {
      if (++downloads < 3) throw Object.assign(tooMany(), { code: 429 });
      const draft = await storage.binary.open(destination);
      try {
        await draft.write(bytes);
        return await draft.seal({ published });
      } finally {
        await draft.close();
      }
    },
  });
  assert.equal(await api.fetch(file), true);
  assert.equal(downloads, 3);
});

test('a pace that outlasts the retry leaves the upload busy', async () => {
  const lib = await load();
  const { manifest, blobs, keyring } = await makeFile(lib, 2);
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  blobs.set(sealed.id, new TextEncoder().encode(sealed.text));
  const paced = new Set(manifest.chunks.map((entry) => entry.slice(0, 64)));
  const attempts = new Map();
  const remote = {
    have: async () => [],
    async put(scope, id) {
      attempts.set(id, (attempts.get(id) ?? 0) + 1);
      if (!paced.has(id)) return;
      throw Object.assign(new Error('Too many requests'), {
        code: 'Too many requests',
        status: 429,
      });
    },
  };
  const store = { read: (id) => blobs.get(id) ?? null };
  const uploader = lib.upload.createUploader({ blobs: store, remote });
  const done = await uploader.push({
    scope: manifest.scope,
    manifest,
    manifestId: sealed.id,
  });
  assert.equal(done.state, 'busy');
  assert.equal(done.failed, 0);
  assert.equal(done.busy, paced.size);
  assert.equal(done.sent, 1);
  for (const id of paced) assert.equal(attempts.get(id), 2);
});
