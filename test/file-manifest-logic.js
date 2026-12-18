'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

const STATIC = '../application/static/';
const fixture = require('./fixtures/multi-device/file.json');
const { generate } = require('./fixtures/multi-device/generate-files.js');
const { codeOf } = require('./fakes.js');

const MIB = 1024 * 1024;

const load = async () => ({
  canonical: await import(`${STATIC}canonical.js`),
  suite: await import(`${STATIC}suite.js`),
  manifests: await import(`${STATIC}file-manifest.js`),
  chunks: await import(`${STATIC}file-chunks.js`),
  details: await import(`${STATIC}file-details.js`),
});

const bytesOf = (length, seed = 1) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 13 + seed) & 255;
  return bytes;
};

const makeFile = async (lib, content, fileKey = lib.manifests.newFileKey()) => {
  const size = lib.manifests.chunkSizeOf(content.length);
  const blobs = new Map();
  const chunks = [];
  for (let at = 0; at < content.length; at += size) {
    const plaintext = content.subarray(at, at + size);
    const index = chunks.length;
    const sealed = await lib.chunks.sealChunk({ fileKey, index, plaintext });
    blobs.set(sealed.id, sealed.bytes);
    chunks.push({ id: sealed.id, plain: sealed.plain });
  }
  const length = content.length;
  const manifest = lib.manifests.createManifest({ length, chunks });
  const sealed = await lib.manifests.sealManifest({ fileKey, manifest });
  return { fileKey, blobs, manifest, sealed };
};

const readBack = async (lib, { fileKey, manifest, blobs }) => {
  const parts = [];
  for (let index = 0; index < manifest.chunks.length; index++) {
    const { id } = lib.manifests.entryOf(manifest, index);
    const bytes = blobs.get(id);
    const args = { fileKey, manifest, index, bytes };
    parts.push(await lib.chunks.openChunk(args));
  }
  return Buffer.concat(parts);
};

const edited = (lib, text, change) => {
  const record = JSON.parse(text);
  change(record);
  return lib.canonical.canonicalText(record);
};

const nonceOf = async (lib, fileKey, plaintext) => {
  const { manifests } = lib;
  const pt = await manifests.plainHashOf(plaintext);
  const len = plaintext.length;
  const header = { v: manifests.VERSION, index: 0, len, pt };
  const empty = manifests.EMPTY;
  return manifests.deriveKey(fileKey, empty, 'file-chunk', header);
};

test('a sealed manifest shows only its version', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * MIB + 5));
  const { text } = file.sealed;
  for (const entry of file.manifest.chunks) {
    assert.equal(text.includes(entry.slice(0, 64)), false);
    assert.equal(text.includes(entry.slice(64)), false);
  }
  const record = JSON.parse(text);
  assert.deepEqual(Object.keys(record).sort(), ['ct', 'iv', 'v']);
  assert.equal(record.v, lib.manifests.VERSION);
  const names = Object.keys(file.manifest).sort();
  assert.deepEqual(names, ['chunkSize', 'chunks', 'length', 'v']);
});

test('the same open file has one address everywhere', async () => {
  const lib = await load();
  const content = bytesOf(MIB + 7);
  const a = await makeFile(lib, content, null);
  const b = await makeFile(lib, content, null);
  assert.equal(a.sealed.id, b.sealed.id);
  assert.equal(a.sealed.text, lib.canonical.canonicalText(a.manifest));
  const first = content.subarray(0, MIB);
  const { id } = lib.manifests.entryOf(a.manifest, 0);
  assert.equal(id, createHash('sha256').update(first).digest('hex'));
  const opened = await lib.manifests.openManifest({ text: a.sealed.text });
  assert.deepEqual(opened.manifest, a.manifest);
  assert.deepEqual(new Uint8Array(await readBack(lib, a)), content);
});

test('sealed files differ by key and repeat for the same key', async () => {
  const lib = await load();
  const content = bytesOf(MIB + 9);
  const a = await makeFile(lib, content);
  const b = await makeFile(lib, content);
  const again = await makeFile(lib, content, a.fileKey);
  assert.notEqual(a.sealed.id, b.sealed.id);
  for (const id of b.blobs.keys()) assert.equal(a.blobs.has(id), false);
  assert.equal(again.sealed.id, a.sealed.id);
  assert.deepEqual([...again.blobs.keys()], [...a.blobs.keys()]);
  const plain = await lib.manifests.plainHashOf(content.subarray(0, MIB));
  assert.equal(a.blobs.has(plain), false);
});

