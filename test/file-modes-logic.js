'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const kit = require('./fixtures/multi-device/files-kit.js');

const { bytesOf, sourceOf, createWorld, relay } = kit;

const STATIC = '../application/static/';
const CHUNK = 1024 * 1024;

const item = (name, fields) => ({
  fileId: name,
  manifestId: `m-${name}`,
  kind: 'file',
  length: 100,
  at: 1,
  state: 'final',
  complete: false,
  ...fields,
});

test('settings are validated and merged field by field', async () => {
  const { DEFAULTS, normalizeSettings } = await import(
    `${STATIC}file-settings.js`
  );
  assert.equal(DEFAULTS.mode, 'on-demand');
  assert.equal(DEFAULTS.retention.minRetention, 30 * 24 * 3600 * 1000);
  assert.equal(DEFAULTS.retention.maxOffline, 90 * 24 * 3600 * 1000);
  assert.equal(DEFAULTS.retention.grace, 7 * 24 * 3600 * 1000);
  const next = normalizeSettings({
    mode: 'selected',
    selected: { kinds: ['video', 'video'] },
    limits: { kinds: { video: 5000 } },
    transfers: { window: 2 },
  });
  assert.deepEqual(next.selected, { kinds: ['video'], fileIds: [] });
  assert.equal(next.limits.kinds.video, 5000);
  assert.equal(next.limits.kinds.audio, 0);
  assert.equal(next.transfers.window, 2);
  assert.equal(next.transfers.perSource, 2);
  assert.equal(DEFAULTS.mode, 'on-demand');
  const bad = [
    { mode: 'everything' },
    { selected: { kinds: ['movie'] } },
    { limits: { total: -1 } },
    { limits: { kinds: { file: 1.5 } } },
    { transfers: { window: 0 } },
    { transfers: { window: 99 } },
    { publish: { recordings: 'yes' } },
    { retention: { grace: -5 } },
  ];
  for (const patch of bad) {
    assert.throws(() => normalizeSettings(patch), /^Error: files\//, patch);
  }
});

test('the plan follows the mode, the limits and the age', async () => {
  const lib = await import(`${STATIC}file-settings.js`);
  const { planWanted, normalizeSettings } = lib;
  const items = [
    item('a', { at: 5, kind: 'video', length: 600 }),
    item('b', { at: 9, kind: 'video', length: 500 }),
    item('c', { at: 7, kind: 'audio', length: 100 }),
    item('d', { at: 8, kind: 'file', length: 100, complete: true }),
    item('e', { at: 1, kind: 'file', length: 100, state: 'deleted' }),
  ];
  const plan = (patch) => planWanted(items, normalizeSettings(patch));
  assert.deepEqual(plan({}), []);
  assert.deepEqual(plan({ mode: 'full' }), ['m-b', 'm-c', 'm-a']);
  const video = { mode: 'selected', selected: { kinds: ['video'] } };
  assert.deepEqual(plan(video), ['m-b', 'm-a']);
  const capped = { ...video, limits: { kinds: { video: 1000 } } };
  assert.deepEqual(plan(capped), ['m-b']);
  const total = { mode: 'full', limits: { total: 700 } };
  assert.deepEqual(plan(total), ['m-b', 'm-c']);
  const pinned = { mode: 'selected', selected: { fileIds: ['c'] } };
  assert.deepEqual(plan(pinned), ['m-c']);
});

test('a replica device fetches new files unasked', async () => {
  const world = await createWorld();
  const { a, b } = world;
  const bytes = bytesOf(2 * CHUNK + 10, 4);
  const add = (name, kind) =>
    a.files.add({
      source: sourceOf(bytes),
      chunkSize: CHUNK,
      name,
      mime: 'video/mp4',
      kind,
    });
  await add('clip.mp4', 'video');
  await add('talk.m4a', 'audio');
  await a.files.reconcile();
  await relay(a, b);
  await b.files.reconcile();
  const idle = (await b.files.list()).items;
  assert.equal(idle.length, 2);
  assert.ok(idle.every((entry) => entry.present === 0));
  await b.files.configure({
    mode: 'selected',
    selected: { kinds: ['audio'] },
  });
  await b.files.reconcile();
  const some = (await b.files.list()).items;
  const audio = some.find((entry) => entry.kind === 'audio');
  const video = some.find((entry) => entry.kind === 'video');
  assert.equal(audio.status, 'complete');
  assert.equal(video.present, 0);
  await b.files.configure({ mode: 'full' });
  await b.files.reconcile();
  const all = (await b.files.list()).items;
  assert.ok(all.every((entry) => entry.status === 'complete'));
  const state = await b.files.state();
  assert.equal(state.files.complete, 2);
  assert.equal(state.settings.mode, 'full');
});

test('limits keep a replica from filling and settings persist', async () => {
  const world = await createWorld();
  const { a, b } = world;
  const small = bytesOf(CHUNK + 5, 1);
  const large = bytesOf(3 * CHUNK, 2);
  const one = await a.files.add({
    source: sourceOf(small),
    chunkSize: CHUNK,
    name: 'small.bin',
    mime: 'application/octet-stream',
  });
  await a.files.add({
    source: sourceOf(large),
    chunkSize: CHUNK,
    name: 'large.bin',
    mime: 'application/octet-stream',
  });
  await a.files.reconcile();
  await relay(a, b);
  const limits = { total: 2 * CHUNK + 100 };
  await b.files.configure({ mode: 'full', limits });
  await b.files.reconcile();
  const items = (await b.files.list()).items;
  const kept = items.find((entry) => entry.fileId === one.fileId);
  const skipped = items.find((entry) => entry.fileId !== one.fileId);
  assert.equal(kept.status, 'complete');
  assert.equal(skipped.present, 0);
  const again = b.createFiles();
  await again.current();
  assert.equal(again.settings().mode, 'full');
  assert.equal(again.settings().limits.total, limits.total);
  assert.equal(again.blobs.count(), b.files.blobs.count());
});

test('concurrency settings bound the transfer window', async () => {
  const world = await createWorld();
  const { a, b, server } = world;
  const bytes = bytesOf(6 * CHUNK, 3);
  const added = await a.files.add({
    source: sourceOf(bytes),
    chunkSize: CHUNK,
    name: 'six.bin',
    mime: 'application/octet-stream',
  });
  await a.files.reconcile();
  await relay(a, b);
  await b.files.reconcile();
  await b.files.configure({ transfers: { window: 1, perSource: 1 } });
  let flying = 0;
  let peak = 0;
  server.tamper = async (id, data) => {
    flying++;
    peak = Math.max(peak, flying);
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    flying--;
    return data;
  };
  const done = await b.files.fetch({ fileId: added.fileId });
  assert.equal(done.state, 'complete');
  assert.equal(peak, 1);
});
