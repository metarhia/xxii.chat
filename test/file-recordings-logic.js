'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/files-kit.js');

const { bytesOf, collect, createWorld, relay } = kit;

const STATIC = '../application/static/';

const recording = (id, fields, bytes) => ({
  id,
  meta: {
    title: `Call ${id}`,
    state: 'done',
    mime: 'video/webm;codecs=vp9,opus',
    extension: 'webm',
    duration: 61000,
    size: bytes.length,
    ...fields,
  },
  open: async () => ({
    size: bytes.length,
    stream: () =>
      new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(0, 4000));
          controller.enqueue(bytes.subarray(4000));
          controller.close();
        },
      }),
  }),
});

const setup = async () => {
  const lib = await import(STATIC + 'file-recordings.js');
  const world = await createWorld();
  const bytes = bytesOf(1500000, 11);
  const edit = bytesOf(70000, 12);
  const entries = [
    recording('rec-1', {}, bytes),
    recording('rec-2', { state: 'recording' }, bytes),
    recording('rec-3', { segments: [{ name: 'a.webm' }] }, bytes),
    recording('rec-4', { external: true }, bytes),
    recording('edited-1', { state: 'done' }, edit),
    recording('edited-2', { state: 'pending' }, edit),
  ];
  const present = new Set(entries.map((entry) => entry.id));
  const source = {
    list: async () => entries,
    has: async (id) => present.has(id),
  };
  const { a } = world;
  const account = () => a.identity.api.identity();
  const own = await account();
  const sync = lib.createRecordingSync({
    service: a.files,
    replica: a.replica,
    source,
    account,
    identity: account,
    report: (error) => a.reports.push(error),
  });
  const publications = async () => {
    const { records } = await a.replica.query({
      entity: 'recording-publication',
      scope: 'local:recording-publication:' + own.userId,
      limit: 10,
    });
    return records.map(({ data }) => data);
  };
  return { world, bytes, edit, sync, present, own, publications };
};

test('nothing is published until the device opts in', async () => {
  const { sync, world, publications } = await setup();
  await world.a.files.configure({ publish: { recordings: true, media: true } });
  const result = await sync.publish();
  assert.equal(result.added, 0);
  assert.equal(world.server.scopes.size, 0);
  assert.deepEqual(await publications(), []);
});

test('completed recordings and edited videos are published once', async () => {
  const { sync, world, bytes, edit, own, publications } = await setup();
  const { a, b } = world;
  await sync.allow(own);
  await a.files.configure({ publish: { recordings: true, media: false } });
  const first = await sync.publish();
  assert.equal(first.added, 1);
  const items = await publications();
  assert.deepEqual(
    items.map((item) => item.recording),
    ['rec-1'],
  );
  await a.files.configure({ publish: { recordings: true, media: true } });
  assert.equal((await sync.publish()).added, 1);
  assert.equal((await sync.publish()).added, 0);
  assert.deepEqual(
    (await publications()).map((item) => item.recording).sort(),
    ['edited-1', 'rec-1'],
  );
  await a.files.reconcile();
  await relay(a, b);
  await b.files.reconcile();
  const listed = (await b.files.list()).items;
  assert.equal(listed.length, 2);
  const video = listed.find((item) => item.kind === 'recording');
  assert.equal(video.name, 'Call rec-1');
  assert.equal(video.mime, 'video/webm');
  assert.equal(video.status, 'remote');
  const read = await collect(b.files.range(video.fileId, 0, bytes.length));
  assert.deepEqual(read, Buffer.from(bytes));
  const media = listed.find((item) => item.kind === 'video');
  const other = await collect(b.files.range(media.fileId, 100, 200));
  assert.deepEqual(other, Buffer.from(edit.subarray(100, 200)));
  const kept = (await publications()).find(
    (item) => item.recording === 'rec-1',
  );
  assert.equal(kept.fileId, video.fileId);
  assert.equal(kept.length, bytes.length);
});

test('an installation shows remote items it does not hold itself', async () => {
  const { sync, world, present, own, publications } = await setup();
  const { a } = world;
  await sync.allow(own);
  await a.files.configure({ publish: { recordings: true, media: true } });
  await sync.publish();
  await a.files.reconcile();
  assert.equal((await sync.remote()).length, 0);
  present.delete('rec-1');
  const remote = await sync.remote();
  assert.equal(remote.length, 1);
  assert.equal(remote[0].kind, 'recording');
  await sync.publish();
  assert.equal((await publications()).length, 2);
  const lib = await import(STATIC + 'file-recordings.js');
  assert.equal(lib.kindOf('edited-x'), 'video');
  assert.equal(lib.kindOf('abc'), 'recording');
});
