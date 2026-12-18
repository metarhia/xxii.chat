'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openProductStorage } = require('./fixtures/multi-device/storage.js');

const STATIC = '../application/static/';
const USER = 'a'.repeat(64);
const DEVICE = 'b'.repeat(64);
const OWN = { userId: USER, deviceId: DEVICE };
const SOURCE = `local:recordings:${USER}`;
const NONE = { recordings: false, media: false };
const ALL = { recordings: true, media: true };

const entryOf = (id, fields = {}) => ({
  id,
  meta: {
    title: `Call ${id}`,
    state: 'done',
    mime: 'video/webm;codecs=vp9,opus',
    extension: 'webm',
    duration: 61000,
    started: 1000,
    size: 3,
    ...fields,
  },
  open: async () => ({ size: 3, stream: () => 'bytes' }),
});

const personalOf = () => {
  const values = new Map();
  const writes = [];
  const written = Promise.withResolvers();
  return {
    values,
    writes,
    written: written.promise,
    query: async ({ target }) => {
      const value = values.get(target);
      return { items: value ? [{ id: target, value }] : [] };
    },
    mutate: async (args) => {
      const { target, fields, gone } = args;
      writes.push(args);
      if (gone) values.delete(target);
      else values.set(target, { ...values.get(target), ...fields });
      written.resolve(target);
      return { state: 'committed' };
    },
  };
};

const filesOf = (publish) => {
  const files = { publish, held: [] };
  files.hold = async (meta) => {
    files.held.push(meta);
    return { local: String(files.held.length).padStart(22, 'A') };
  };
  files.settings = async () => ({ publish: files.publish });
  return files;
};

const setup = async (entries, publish = NONE, own = OWN) => {
  const lib = await import(`${STATIC}file-recordings.js`);
  const storage = await openProductStorage();
  const personal = personalOf();
  const files = filesOf(publish);
  const reports = [];
  const pages = [];
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const source = {
    list: async ({ after = 0, limit }) => {
      pages.push({ after, limit });
      const items = entries.slice(after, after + limit);
      const next = after + limit < entries.length ? after + limit : null;
      return { items, next };
    },
    entry: async (id) => byId.get(id) ?? null,
  };
  const sync = lib.createRecordingSync({
    personal,
    files,
    storage,
    source,
    account: async () => OWN,
    identity: async () => own,
    report: (error) => reports.push(error),
  });
  const publications = async () => {
    const scope = `local:recording-publication:${USER}`;
    const query = { entity: 'recording-publication', scope, limit: 64 };
    const { items } = await storage.query(query);
    return items.map(({ data }) => data.recording).sort();
  };
  return { storage, personal, files, sync, reports, pages, publications };
};

const localIdOf = async (recording) => {
  const { sha256Hex } = await import(`${STATIC}hash.js`);
  const { productId } = await import(`${STATIC}storage-schema.js`);
  const key = await sha256Hex(Buffer.from(`${SOURCE}/${recording}`));
  return productId('local-recording', SOURCE, `recording-${key}`);
};

test('nothing is published until the person chooses it', async () => {
  const ctx = await setup([entryOf('rec-1'), entryOf('edited-1')]);
  const result = await ctx.sync.publish();
  assert.deepEqual(result, { added: 0, skipped: 2, failed: 0 });
  assert.equal(ctx.personal.values.size, 0);
  assert.equal(ctx.files.held.length, 0);
  assert.deepEqual(await ctx.publications(), []);
});

test('a shared recording goes to the list whatever the settings', async () => {
  const entries = [entryOf('rec-1'), entryOf('rec-2', { state: 'recording' })];
  const ctx = await setup(entries);
  assert.equal(await ctx.sync.keep('rec-1'), true);
  assert.equal(ctx.files.held.length, 1);
  assert.equal(ctx.personal.values.get('recordings:rec-1').name, 'Call rec-1');
  assert.deepEqual(await ctx.publications(), ['rec-1']);
  assert.equal(await ctx.sync.keep('rec-1'), true);
  assert.equal(ctx.files.held.length, 1);
  assert.equal(await ctx.sync.keep('rec-2'), false);
  assert.equal(await ctx.sync.keep('rec-9'), false);
  assert.equal(ctx.personal.writes.length, 1);
});

