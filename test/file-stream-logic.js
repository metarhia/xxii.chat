'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const fixture = require('./fixtures/multi-device/file.json');

const USER = 'cd'.repeat(32);
const KEY_ID = 'BAQEBAQEBAQEBAQEBAQEBA';
const CHUNK = 1024;
const DOM_ABORT = 20;
const MEDIA = { name: 'holiday.mp4', mime: 'video/mp4', kind: 'video' };

const load = async () => ({
  canonical: await import(STATIC + 'canonical.js'),
  keyring: await import(STATIC + 'keyring.js'),
  scopes: await import(STATIC + 'scopes.js'),
  suite: await import(STATIC + 'suite.js'),
  manifests: await import(STATIC + 'file-manifest.js'),
  chunks: await import(STATIC + 'file-chunks.js'),
  stream: await import(STATIC + 'file-stream.js'),
});

const codeOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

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

const makeFile = async (lib, content, extra = {}) => {
  const scope = lib.scopes.filesScope(USER);
  const makeRing = extra.keyring ? null : await ringOf(lib, scope);
  const keyring = extra.keyring ?? makeRing;
  const options = { keyring, scope, owner: USER, media: MEDIA };
  const writer = lib.stream.createFileWriter({
    ...options,
    chunkSize: CHUNK,
    ...extra.writer,
  });
  const blobs = new Map();
  for await (const sealed of writer.write([content])) {
    blobs.set(sealed.id, sealed.bytes);
  }
  const manifest = await writer.finish({ at: 1 });
  const sealed = await lib.manifests.sealManifest({ keyring, manifest });
  return { scope, keyring, writer, blobs, manifest, sealed };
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
      keyring: file.keyring,
      manifest: file.manifest,
      fetch: fetchOf(file.blobs),
      ...extra,
    }),
  );

test('a file seals, opens and reads back byte for byte', async () => {
  const lib = await load();
  const content = bytesOf(3 * CHUNK + 100);
  const file = await makeFile(lib, content);
  const { manifest, sealed, keyring } = file;
  assert.equal(manifest.length, content.length);
  assert.equal(manifest.chunks.length, 4);
  assert.equal(manifest.state, 'final');
  const opened = await lib.manifests.openManifest({
    keyring,
    text: sealed.text,
    id: sealed.id,
  });
  assert.deepEqual(opened.manifest, manifest);
  assert.equal(opened.id, sealed.id);
  const back = await readAll(lib, { ...file, manifest: opened.manifest });
  assert.deepEqual(new Uint8Array(back), content);
});

test('resume re-seals identical bytes and dedups finished chunks', async () => {
  const lib = await load();
  const content = bytesOf(4 * CHUNK + 9);
  const scope = lib.scopes.filesScope(USER);
  const keyring = await ringOf(lib, scope);
  const writer = {
    fileId: 'AgICAgICAgICAgICAgICAg',
    salt: new Uint8Array(16).fill(8),
  };
  const full = await makeFile(lib, content, { keyring, writer });
  const partial = lib.stream.createFileWriter({
    keyring,
    scope,
    owner: USER,
    media: MEDIA,
    chunkSize: CHUNK,
    ...writer,
  });
  const stored = new Map();
  for await (const sealed of partial.write([content])) {
    stored.set(sealed.id, sealed.bytes);
    if (stored.size === 2) break;
  }
  assert.equal(stored.size, 2);
  const again = lib.stream.createFileWriter({
    keyring,
    scope,
    owner: USER,
    media: MEDIA,
    chunkSize: CHUNK,
    ...writer,
  });
  let skipped = 0;
  for await (const sealed of again.write([content])) {
    if (stored.has(sealed.id)) {
      skipped++;
      assert.deepEqual(stored.get(sealed.id), sealed.bytes);
    }
    stored.set(sealed.id, sealed.bytes);
  }
  assert.equal(skipped, 2);
  const manifest = await again.finish({ at: 1 });
  assert.deepEqual(manifest, full.manifest);
  assert.deepEqual([...stored.keys()].sort(), [...full.blobs.keys()].sort());
  const fresh = await makeFile(lib, content, { keyring });
  assert.notEqual(fresh.manifest.salt, manifest.salt);
  const shared = [...fresh.blobs.keys()].filter((id) => stored.has(id));
  assert.equal(shared.length, 0);
});

