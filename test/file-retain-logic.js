'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/files-kit.js');

const { bytesOf, sourceOf, createWorld, relay } = kit;

const CHUNK = 1024 * 1024;
const DAY = 24 * 60 * 60 * 1000;

const addOn = async (device, bytes = bytesOf(2 * CHUNK + 50, 6)) => {
  const added = await device.files.add({
    source: sourceOf(bytes),
    chunkSize: CHUNK,
    name: 'doc.bin',
    mime: 'application/octet-stream',
  });
  await device.files.reconcile();
  return added;
};

test('a pinned file is never evicted until it is unpinned', async () => {
  const world = await createWorld();
  const { a } = world;
  const added = await addOn(a);
  await a.files.configure({ selected: { fileIds: [added.fileId] } });
  const refused = await a.files.evict({ fileId: added.fileId });
  assert.equal(refused.evicted, 0);
  assert.ok(refused.refused.every((entry) => entry.reason === 'pinned'));
  assert.equal((await a.files.list()).items[0].complete, true);
  await a.files.configure({ selected: { fileIds: [] } });
  const done = await a.files.evict({ fileId: added.fileId });
  assert.equal(done.evicted, 3);
  const view = (await a.files.list()).items[0];
  assert.equal(view.present, 0);
  assert.equal(view.status, 'remote');
});

test('an evicted file is read again from another source', async () => {
  const world = await createWorld();
  const { a, b } = world;
  const bytes = bytesOf(2 * CHUNK + 50, 8);
  const added = await addOn(a, bytes);
  await relay(a, b);
  await b.files.reconcile();
  await a.files.evict({ fileId: added.fileId });
  const part = [];
  for await (const piece of a.files.range(added.fileId, 5, 50)) {
    part.push(Buffer.from(piece));
  }
  assert.deepEqual(Buffer.concat(part), Buffer.from(bytes.subarray(5, 50)));
  assert.equal((await a.files.list()).items[0].present, 0);
});

test('collection removes only blobs no manifest references', async () => {
  const world = await createWorld();
  const { a, b, clock } = world;
  await addOn(a);
  const orphan = bytesOf(900, 5);
  const orphanId = await world.lib.manifest.blobIdOf(orphan);
  await a.files.blobs.put(orphanId, orphan);
  clock.time += 2 * 60 * 60 * 1000;
  const early = await a.files.collect();
  assert.equal(early.removed, 0);
  clock.time += 10 * DAY;
  const later = await a.files.collect();
  assert.equal(later.removed, 1);
  assert.equal(a.files.blobs.has(orphanId), false);
  assert.equal((await a.files.list()).items[0].complete, true);
  await relay(a, b);
  await b.files.reconcile();
  assert.equal((await b.files.list()).items.length, 1);
});

test('a shared delete frees chunks only after the grace period', async () => {
  const world = await createWorld();
  const { a, b, clock } = world;
  const added = await addOn(a);
  await a.files.remove({ fileId: added.fileId });
  await relay(a, b);
  await b.files.reconcile();
  const before = a.files.blobs.count();
  assert.equal(before, 2);
  clock.time += 3 * DAY;
  assert.equal((await a.files.collect()).removed, 0);
  clock.time += 6 * DAY;
  const freed = await a.files.collect();
  assert.equal(freed.removed, 1);
  assert.equal(a.files.blobs.count(), 1);
  assert.equal((await a.files.list()).items.length, 0);
  assert.equal(freed.tombstones.waiting, 1);
});

test('a tombstone waits for devices that did not acknowledge', async () => {
  const world = await createWorld();
  const { a, clock } = world;
  const added = await addOn(a);
  await a.files.remove({ fileId: added.fileId });
  const acked = new Set();
  clock.time += 40 * DAY;
  const unknown = await a.files.collect();
  assert.equal(unknown.tombstones.ready, 0);
  assert.equal(unknown.tombstones.waiting, 1);
  world.devices = () => [
    {
      id: 'laptop',
      lastSeen: clock.time,
      acked: (id) => acked.has(id),
    },
    { id: 'tablet', lastSeen: clock.time - 100 * DAY, acked: new Set() },
  ];
  const waiting = await a.files.collect();
  assert.equal(waiting.tombstones.ready, 0);
  assert.equal(waiting.tombstones.waiting, 1);
  const { items } = await a.files.current().then((s) => s.catalog.load());
  for (const item of items) acked.add(item.id);
  const done = await a.files.collect();
  assert.equal(done.tombstones.ready, 1);
  assert.equal(a.files.blobs.count(), 0);
  const empty = await a.files.current().then((s) => s.catalog.load());
  assert.equal(empty.items.length, 0);
  assert.equal(empty.pending.length, 0);
});

test('tombstone defaults come from the settings', async () => {
  const world = await createWorld();
  const { retention } = world.a.files.settings();
  assert.equal(retention.minRetention, 30 * DAY);
  assert.equal(retention.maxOffline, 90 * DAY);
  assert.equal(retention.grace, 7 * DAY);
  const next = await world.a.files.configure({ retention: { grace: DAY } });
  assert.equal(next.retention.grace, DAY);
  assert.equal(next.retention.minRetention, 30 * DAY);
});