test('finished recordings and edited videos are published once', async () => {
  const entries = [
    entryOf('rec-1'),
    entryOf('rec-2', { state: 'recording' }),
    entryOf('rec-3', { segments: [{ name: 'a.webm' }] }),
    entryOf('rec-4', { external: true }),
    entryOf('edited-1'),
    entryOf('edited-2', { state: 'pending' }),
  ];
  const publish = { recordings: true, media: false };
  const ctx = await setup(entries, publish);
  assert.equal((await ctx.sync.publish()).added, 1);
  assert.deepEqual(await ctx.publications(), ['rec-1']);
  const value = ctx.personal.values.get('recordings:rec-1');
  assert.equal(value.name, 'Call rec-1');
  assert.equal(value.kind, 'recording');
  assert.equal(value.duration, 61000);
  assert.equal(value.at, 1000);
  assert.deepEqual(value.file, {
    local: value.file.local,
    name: 'Call rec-1',
    mime: 'video/webm',
    size: 3,
  });
  const expected = { scope: `personal:${USER}`, deviceId: DEVICE };
  assert.deepEqual(ctx.personal.writes[0].expected, expected);
  ctx.files.publish = { recordings: true, media: true };
  assert.equal((await ctx.sync.publish()).added, 1);
  assert.equal(ctx.personal.values.get('recordings:edited-1').kind, 'video');
  assert.equal((await ctx.sync.publish()).added, 0);
  assert.deepEqual(await ctx.publications(), ['edited-1', 'rec-1']);
  assert.equal(ctx.files.held.length, 2);
});

test('a renamed recording changes only its name', async () => {
  const entry = entryOf('rec-1');
  const ctx = await setup([entry], ALL);
  await ctx.sync.publish();
  const before = ctx.personal.values.get('recordings:rec-1');
  entry.meta.title = '  Weekly call ';
  assert.equal((await ctx.sync.publish()).added, 0);
  const after = ctx.personal.values.get('recordings:rec-1');
  assert.equal(after.name, 'Weekly call');
  assert.deepEqual(after.file, before.file);
  assert.equal(ctx.files.held.length, 1);
  assert.deepEqual(ctx.personal.writes.at(-1).fields, { name: 'Weekly call' });
});

test('a deleted recording leaves the personal records', async (t) => {
  const ctx = await setup([entryOf('rec-1')], ALL);
  await ctx.sync.publish();
  const id = await localIdOf('rec-1');
  const event = { id, entity: 'local-recording', scope: SOURCE };
  const removed = Promise.withResolvers();
  ctx.storage.on('change', ({ entity, deleted }) => {
    if (entity === 'recording-publication' && deleted) removed.resolve();
  });
  const read = t.mock.method(ctx.storage, 'readRecord');
  ctx.sync.changed({ ...event, deleted: true, origin: 'evict' });
  const other = { ...event, scope: 'local:recordings:other' };
  ctx.sync.changed({ ...other, deleted: true });
  await Promise.resolve();
  assert.equal(read.mock.callCount(), 0);
  assert.equal(ctx.personal.values.size, 1);
  ctx.sync.changed({ ...event, deleted: true });
  await removed.promise;
  assert.equal(ctx.personal.values.size, 0);
  assert.equal(ctx.personal.writes.at(-1).gone, true);
  assert.deepEqual(await ctx.publications(), []);
  assert.deepEqual(ctx.reports, []);
});

test('a recording that finishes is published at once', async (t) => {
  const ctx = await setup([entryOf('rec-1')], ALL);
  const { productData } = await import(`${STATIC}storage-schema.js`);
  const id = await localIdOf('rec-1');
  const target = JSON.parse(id)[2];
  const data = productData('local-recording', target, { recording: 'rec-1' });
  await ctx.storage.set(id, data, {
    entity: 'local-recording',
    scope: SOURCE,
    sync: 'local',
  });
  const event = { id, entity: 'local-recording', scope: SOURCE };
  const read = t.mock.method(ctx.storage, 'get');
  ctx.sync.changed({ ...event, delta: { meta: { state: 'recording' } } });
  await Promise.resolve();
  assert.equal(read.mock.callCount(), 0);
  assert.equal(ctx.personal.values.size, 0);
  ctx.sync.changed({ ...event, delta: { meta: { state: 'done' } } });
  assert.equal(await ctx.personal.written, 'recordings:rec-1');
  assert.ok(ctx.personal.values.has('recordings:rec-1'));
  assert.equal(read.mock.callCount(), 1);
  assert.deepEqual(await ctx.publications(), ['rec-1']);
});

test('publishing reads the recordings in pages and runs once', async () => {
  const entries = Array.from({ length: 130 }, (_, i) =>
    entryOf(`rec-${i}`, { state: 'recording' }),
  );
  const ctx = await setup(entries, ALL);
  const first = ctx.sync.publish();
  assert.equal(ctx.sync.publish(), first);
  assert.deepEqual(await first, { added: 0, skipped: 130, failed: 0 });
  assert.deepEqual(
    ctx.pages.map(({ after }) => after),
    [0, 64, 128],
  );
  assert.ok(ctx.pages.every(({ limit }) => limit === 64));
});

test('a publisher of another device writes nothing', async () => {
  const other = { userId: USER, deviceId: 'c'.repeat(64) };
  const ctx = await setup([entryOf('rec-1')], ALL, other);
  const result = await ctx.sync.publish();
  assert.deepEqual(result, { added: 0, skipped: 0, failed: 1 });
  assert.equal(ctx.reports.length, 1);
  assert.equal(ctx.personal.writes.length, 0);
  assert.equal(ctx.files.held.length, 0);
});
