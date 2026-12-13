'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const STATIC = '../application/static/';
const fixture = require('./fixtures/multi-device/file.json');
const { generate } = require('./fixtures/multi-device/generate-files.js');
const { codeOf } = require('./fakes.js');

const USER = 'cd'.repeat(32);
const OTHER = 'ef'.repeat(32);
const KEY_ID = 'BAQEBAQEBAQEBAQEBAQEBA';
const KEY2_ID = 'BQUFBQUFBQUFBQUFBQUFBQ';
const CHUNK = 1024;
const MEDIA = { name: 'holiday.mp4', mime: 'video/mp4', kind: 'video' };

const load = async () => ({
  canonical: await import(STATIC + 'canonical.js'),
  keyring: await import(STATIC + 'keyring.js'),
  scopes: await import(STATIC + 'scopes.js'),
  suite: await import(STATIC + 'suite.js'),
  manifests: await import(STATIC + 'file-manifest.js'),
  chunks: await import(STATIC + 'file-chunks.js'),
  ids: await import(STATIC + 'ids.js'),
});

const ringOf = async (lib, scope, owner = USER, keyId = KEY_ID, fill = 7) => {
  const keyring = lib.keyring.createKeyring();
  const key = new Uint8Array(32).fill(fill);
  await keyring.add({ scope, owner, epoch: 0, keyId, key });
  return keyring;
};

const bytesOf = (length, seed = 1) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 13 + seed) & 255;
  return bytes;
};

const makeFile = async (lib, content) => {
  const scope = lib.scopes.personalScope(USER);
  const keyring = await ringOf(lib, scope);
  const key = { owner: USER, epoch: 0, keyId: KEY_ID };
  const fileId = lib.ids.randomId();
  const salt = lib.suite.randomBytes(16);
  const file = { scope, key, fileId, salt: lib.canonical.b64u(salt) };
  const blobs = new Map();
  const chunks = [];
  for (let at = 0; at < content.length; at += CHUNK) {
    const plaintext = content.subarray(at, at + CHUNK);
    const index = chunks.length;
    const sealed = await lib.chunks.sealChunk({
      keyring,
      file,
      index,
      plaintext,
    });
    blobs.set(sealed.id, sealed.bytes);
    chunks.push({ id: sealed.id, plain: sealed.plain });
  }
  const manifest = await lib.manifests.createManifest({
    ...file,
    salt,
    length: content.length,
    chunkSize: CHUNK,
    media: MEDIA,
    chunks,
    at: 1,
  });
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  return { scope, keyring, blobs, manifest, sealed };
};

const readBack = async (lib, { keyring, manifest, blobs }) => {
  const parts = [];
  for (let index = 0; index < manifest.chunks.length; index++) {
    const bytes = blobs.get(manifest.chunks[index].slice(0, 64));
    const args = { keyring, manifest, index, bytes };
    parts.push(await lib.chunks.openChunk(args));
  }
  return Buffer.concat(parts);
};

const edited = (lib, text, change) => {
  const record = JSON.parse(text);
  change(record);
  return lib.canonical.canonicalText(record);
};

test('the sealed manifest hides names, types and hashes', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK));
  const { text } = file.sealed;
  assert.equal(text.includes('holiday'), false);
  assert.equal(text.includes('video'), false);
  const { chunks } = file.manifest;
  for (const entry of chunks) {
    assert.equal(text.includes(entry.slice(64)), false);
  }
  const record = JSON.parse(text);
  const keys = Object.keys(record).sort();
  assert.deepEqual(keys, [
    'ct',
    'fileId',
    'keyEpoch',
    'keyId',
    'owner',
    'rev',
    'salt',
    'scope',
    'v',
  ]);
});

test('relay ids come from ciphertext and differ per file', async () => {
  const lib = await load();
  const content = bytesOf(2 * CHUNK);
  const a = await makeFile(lib, content);
  const b = await makeFile(lib, content);
  const idsA = new Set(a.blobs.keys());
  for (const id of b.blobs.keys()) assert.equal(idsA.has(id), false);
  assert.notEqual(a.sealed.id, b.sealed.id);
  const plain = await lib.manifests.plainHashOf(content.subarray(0, CHUNK));
  assert.equal(idsA.has(plain), false);
  const sealedChunk = a.blobs.get(a.manifest.chunks[0].slice(0, 64));
  const id = await lib.manifests.blobIdOf(sealedChunk);
  assert.equal(id, a.manifest.chunks[0].slice(0, 64));
});