test('a new revision shares unchanged chunks only', async () => {
  const lib = await load();
  const content = bytesOf(3 * CHUNK);
  const scope = lib.scopes.filesScope(USER);
  const keyring = await ringOf(lib, scope);
  const writer = {
    fileId: 'AgICAgICAgICAgICAgICAg',
    salt: new Uint8Array(16).fill(8),
  };
  const v0 = await makeFile(lib, content, { keyring, writer });
  const changed = content.slice();
  changed[2 * CHUNK + 1] ^= 255;
  const parent = v0.sealed.id;
  const next = { ...writer, rev: 1, parent };
  const v1 = await makeFile(lib, changed, { keyring, writer: next });
  const ids = (file) => file.manifest.chunks.map((e) => e.slice(0, 64));
  const [a, b] = [ids(v0), ids(v1)];
  assert.equal(a[0], b[0]);
  assert.equal(a[1], b[1]);
  assert.notEqual(a[2], b[2]);
  assert.equal(v1.manifest.parent, parent);
  assert.equal(v1.manifest.rev, 1);
  const back = await readAll(lib, v1);
  assert.deepEqual(new Uint8Array(back), changed);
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
    lib.stream.readFile({ keyring: file.keyring, manifest, fetch, start, end }),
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
      keyring: file.keyring,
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
      keyring: file.keyring,
      manifest: file.manifest,
      fetch: fetchOf(file.blobs),
      signal: controller.signal,
    }),
  );
  assert.equal(await codeOf(aborted), DOM_ABORT);
});

test('manifest and chunk limits are enforced when writing', async () => {
  const lib = await load();
  const scope = lib.scopes.filesScope(USER);
  const keyring = await ringOf(lib, scope);
  const base = { keyring, scope, owner: USER, media: MEDIA };
  const small = () => lib.stream.createFileWriter({ ...base, chunkSize: 10 });
  assert.equal(
    await codeOf(Promise.resolve().then(small)),
    'file/manifest-chunk-size',
  );
  const huge = () =>
    lib.stream.createFileWriter({ ...base, chunkSize: 17 * 1024 * 1024 });
  assert.equal(
    await codeOf(Promise.resolve().then(huge)),
    'file/manifest-chunk-size',
  );
  const none = () =>
    lib.stream.createFileWriter({
      ...base,
      keyring: lib.keyring.createKeyring(),
    });
  assert.equal(await codeOf(Promise.resolve().then(none)), 'file/no-key');
  const writer = lib.stream.createFileWriter({ ...base, chunkSize: CHUNK });
  assert.equal(await codeOf(writer.finish()), 'file/writer-state');
  const empty = lib.stream.createFileWriter({ ...base, chunkSize: CHUNK });
  for await (const sealed of empty.write([])) assert.fail(sealed.index);
  const manifest = await empty.finish({ at: 1 });
  assert.equal(manifest.length, 0);
  assert.deepEqual(manifest.chunks, []);
  await lib.manifests.validateManifest(manifest);
});

test('the writer reproduces the checked-in fixture', async () => {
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
  const writer = lib.stream.createFileWriter({
    keyring,
    scope: fixture.scope,
    owner: fixture.owner,
    media: fixture.manifest.media,
    chunkSize: fixture.manifest.chunkSize,
    fileId: fixture.manifest.fileId,
    salt: canonical.unb64u(fixture.manifest.salt, 16),
  });
  const content = canonical.unb64u(fixture.content);
  const bodies = [];
  const source = [content.subarray(0, 700), content.subarray(700)];
  for await (const sealed of writer.write(source)) {
    bodies.push(canonical.b64u(sealed.bytes));
  }
  assert.deepEqual(bodies, fixture.chunks);
  const manifest = await writer.finish({ at: fixture.manifest.at });
  assert.deepEqual(manifest, fixture.manifest);
});

const counting = (total, piece) => {
  const state = { produced: 0 };
  const source = (async function* () {
    while (state.produced < total) {
      const size = Math.min(piece, total - state.produced);
      state.produced += size;
      yield bytesOf(size);
    }
  })();
  return { state, source };
};

test('the chunker re-blocks any source into exact chunks', async () => {
  const lib = await load();
  const { chunksOf } = lib.stream;
  const content = bytesOf(10 * CHUNK + 77);
  const cut = (sizes) => {
    const pieces = [];
    let at = 0;
    for (const size of sizes) {
      pieces.push(content.subarray(at, at + size));
      at += size;
    }
    pieces.push(content.subarray(at));
    return pieces;
  };
  const shapes = [[], [1], [0, 5, 0], [CHUNK], [CHUNK - 1, 2], [3000, 1, 4000]];
  for (const sizes of shapes) {
    const pieces = cut(sizes);
    const sources = [
      pieces,
      (async function* () {
        yield* pieces;
      })(),
      new ReadableStream({
        start(controller) {
          for (const piece of pieces) controller.enqueue(piece);
          controller.close();
        },
      }),
    ];
    for (const source of sources) {
      const parts = [];
      for await (const part of chunksOf(source, CHUNK)) parts.push(part);
      const lengths = parts.map((part) => part.length);
      assert.deepEqual(lengths.slice(0, 10), new Array(10).fill(CHUNK));
      assert.equal(lengths[10], 77);
      assert.equal(lengths.length, 11);
      assert.deepEqual(Buffer.concat(parts), Buffer.from(content));
    }
  }
  const none = [];
  for await (const part of chunksOf([], CHUNK)) none.push(part);
  assert.equal(none.length, 0);
  const bad = async () => {
    for await (const part of chunksOf(['text'], CHUNK)) assert.fail(part);
  };
  assert.equal(await codeOf(bad()), 'file/source');
});