test('the fixture opens and regenerates identically', async () => {
  const lib = await load();
  const { canonical } = lib;
  const content = canonical.unb64u(fixture.content);
  const keys = [
    ['sealed', canonical.unhex(fixture.fileKey, 32)],
    ['open', null],
  ];
  for (const [name, fileKey] of keys) {
    const file = fixture[name];
    const opened = await lib.manifests.openManifest({
      fileKey,
      text: file.manifestText,
      id: file.manifestId,
    });
    assert.deepEqual(opened.manifest, file.manifest);
    const blobs = new Map();
    for (const text of file.chunks) {
      const bytes = canonical.unb64u(text);
      blobs.set(await lib.manifests.blobIdOf(bytes), bytes);
    }
    const back = await readBack(lib, { ...opened, fileKey, blobs });
    assert.deepEqual(back, Buffer.from(content));
    const details = await lib.details.openDetails({
      fileKey,
      text: file.detailsText,
      id: file.detailsId,
    });
    assert.deepEqual(details, file.details);
  }
  assert.deepEqual(await generate(), fixture);
});

test('tampered, truncated and extended chunks are rejected', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * MIB + 5));
  const { manifest, fileKey, blobs } = file;
  const id = (index) => lib.manifests.entryOf(manifest, index).id;
  const good = blobs.get(id(0));
  const open = (index, bytes) =>
    lib.chunks.openChunk({ fileKey, manifest, index, bytes });
  assert.equal((await open(0, good)).length, MIB);
  const flipped = good.slice();
  flipped[10] ^= 1;
  assert.equal(await codeOf(open(0, flipped)), 'file/chunk-hash');
  const short = good.subarray(0, good.length - 1);
  assert.equal(await codeOf(open(0, short)), 'file/chunk-length');
  const longer = new Uint8Array(good.length + 1);
  longer.set(good);
  assert.equal(await codeOf(open(0, longer)), 'file/chunk-length');
  assert.equal(await codeOf(open(5, good)), 'file/chunk-index');
  assert.equal(await codeOf(open(1, good)), 'file/chunk-hash');
  const last = blobs.get(id(2));
  assert.equal(last.length, 5 + lib.manifests.TAG_BYTES);
  assert.equal((await open(2, last)).length, 5);
});

test('a chunk cannot move to another index or file', async () => {
  const lib = await load();
  const content = bytesOf(2 * MIB);
  const a = await makeFile(lib, content);
  const b = await makeFile(lib, content);
  const entries = a.manifest.chunks.map((entry) => ({
    id: entry.slice(0, 64),
    plain: entry.slice(64),
  }));
  const swapped = lib.manifests.createManifest({
    length: content.length,
    chunks: [entries[1], entries[0]],
  });
  const bytes = a.blobs.get(entries[1].id);
  const moved = { fileKey: a.fileKey, manifest: swapped, index: 0, bytes };
  const code = await codeOf(lib.chunks.openChunk(moved));
  assert.equal(code, 'file/chunk-decrypt');
  const other = { fileKey: b.fileKey, manifest: a.manifest, index: 1, bytes };
  const foreign = await codeOf(lib.chunks.openChunk(other));
  assert.equal(foreign, 'file/chunk-decrypt');
});

test('a chunk with a wrong plaintext hash is rejected after AEAD', async () => {
  const lib = await load();
  const { manifests } = lib;
  const fileKey = manifests.newFileKey();
  const real = bytesOf(1000, 3);
  const claimed = bytesOf(1000, 4);
  const d = await nonceOf(lib, fileKey, claimed);
  const bytes = await lib.suite.aesSeal(d.key, d.nonce, real, d.aad);
  const id = await manifests.blobIdOf(bytes);
  const plain = await manifests.plainHashOf(claimed);
  const manifest = manifests.createManifest({
    length: 1000,
    chunks: [{ id, plain }],
  });
  const open = lib.chunks.openChunk({ fileKey, manifest, index: 0, bytes });
  assert.equal(await codeOf(open), 'file/chunk-plain');
});

