'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/files-kit.js');

const { bytesOf, sourceOf, collect, createWorld, relay, MARKER } = kit;

const LENGTH = 3 * 1024 * 1024 + 12345;
const CHUNK = 1024 * 1024;
const INPUT = { name: 'clip.bin', mime: 'application/octet-stream' };

const addOn = async (world, device, bytes = bytesOf(LENGTH, 7), more = {}) => {
  const added = await device.files.add({
    source: sourceOf(bytes),
    chunkSize: CHUNK,
    ...INPUT,
    ...more,
  });
  await device.files.reconcile();
  return added;
};

const settled = async (world) => {
  await relay(world.a, world.b);
  await world.b.files.reconcile();
};

const plain = (server, text = MARKER) => {
  for (const store of server.scopes.values()) {
    for (const bytes of store.values()) {
      if (Buffer.from(bytes).includes(text)) return true;
    }
  }
  return false;
};

test('a file added on one device is read on another', async () => {
  const world = await createWorld();
  const { a, b, server } = world;
  const bytes = bytesOf(LENGTH, 7);
  const added = await addOn(world, a, bytes);
  assert.equal(added.length, LENGTH);
  assert.equal(server.scopes.get(world.scope).size, 5);
  assert.equal(plain(server), false);
  await settled(world);
  const listed = await b.files.list();
  assert.equal(listed.items.length, 1);
  const [item] = listed.items;
  assert.equal(item.name, 'clip.bin');
  assert.equal(item.status, 'remote');
  assert.equal(item.present, 0);
  const middle = await collect(b.files.range(item.fileId, 1000, CHUNK + 5000));
  assert.deepEqual(middle, Buffer.from(bytes.subarray(1000, CHUNK + 5000)));
  const part = (await b.files.list()).items[0];
  assert.equal(part.status, 'remote');
  assert.equal(part.present, 0);
  const done = await b.files.fetch({ fileId: item.fileId });
  assert.equal(done.state, 'complete');
  const all = await collect(b.files.range(item.fileId, 0, LENGTH));
  assert.deepEqual(all, Buffer.from(bytes));
  assert.equal((await b.files.list()).items[0].status, 'complete');
  assert.equal(b.reports.length, 0);
});

test('an interrupted download resumes with missing chunks only', async () => {
  const world = await createWorld();
  const { a, b, server } = world;
  const added = await addOn(world, a);
  await settled(world);
  let seen = 0;
  server.tamper = (id, bytes) => {
    seen++;
    if (seen > 2) throw new Error('connection lost');
    return bytes;
  };
  const first = await b.files.fetch({ fileId: added.fileId });
  assert.notEqual(first.state, 'complete');
  assert.equal((await b.files.list()).items[0].present, 0);
  const entered = Promise.withResolvers();
  const unpause = Promise.withResolvers();
  server.tamper = async (id, bytes) => {
    entered.resolve();
    await unpause.promise;
    return bytes;
  };
  const { fileId } = added;
  const { signal } = new AbortController();
  const pending = b.files.fetch({ fileId, signal });
  await entered.promise;
  assert.deepEqual(await b.files.cancel({ fileId }), { cancelled: true });
  unpause.resolve();
  assert.equal((await pending).state, 'cancelled');
  assert.equal((await b.files.list()).items[0].present, 0);

  server.tamper = null;
  server.gets.length = 0;
  const second = await b.files.fetch({ fileId: added.fileId });
  assert.equal(second.state, 'complete');
  assert.equal(server.gets.filter((get) => get.label === 'b').length, 2);
});

test('a tampered mesh chunk is refused and refetched', async () => {
  const world = await createWorld();
  const { a, b, server } = world;
  const bytes = bytesOf(LENGTH, 9);
  const added = await addOn(world, a, bytes);
  await settled(world);
  world.link(a, b);
  const { manifest } = await a.files.describe(added.fileId);
  const second = manifest.chunks[1].slice(0, 64);
  world.meshTamper = (id, bytes) => {
    if (id === second) bytes[100] ^= 1;
    return bytes;
  };
  const done = await b.files.fetch({ fileId: added.fileId });
  assert.equal(done.state, 'complete');
  const all = await collect(b.files.range(added.fileId, 0, LENGTH));
  assert.deepEqual(all, Buffer.from(bytes));
  const fromServer = server.gets.filter((get) => get.label === 'b');
  assert.ok(fromServer.some((get) => get.id === second));
  assert.ok(fromServer.length < 5);
});

test('chunks of another scope or file never become content', async () => {
  const world = await createWorld();
  const { a, b, server } = world;
  const added = await addOn(world, a, bytesOf(LENGTH, 3));
  await settled(world);
  const other = await a.files.add({
    source: sourceOf(bytesOf(2 * CHUNK, 4)),
    chunkSize: CHUNK,
    name: 'other.bin',
    mime: 'application/octet-stream',
  });
  assert.ok(other.fileId);
  const foreign = [...server.scopes.get(world.scope).values()][0];
  server.tamper = () => foreign.slice();
  const result = await b.files.fetch({ fileId: added.fileId });
  assert.notEqual(result.state, 'complete');
  const read = collect(b.files.range(added.fileId, 0, 10));
  await assert.rejects(read, { code: 'file/unavailable' });
  const view = (await b.files.list()).items.find(
    (item) => item.fileId === added.fileId,
  );
  assert.notEqual(view.status, 'complete');
});