test('the writer pulls the source lazily', async () => {
  const lib = await load();
  const scope = lib.scopes.filesScope(USER);
  const keyring = await ringOf(lib, scope);
  const total = 64 * CHUNK;
  const { state, source } = counting(total, 4000);
  const writer = lib.stream.createFileWriter({
    keyring,
    scope,
    owner: USER,
    media: MEDIA,
    chunkSize: CHUNK,
  });
  let received = 0;
  let lead = 0;
  for await (const sealed of writer.write(source)) {
    received += sealed.length;
    lead = Math.max(lead, state.produced - received);
  }
  assert.equal(received, total);
  assert.ok(lead <= CHUNK + 4000, `source ran ${lead} bytes ahead`);
  assert.equal((await writer.finish()).length, total);
});

const MB = 1024 * 1024;
const BIG_MB = Number(process.env.FILE_STREAM_MB ?? 256);
const BIG_CHUNK = MB;
const GROWTH_LIMIT = 192 * MB;

const fillAt = (bytes, offset) => {
  const words = new Uint32Array(
    bytes.buffer,
    bytes.byteOffset,
    bytes.length >> 2,
  );
  const base = offset >> 2;
  for (let i = 0; i < words.length; i++) {
    words[i] = Math.imul(i + base + 1, 0x9e3779b1) ^ ((i + base) >>> 3);
  }
};

const pattern = (total, piece) =>
  (async function* () {
    for (let offset = 0; offset < total; offset += piece) {
      const bytes = new Uint8Array(Math.min(piece, total - offset));
      fillAt(bytes, offset);
      yield bytes;
    }
  })();

test(`a ${BIG_MB} MiB stream seals and reads with bounded memory`, async () => {
  const lib = await load();
  const scope = lib.scopes.filesScope(USER);
  const keyring = await ringOf(lib, scope);
  const total = BIG_MB * MB;
  const options = {
    keyring,
    scope,
    owner: USER,
    media: { name: 'big.bin', mime: 'application/octet-stream' },
    chunkSize: BIG_CHUNK,
    fileId: 'AgICAgICAgICAgICAgICAg',
    salt: new Uint8Array(16).fill(6),
  };
  const writer = lib.stream.createFileWriter(options);
  let peak = 0;
  let base = 0;
  let count = 0;
  const sample = () => {
    peak = Math.max(peak, process.memoryUsage().rss - base);
  };
  const started = Date.now();
  for await (const sealed of writer.write(pattern(total, 262144 + 4))) {
    if (count++ === 3) base = process.memoryUsage().rss;
    if (count % 8 === 0) sample();
    assert.equal(sealed.bytes.length, sealed.length + 16);
  }
  const manifest = await writer.finish({ at: 1 });
  assert.equal(manifest.length, total);
  assert.equal(manifest.chunks.length, Math.ceil(total / BIG_CHUNK));
  const wrote = Date.now() - started;
  const fetch = async (index) => {
    const size = Math.min(BIG_CHUNK, total - index * BIG_CHUNK);
    const plaintext = new Uint8Array(size);
    fillAt(plaintext, index * BIG_CHUNK);
    const file = { scope, key: manifest.key, fileId: manifest.fileId };
    file.salt = manifest.salt;
    const sealed = await lib.chunks.sealChunk({
      keyring,
      file,
      index,
      plaintext,
    });
    return sealed.bytes;
  };
  let offset = 0;
  const reader = lib.stream.readFile({ keyring, manifest, fetch, ahead: 2 });
  for await (const part of reader) {
    const expected = new Uint8Array(part.length);
    fillAt(expected, offset);
    assert.equal(Buffer.compare(part, expected), 0, `bytes at ${offset}`);
    offset += part.length;
    if ((offset / BIG_CHUNK) % 8 === 0) sample();
  }
  assert.equal(offset, total);
  const growth = Math.round(peak / MB);
  const spent = Date.now() - started;
  const note = `${BIG_MB} MiB: rss growth ${growth} MiB, write ${wrote} ms`;
  console.log(`${note}, total ${spent} ms`);
  assert.ok(peak < GROWTH_LIMIT, `rss grew by ${growth} MiB`);
});