test('the fixture opens and regenerates identically', async () => {
  const lib = await load();
  const keyring = lib.keyring.createKeyring();
  const { canonical } = lib;
  await keyring.add({
    scope: fixture.scope,
    owner: fixture.owner,
    epoch: fixture.epoch,
    keyId: fixture.keyId,
    key: canonical.unhex(fixture.key, 32),
  });
  const opened = await lib.manifests.openManifest({
    keyring,
    text: fixture.manifestText,
    id: fixture.manifestId,
  });
  assert.deepEqual(opened.manifest, fixture.manifest);
  const blobs = new Map();
  for (const text of fixture.chunks) {
    const bytes = canonical.unb64u(text);
    blobs.set(await lib.manifests.blobIdOf(bytes), bytes);
  }
  const { manifest } = opened;
  const back = await readBack(lib, { keyring, manifest, blobs });
  assert.deepEqual(back, Buffer.from(canonical.unb64u(fixture.content)));
  assert.deepEqual(await generate(), fixture);
});

test('tampered, truncated and extended chunks are rejected', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK + 5));
  const { manifest, keyring, blobs } = file;
  const [id0] = [manifest.chunks[0].slice(0, 64)];
  const good = blobs.get(id0);
  const open = (index, bytes) =>
    lib.chunks.openChunk({ keyring, manifest, index, bytes });
  assert.equal((await open(0, good)).length, CHUNK);
  const flipped = good.slice();
  flipped[10] ^= 1;
  assert.equal(await codeOf(open(0, flipped)), 'file/chunk-hash');
  const tag = good.slice();
  tag[tag.length - 1] ^= 1;
  assert.equal(await codeOf(open(0, tag)), 'file/chunk-hash');
  const short = good.subarray(0, good.length - 1);
  assert.equal(await codeOf(open(0, short)), 'file/chunk-length');
  const longer = new Uint8Array(good.length + 1);
  longer.set(good);
  assert.equal(await codeOf(open(0, longer)), 'file/chunk-length');
  assert.equal(await codeOf(open(0, new Uint8Array(0))), 'file/chunk-length');
  assert.equal(await codeOf(open(5, good)), 'file/chunk-index');
  const last = manifest.chunks[2].slice(0, 64);
  const lastBytes = blobs.get(last);
  assert.equal(lastBytes.length, 5 + 16);
  assert.equal((await open(2, lastBytes)).length, 5);
});

test('reordered chunks are rejected by hash and by AEAD', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(3 * CHUNK));
  const { manifest, keyring, blobs } = file;
  const id = (index) => manifest.chunks[index].slice(0, 64);
  const open = (target, index, bytes) =>
    lib.chunks.openChunk({ keyring, manifest: target, index, bytes });
  assert.equal(
    await codeOf(open(manifest, 0, blobs.get(id(1)))),
    'file/chunk-hash',
  );
  const chunks = manifest.chunks.map((entry) => ({
    id: entry.slice(0, 64),
    plain: entry.slice(64),
  }));
  const swapped = [chunks[1], chunks[0], chunks[2]];
  const forged = await lib.manifests.createManifest({
    ...manifest,
    chunks: swapped,
  });
  assert.equal(
    await codeOf(open(forged, 0, blobs.get(id(1)))),
    'file/chunk-decrypt',
  );
});

test('a chunk cannot move to another file or scope', async () => {
  const lib = await load();
  const content = bytesOf(2 * CHUNK);
  const a = await makeFile(lib, content);
  const b = await makeFile(lib, content);
  const entries = a.manifest.chunks.map((entry) => ({
    id: entry.slice(0, 64),
    plain: entry.slice(64),
  }));
  const grafted = await lib.manifests.createManifest({
    ...b.manifest,
    chunks: entries,
  });
  const args = { keyring: b.keyring, manifest: grafted };
  const bytes = a.blobs.get(entries[0].id);
  const code = await codeOf(lib.chunks.openChunk({ ...args, index: 0, bytes }));
  assert.equal(code, 'file/chunk-decrypt');
  const scope2 = lib.scopes.personalScope(OTHER);
  const ring2 = await ringOf(lib, scope2, OTHER, KEY_ID, 7);
  const moved = await lib.manifests.createManifest({
    ...a.manifest,
    chunks: entries,
    scope: scope2,
    key: { ...a.manifest.key, owner: OTHER },
  });
  const options = { keyring: ring2, manifest: moved, index: 0, bytes };
  assert.equal(
    await codeOf(lib.chunks.openChunk(options)),
    'file/chunk-decrypt',
  );
});