test('a changed source file never repeats a nonce', async () => {
  const lib = await load();
  const fileKey = lib.manifests.newFileKey();
  const a = await nonceOf(lib, fileKey, bytesOf(1000, 1));
  const b = await nonceOf(lib, fileKey, bytesOf(1000, 2));
  assert.notDeepEqual(a.nonce, b.nonce);
  const first = await makeFile(lib, bytesOf(1000, 1), fileKey);
  const second = await makeFile(lib, bytesOf(1000, 2), fileKey);
  const ivOf = (file) => JSON.parse(file.sealed.text).iv;
  assert.notEqual(ivOf(first), ivOf(second));
});

test('a blob id is the plain SHA-256 of the stored bytes', async () => {
  const lib = await load();
  const bytes = bytesOf(100, 9);
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(await lib.manifests.blobIdOf(bytes), digest);
  assert.notEqual(await lib.manifests.plainHashOf(bytes), digest);
});

test('manifest tampering is rejected', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(MIB + 1));
  const { fileKey, sealed } = file;
  const open = (text, id) => lib.manifests.openManifest({ fileKey, text, id });
  const good = await open(sealed.text, sealed.id);
  assert.equal(good.manifest.length, MIB + 1);
  const wrongId = await codeOf(open(sealed.text, 'a'.repeat(64)));
  assert.equal(wrongId, 'file/manifest-id');
  const flip = (name) => (record) => {
    const bytes = lib.canonical.unb64u(record[name]);
    bytes[bytes.length >> 1] ^= 1;
    record[name] = lib.canonical.b64u(bytes);
  };
  const cases = [
    ['ct', flip('ct'), 'file/manifest-decrypt'],
    ['iv', flip('iv'), 'file/manifest-decrypt'],
    ['version', (r) => void (r.v = 2), 'file/manifest-version'],
    ['extra', (r) => void (r.x = 1), 'file/blob-fields'],
  ];
  for (const [name, change, code] of cases) {
    const text = edited(lib, sealed.text, change);
    assert.equal(await codeOf(open(text)), code, name);
  }
  const spaced = await codeOf(open(` ${sealed.text}`));
  assert.equal(spaced, 'canonical/not-canonical');
  const huge = await codeOf(open('x'.repeat(5 * MIB)));
  assert.equal(huge, 'file/manifest-size');
});

test('forged manifest contents fail validation', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(2 * MIB + 1), null);
  const { manifest } = file;
  const check = (change) => {
    const forged = { ...structuredClone(manifest), ...change };
    try {
      lib.manifests.validateManifest(forged);
      return '';
    } catch (error) {
      return error.code;
    }
  };
  const fewer = manifest.chunks.slice(1);
  assert.equal(check({}), '');
  assert.equal(
    check({ length: manifest.length + MIB }),
    'file/manifest-chunks',
  );
  assert.equal(check({ chunkSize: 2 * MIB }), 'file/manifest-chunk-size');
  assert.equal(check({ chunks: fewer }), 'file/manifest-chunks');
  assert.equal(check({ chunks: ['x', 'y', 'z'] }), 'file/manifest-chunks');
  assert.equal(check({ length: -1 }), 'file/manifest-length');
  assert.equal(check({ extra: 1 }), 'file/manifest-fields');
  assert.equal(check({ v: 2 }), 'file/manifest-version');
  const empty = lib.manifests.createManifest({ length: 0, chunks: [] });
  assert.deepEqual(empty.chunks, []);
});

test('a storage-only node cannot read manifests or chunks', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(MIB + 3));
  const { manifest, sealed, blobs } = file;
  const text = sealed.text;
  const none = await codeOf(lib.manifests.openManifest({ text }));
  assert.equal(none, 'file/no-key');
  const wrong = new Uint8Array(32).fill(99);
  const other = lib.manifests.openManifest({ fileKey: wrong, text });
  assert.equal(await codeOf(other), 'file/manifest-decrypt');
  const { id } = lib.manifests.entryOf(manifest, 0);
  const bytes = blobs.get(id);
  const guess = { fileKey: wrong, manifest, index: 0, bytes };
  const guessed = await codeOf(lib.chunks.openChunk(guess));
  assert.equal(guessed, 'file/chunk-decrypt');
  const clear = { fileKey: null, manifest, index: 0, bytes };
  const unsealed = await codeOf(lib.chunks.openChunk(clear));
  assert.equal(unsealed, 'file/chunk-length');
  const probe = await lib.chunks.verifyBlob(manifest, 0, bytes, true);
  assert.equal(probe.length, MIB);
});