test('quota exhaustion stops cleanly and the download recovers', async () => {
  const world = await createWorld();
  const { a, b } = world;
  const added = await addOn(world, a);
  await settled(world);
  const { binary } = b.replica;
  let writes = 0;
  b.replica.binary = {
    ...binary,
    async open(options) {
      const file = await binary.open(options);
      if (!file || !options.id?.startsWith('body-')) return file;
      return {
        ...file,
        async write(...args) {
          if (++writes > 1) {
            throw new DOMException('full', 'QuotaExceededError');
          }
          return file.write(...args);
        },
      };
    },
  };
  const first = await b.files.fetch({ fileId: added.fileId });
  assert.equal(first.state, 'quota');
  const view = (await b.files.list()).items[0];
  assert.equal(view.present, 0);
  assert.equal(view.complete, false);
  b.replica.binary = binary;
  const second = await b.files.fetch({ fileId: added.fileId });
  assert.equal(second.state, 'complete');
  const all = await collect(b.files.range(added.fileId, 0, LENGTH));
  assert.equal(all.length, LENGTH);
});

test('an incomplete native write stays unreadable', async () => {
  const world = await createWorld();
  const { a, b } = world;
  const added = await addOn(world, a);
  await settled(world);
  const { manifest } = await b.files.describe(added.fileId);
  const state = await b.files.current();
  await state.bodies.begin(added.manifestId);
  await state.bodies.append(added.manifestId, Uint8Array.of(1, 2, 3), {
    offset: 0,
  });
  assert.equal(state.bodies.has(added.manifestId), false);
  await assert.rejects(state.bodies.complete(added.manifestId, manifest));
  const first = manifest.chunks[0].slice(0, 64);
  assert.equal(await b.files.blobs.read(first), null);
});

test('eviction keeps shared copies and warns about the only one', async () => {
  const world = await createWorld();
  const { a, b, server } = world;
  const added = await addOn(world, a);
  await settled(world);
  const view = (await a.files.list()).items[0];
  assert.equal(view.status, 'complete');
  const done = await a.files.evict({ fileId: added.fileId });
  assert.equal(done.needsConfirmation, false);
  assert.ok(done.evicted >= 4);
  assert.equal((await a.files.list()).items[0].present, 0);
  assert.equal(server.scopes.get(world.scope).size, 5);
  assert.equal((await a.files.list()).items.length, 1);
  await b.files.fetch({ fileId: added.fileId });
  server.scopes.get(world.scope).clear();
  const guarded = await b.files.evict({ fileId: added.fileId });
  assert.equal(guarded.evicted, 0);
  assert.equal(guarded.needsConfirmation, true);
  assert.equal((await b.files.list()).items[0].complete, true);
  const forced = await b.files.evict({ fileId: added.fileId, explicit: true });
  assert.ok(forced.evicted >= 4);
  assert.ok(forced.warnings.length >= 4);
});

test('a shared delete propagates as a tombstone and keeps chunks', async () => {
  const world = await createWorld();
  const { a, b } = world;
  const added = await addOn(world, a);
  await settled(world);
  await b.files.fetch({ fileId: added.fileId });
  const deleted = await a.files.remove({ fileId: added.fileId });
  assert.equal(deleted.rev, 1);
  assert.equal((await a.files.list()).items.length, 0);
  await relay(a, b);
  await b.files.reconcile();
  assert.equal((await b.files.list()).items.length, 0);
  assert.ok(b.files.blobs.has(added.manifestId));
  await assert.rejects(a.files.remove({ fileId: added.fileId }), {
    code: 'retention/already-deleted',
  });
  const young = await b.files.collect();
  assert.equal(young.removed, 0);
  assert.equal(young.tombstones.waiting >= 0, true);
});

test('a relay can serve ciphertext without a content key', async () => {
  const world = await createWorld();
  const { lib, a, b, server } = world;
  const bytes = bytesOf(LENGTH, 5);
  const added = await addOn(world, a, bytes);
  await settled(world);
  const remote = server.remoteFor([world.scope], 's');
  const ids = [];
  let after;
  do {
    const page = await remote.list(world.scope, after);
    ids.push(...page.ids);
    after = page.next;
  } while (after);
  assert.equal(ids.length, 5);
  for (const id of ids) {
    const stored = await remote.get(world.scope, id);
    assert.equal(Buffer.from(stored).includes(MARKER), false);
  }
  assert.equal(
    (await b.files.fetch({ fileId: added.fileId })).state,
    'complete',
  );
  const all = await collect(b.files.range(added.fileId, 0, LENGTH));
  assert.deepEqual(all, Buffer.from(bytes));
  const empty = lib.keyring.createKeyring();
  const text = Buffer.from(await remote.get(world.scope, added.manifestId));
  await assert.rejects(lib.manifest.openManifest({ keyring: empty, text }));
});

test('collecting unreferenced ciphertext also frees the relay', async () => {
  const world = await createWorld();
  const { lib, a, server, scope } = world;
  const orphan = bytesOf(2048, 9);
  const id = await lib.manifest.blobIdOf(orphan);
  await a.files.current();
  await a.files.blobs.put(id, orphan);
  await server.remoteFor([scope], 'a').put(scope, id, orphan);
  assert.equal(server.scopes.get(scope).has(id), true);
  const young = await a.files.collect();
  assert.equal(young.removed, 0);
  world.clock.time += 30 * 24 * 60 * 60 * 1000;
  const done = await a.files.collect();
  assert.equal(done.removed, 1);
  assert.equal(done.remoteRemoved, 1);
  assert.deepEqual(server.removed, [id]);
  assert.equal(server.scopes.get(scope).has(id), false);
});