test('a chunk with a wrong plaintext hash is rejected after AEAD', async () => {
  const lib = await load();
  const scope = lib.scopes.personalScope(USER);
  const keyring = await ringOf(lib, scope);
  const real = bytesOf(CHUNK, 3);
  const claimed = bytesOf(CHUNK, 4);
  const pt = await lib.manifests.plainHashOf(claimed);
  const key = { owner: USER, epoch: 0, keyId: KEY_ID };
  const file = { scope, key, fileId: 'AgICAgICAgICAgICAgICAg' };
  const salt = new Uint8Array(16).fill(5);
  const header = {
    v: 1,
    scope,
    owner: USER,
    fileId: file.fileId,
    keyEpoch: 0,
    keyId: KEY_ID,
    index: 0,
    len: CHUNK,
    pt,
  };
  const contentKey = keyring.material(keyring.find(scope, KEY_ID));
  const d = await lib.manifests.deriveKey(
    contentKey,
    salt,
    'file-chunk',
    header,
  );
  const bytes = await lib.suite.aesSeal(d.key, d.nonce, real, d.aad);
  const id = await lib.manifests.blobIdOf(bytes);
  const manifest = await lib.manifests.createManifest({
    scope,
    key,
    fileId: file.fileId,
    salt,
    length: CHUNK,
    chunkSize: CHUNK,
    media: MEDIA,
    chunks: [{ id, plain: pt }],
  });
  const open = lib.chunks.openChunk({ keyring, manifest, index: 0, bytes });
  assert.equal(await codeOf(open), 'file/chunk-plain');
});

test('a blob id is the plain SHA-256 of the ciphertext', async () => {
  const lib = await load();
  const bytes = bytesOf(100, 9);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(await lib.manifests.blobIdOf(bytes), digest);
  assert.notEqual(await lib.manifests.plainHashOf(bytes), digest);
});

test('a blob id never stands for a plaintext hash', async () => {
  const lib = await load();
  const scope = lib.scopes.personalScope(USER);
  const keyring = await ringOf(lib, scope);
  const plaintext = bytesOf(CHUNK - 3, 5);
  const prefixed = lib.canonical.prefix('file-plain');
  const bytes = lib.canonical.concat(prefixed, plaintext);
  const plain = await lib.manifests.plainHashOf(plaintext);
  const id = await lib.manifests.blobIdOf(bytes);
  assert.equal(id, plain);
  const manifest = await lib.manifests.createManifest({
    scope,
    key: { owner: USER, epoch: 0, keyId: KEY_ID },
    fileId: 'AgICAgICAgICAgICAgICAg',
    salt: new Uint8Array(16).fill(5),
    length: CHUNK,
    chunkSize: CHUNK,
    media: MEDIA,
    chunks: [{ id, plain }],
  });
  const open = lib.chunks.openChunk({ keyring, manifest, index: 0, bytes });
  assert.equal(await codeOf(open), 'file/chunk-decrypt');
});

test('manifest tampering is rejected', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK));
  const { keyring, sealed } = file;
  const open = (text, id) => lib.manifests.openManifest({ keyring, text, id });
  assert.equal((await open(sealed.text, sealed.id)).manifest.rev, 0);
  assert.equal(
    await codeOf(open(sealed.text, 'a'.repeat(64))),
    'file/manifest-id',
  );
  const ct = (record) => {
    const bytes = lib.canonical.unb64u(record.ct);
    bytes[bytes.length >> 1] ^= 1;
    record.ct = lib.canonical.b64u(bytes);
  };
  const cases = [
    ['ct', ct, 'file/manifest-decrypt'],
    ['rev', (r) => void (r.rev = 1), 'file/manifest-decrypt'],
    [
      'fileId',
      (r) => void (r.fileId = 'A'.repeat(22)),
      'file/manifest-decrypt',
    ],
    ['owner', (r) => void (r.owner = OTHER), 'file/key-mismatch'],
    ['keyEpoch', (r) => void (r.keyEpoch = 1), 'file/key-mismatch'],
    ['salt', (r) => void (r.salt = 'A'.repeat(22)), 'file/manifest-decrypt'],
    ['version', (r) => void (r.v = 2), 'file/manifest-version'],
    ['extra', (r) => void (r.x = 1), 'file/blob-fields'],
  ];
  for (const [name, change, code] of cases) {
    const text = edited(lib, sealed.text, change);
    assert.equal(await codeOf(open(text)), code, name);
  }
  assert.equal(
    await codeOf(open(' ' + sealed.text)),
    'canonical/not-canonical',
  );
  assert.equal(
    await codeOf(open(sealed.text.slice(0, -5))),
    'canonical/syntax',
  );
  assert.equal(
    await codeOf(open('x'.repeat(5 * 1024 * 1024))),
    'file/manifest-size',
  );
});