test('details are a blob of their own, sealed with the file key', async () => {
  const lib = await load();
  const { details: shown, manifests } = lib;
  const fileKey = manifests.newFileKey();
  const details = shown.createDetails({
    name: 'Trip.mp4',
    mime: 'video/mp4',
    duration: 60000,
    poster: lib.canonical.b64u(bytesOf(100)),
    chapters: [{ at: 0, title: 'Begin' }],
    cues: [{ start: 0, end: 1000, text: 'Hello' }],
  });
  const sealed = await shown.sealDetails({ fileKey, details });
  assert.equal(sealed.text.includes('Trip'), false);
  const opened = await shown.openDetails({ fileKey, ...sealed });
  assert.deepEqual(opened, details);
  const other = manifests.newFileKey();
  const foreign = shown.openDetails({ fileKey: other, ...sealed });
  assert.equal(await codeOf(foreign), 'file/details');
  const clear = await shown.sealDetails({ details });
  assert.deepEqual(JSON.parse(clear.text), details);
  const again = await shown.sealDetails({ fileKey, details });
  assert.equal(again.id, sealed.id);
  const big = lib.canonical.b64u(bytesOf(30 * 1024));
  const tooBig = () => shown.createDetails({ ...details, poster: big });
  assert.throws(tooBig, { code: 'file/details' });
  const cue = { start: 5, end: 5, text: 'x' };
  const badCue = () => shown.createDetails({ ...details, cues: [cue] });
  assert.throws(badCue, { code: 'file/details' });
});

test('a file key opens only its own file', async () => {
  const lib = await load();
  const content = bytesOf(MIB + 2);
  const a = await makeFile(lib, content);
  const b = await makeFile(lib, content);
  const own = { fileKey: a.fileKey, text: a.sealed.text, id: a.sealed.id };
  const opened = await lib.manifests.openManifest(own);
  assert.deepEqual(opened.manifest, a.manifest);
  const foreign = { fileKey: a.fileKey, text: b.sealed.text };
  const code = await codeOf(lib.manifests.openManifest(foreign));
  assert.equal(code, 'file/manifest-decrypt');
  const { id } = lib.manifests.entryOf(b.manifest, 0);
  const bytes = b.blobs.get(id);
  const chunk = { fileKey: a.fileKey, manifest: b.manifest, index: 0, bytes };
  const refused = await codeOf(lib.chunks.openChunk(chunk));
  assert.equal(refused, 'file/chunk-decrypt');
});

test('the catalog is bounded and indexes chunks by digest', async () => {
  const lib = await load();
  const { createCatalog } = await import(`${STATIC}file-catalog.js`);
  const catalog = createCatalog();
  const hex = (text) => createHash('sha256').update(text).digest('hex');
  const count = 14_000;
  const opened = [];
  for (let file = 0; file < 4; file++) {
    const chunks = Array.from({ length: count }, (_, at) => ({
      id: hex(`${file} ${at}`),
      plain: hex(`${at}`),
    }));
    const length = count * MIB;
    const manifest = lib.manifests.createManifest({ length, chunks });
    const fileKey = lib.manifests.newFileKey();
    const sealed = await lib.manifests.sealManifest({ fileKey, manifest });
    await catalog.open(sealed.id, sealed.text, fileKey);
    opened.push({ id: sealed.id, length: sealed.text.length, fileKey });
  }
  const total = (items) => items.reduce((sum, item) => sum + item.length, 0);
  const LIMIT = 8 * MIB;
  assert.ok(total(opened) > LIMIT && total(opened.slice(1)) <= LIMIT);
  const kept = opened.map(({ id, fileKey }) => catalog.get(id, fileKey));
  assert.deepEqual(
    kept.map((known) => known !== null),
    [false, true, true, true],
  );
  const found = catalog.chunk(hex('3 5'));
  assert.deepEqual(found, { blob: opened[3].id, index: 5 });
  const [, , other, last] = opened;
  assert.throws(() => catalog.get(last.id, other.fileKey), {
    code: 'file/no-key',
  });
  assert.throws(() => catalog.get(last.id), { code: 'file/no-key' });
  catalog.forget(last.id);
  assert.equal(catalog.get(last.id, last.fileKey), null);
});
