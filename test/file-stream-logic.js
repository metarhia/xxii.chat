'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const fixture = require('./fixtures/multi-device/file.json');
const { codeOf } = require('./fakes.js');

const CHUNK = 1024 * 1024;
const DOM_ABORT = 20;

const load = async () => ({
  canonical: await import(`${STATIC}canonical.js`),
  manifests: await import(`${STATIC}file-manifest.js`),
  chunks: await import(`${STATIC}file-chunks.js`),
  stream: await import(`${STATIC}file-stream.js`),
});

const bytesOf = (length, seed = 1) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (i * 13 + seed) & 255;
  return bytes;
};

const makeFile = async (lib, content) => {
  const fileKey = lib.manifests.newFileKey();
  const blobs = new Map();
  const chunks = [];
  for (let at = 0; at < content.length; at += CHUNK) {
    const plaintext = content.subarray(at, at + CHUNK);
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

const fetchOf = (blobs) => async (index, id) => blobs.get(id);

const collect = async (iterable) => {
  const parts = [];
  for await (const part of iterable) parts.push(part);
  return Buffer.concat(parts);
};

const readAll = (lib, file, extra = {}) =>
  collect(
    lib.stream.readFile({
      fileKey: file.fileKey,
      manifest: file.manifest,
      fetch: fetchOf(file.blobs),
      ...extra,
    }),
  );

test('a file seals, opens and reads back byte for byte', async () => {
  const lib = await load();
  const content = bytesOf(3 * CHUNK + 100);
  const file = await makeFile(lib, content);
  const { manifest, sealed, fileKey } = file;
  assert.equal(manifest.length, content.length);
  assert.equal(manifest.chunks.length, 4);
  const opened = await lib.manifests.openManifest({
    fileKey,
    text: sealed.text,
    id: sealed.id,
  });
  assert.deepEqual(opened.manifest, manifest);
  assert.equal(opened.id, sealed.id);
  const back = await readAll(lib, { ...file, manifest: opened.manifest });
  assert.deepEqual(new Uint8Array(back), content);
});

test('byte ranges map to chunks and read only what they need', async () => {
  const lib = await load();
  const content = bytesOf(3 * CHUNK + 10);
  const file = await makeFile(lib, content);
  const { manifest } = file;
  const parts = lib.manifests.rangeOf(manifest, CHUNK - 2, 2 * CHUNK + 3);
  assert.deepEqual(parts, [
    { index: 0, from: CHUNK - 2, to: CHUNK },
    { index: 1, from: 0, to: CHUNK },
    { index: 2, from: 0, to: 3 },
  ]);
  assert.deepEqual(lib.manifests.rangeOf(manifest, 5, 5), []);
  const tail = lib.manifests.rangeOf(manifest, 3 * CHUNK, 3 * CHUNK + 10);
  assert.deepEqual(tail, [{ index: 3, from: 0, to: 10 }]);
  assert.throws(() => lib.manifests.rangeOf(manifest, 0, manifest.length + 1), {
    code: 'file/range',
  });
  assert.throws(() => lib.manifests.rangeOf(manifest, 9, 3), {
    code: 'file/range',
  });
  const fetched = [];
  const fetch = async (index, id) => {
    fetched.push(index);
    return file.blobs.get(id);
  };
  const start = CHUNK - 2;
  const end = 2 * CHUNK + 3;
  const slice = await collect(
    lib.stream.readFile({
      fileKey: file.fileKey,
      manifest,
      fetch,
      start,
      end,
    }),
  );
  assert.deepEqual(new Uint8Array(slice), content.subarray(start, end));
  assert.deepEqual(fetched, [0, 1, 2]);
});

test('reading fails closed on a bad source and stops fetching', async () => {
  const lib = await load();
  const file = await makeFile(lib, bytesOf(6 * CHUNK));
  const calls = [];
  const fetch = async (index, id) => {
    calls.push(index);
    const bytes = file.blobs.get(id).slice();
    if (index === 1) bytes[0] ^= 1;
    return bytes;
  };
  const read = collect(
    lib.stream.readFile({
      fileKey: file.fileKey,
      manifest: file.manifest,
      fetch,
      ahead: 1,
    }),
  );
  assert.equal(await codeOf(read), 'file/chunk-hash');
  assert.ok(calls.length <= 3);
  const controller = new AbortController();
  controller.abort();
  const aborted = collect(
    lib.stream.readFile({
      fileKey: file.fileKey,
      manifest: file.manifest,
      fetch: fetchOf(file.blobs),
      signal: controller.signal,
    }),
  );
  assert.equal(await codeOf(aborted), DOM_ABORT);
});

test('the reader reads the checked-in fixture', async () => {
  const lib = await load();
  const { canonical } = lib;
  const fileKey = canonical.unhex(fixture.fileKey, 32);
  const { sealed } = fixture;
  const opened = await lib.manifests.openManifest({
    fileKey,
    text: sealed.manifestText,
    id: sealed.manifestId,
  });
  const blobs = new Map();
  for (const [index, text] of sealed.chunks.entries()) {
    const { id } = lib.manifests.entryOf(opened.manifest, index);
    blobs.set(id, canonical.unb64u(text));
  }
  const file = { fileKey, manifest: opened.manifest, blobs };
  const back = await readAll(lib, file);
  assert.deepEqual(new Uint8Array(back), canonical.unb64u(fixture.content));
});