test('forged manifest contents fail validation', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK + 1));
  const { manifest } = file;
  const check = (change) =>
    codeOf(
      lib.manifests.validateManifest(
        structuredClone({ ...manifest, ...change }),
      ),
    );
  assert.equal(await check({}), '');
  assert.equal(
    await check({ length: manifest.length + 1 }),
    'file/manifest-root',
  );
  assert.equal(
    await check({ chunks: manifest.chunks.slice(1) }),
    'file/manifest-chunks',
  );
  assert.equal(
    await check({ chunks: [...manifest.chunks].reverse() }),
    'file/manifest-root',
  );
  assert.equal(await check({ chunkSize: 10 }), 'file/manifest-chunk-size');
  assert.equal(await check({ root: 'a'.repeat(64) }), 'file/manifest-root');
  assert.equal(await check({ state: 'x' }), 'file/manifest-state');
  assert.equal(await check({ media: { name: 'a' } }), 'file/media');
  assert.equal(await check({ media: { name: 'a', mime: 'x' } }), 'file/media');
  assert.equal(await check({ media: { ...MEDIA, extra: 1 } }), 'file/media');
  assert.equal(await check({ scope: 'files:x' }), 'scope/unknown');
  assert.equal(await check({ salt: 'AA' }), 'file/manifest-hash');
  assert.equal(await check({ extra: 1 }), 'file/manifest-fields');
  assert.equal(await check({ state: 'deleted' }), 'file/manifest-deleted');
});

test('a storage-only node cannot read manifests or chunks', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK));
  const { manifest, sealed, blobs } = file;
  const empty = lib.keyring.createKeyring();
  const text = sealed.text;
  assert.equal(
    await codeOf(lib.manifests.openManifest({ keyring: empty, text })),
    'file/no-key',
  );
  const scope = lib.scopes.personalScope(USER);
  const wrong = await ringOf(lib, scope, USER, KEY_ID, 99);
  assert.equal(
    await codeOf(lib.manifests.openManifest({ keyring: wrong, text })),
    'file/manifest-decrypt',
  );
  const bytes = blobs.get(manifest.chunks[0].slice(0, 64));
  const ring = { keyring: empty, manifest, index: 0, bytes };
  assert.equal(await codeOf(lib.chunks.openChunk(ring)), 'file/no-key');
  const ring2 = { keyring: wrong, manifest, index: 0, bytes };
  assert.equal(await codeOf(lib.chunks.openChunk(ring2)), 'file/chunk-decrypt');
  const probe = await lib.chunks.verifyBlob(manifest, 0, bytes);
  assert.equal(probe.length, CHUNK);
});

test('every chunk gets its own key and nonce', async () => {
  const lib = await load();
  const scope = lib.scopes.personalScope(USER);
  const keyring = await ringOf(lib, scope);
  const contentKey = keyring.material(keyring.find(scope, KEY_ID));
  const seen = new Set();
  const header = (change) => ({
    v: 1,
    scope,
    owner: USER,
    fileId: 'AgICAgICAgICAgICAgICAg',
    keyEpoch: 0,
    keyId: KEY_ID,
    index: 0,
    len: CHUNK,
    pt: 'a'.repeat(64),
    ...change,
  });
  const salt = new Uint8Array(16).fill(1);
  const other = new Uint8Array(16).fill(2);
  const variants = [
    [salt, {}],
    [salt, { index: 1 }],
    [salt, { len: CHUNK - 1 }],
    [salt, { pt: 'b'.repeat(64) }],
    [salt, { fileId: 'A'.repeat(22) }],
    [other, {}],
  ];
  for (const [s, change] of variants) {
    const d = await lib.manifests.deriveKey(
      contentKey,
      s,
      'file-chunk',
      header(change),
    );
    seen.add(lib.canonical.hex(d.key) + lib.canonical.hex(d.nonce));
  }
  assert.equal(seen.size, variants.length);
});

test('chunks stay readable after a manifest key rotation', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK));
  const { keyring, scope, manifest } = file;
  await keyring.add({
    scope,
    owner: USER,
    epoch: 1,
    keyId: KEY2_ID,
    key: new Uint8Array(32).fill(42),
  });
  const resealed = await lib.manifests.sealManifest({ keyring, manifest });
  assert.equal(resealed.header.keyId, KEY2_ID);
  assert.notEqual(resealed.id, file.sealed.id);
  const opened = await lib.manifests.openManifest({
    keyring,
    text: resealed.text,
  });
  assert.equal(opened.manifest.key.keyId, KEY_ID);
  const back = await readBack(lib, { ...file, manifest: opened.manifest });
  assert.equal(back.length, manifest.length);
});

test('a tombstone revision keeps identity and drops content', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * CHUNK));
  const { manifest, keyring, sealed } = file;
  const tomb = await lib.manifests.createTombstone(manifest, {
    parent: sealed.id,
    at: 9,
  });
  assert.equal(tomb.state, 'deleted');
  assert.equal(tomb.rev, 1);
  assert.equal(tomb.fileId, manifest.fileId);
  assert.deepEqual(tomb.chunks, []);
  assert.equal(tomb.media, null);
  const text = (await lib.manifests.sealManifest({ keyring, manifest: tomb }))
    .text;
  const opened = await lib.manifests.openManifest({ keyring, text });
  assert.deepEqual(opened.manifest, tomb);
});
