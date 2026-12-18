'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { productStorage } = require('./fixtures/storage.js');

const load = () => import('../application/static/storage-retention.js');
const loadSchema = () => import('../application/static/storage-schema.js');

const DAY = 24 * 60 * 60 * 1000;
const settle = () => new Promise((resolve) => void setImmediate(resolve));

const scripted = (pages) => {
  const calls = [];
  const storage = {
    async retain(options) {
      calls.push({ ...options });
      const page = pages.shift();
      if (page instanceof Error) throw page;
      return { cursor: page ?? null };
    },
  };
  return { storage, calls };
};

test('the schema keeps retention and conflicts at defaults', async () => {
  const { productSchema } = await loadSchema();
  const named = Object.entries(productSchema.entities);
  assert.ok(named.length > 0);
  for (const [name, entity] of named) {
    assert.equal('retention' in entity, false, name);
    assert.equal('bounds' in entity, false, name);
    assert.equal('conflicts' in entity, false, name);
  }
  const entities = Object.values(productSchema.entities);
  const versioned = entities.filter(({ strategy }) => strategy === 'versioned');
  assert.equal(versioned.length, 1);
  assert.equal(versioned[0].sync, 'local');
});

test('a sweep runs after start and pages to the end', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const { storage, calls } = scripted(['a', 'b', null]);
  const reported = [];
  const retention = createRetention({
    storage,
    report: (error) => reported.push(error),
    limit: 32,
  });
  retention.start();
  assert.equal(calls.length, 0);
  t.mock.timers.tick(0);
  await settle();
  assert.deepEqual(
    calls.map(({ cursor }) => cursor),
    [null, 'a', 'b'],
  );
  for (const call of calls) {
    assert.equal(call.limit, 32);
    assert.ok(call.signal instanceof AbortSignal);
  }
  assert.deepEqual(reported, []);
  await retention.stop();
});

test('the sweep repeats about every 24 hours', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const { storage, calls } = scripted([null, null, null]);
  const retention = createRetention({ storage, report: assert.ifError });
  retention.start();
  t.mock.timers.tick(0);
  await settle();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(DAY - 1);
  await settle();
  assert.equal(calls.length, 1);
  t.mock.timers.tick(1);
  await settle();
  assert.equal(calls.length, 2);
  await retention.stop();
  t.mock.timers.tick(DAY);
  await settle();
  assert.equal(calls.length, 2);
});

test('a failed sweep is reported and the next one still runs', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const failure = new Error('retain failed');
  const { storage, calls } = scripted([failure, null]);
  const reported = [];
  const retention = createRetention({
    storage,
    report: (error) => reported.push(error),
  });
  retention.start();
  t.mock.timers.tick(0);
  await settle();
  assert.deepEqual(reported, [failure]);
  t.mock.timers.tick(DAY);
  await settle();
  assert.equal(calls.length, 2);
  assert.deepEqual(reported, [failure]);
  await retention.stop();
});

test('stopping aborts the sweep in flight without a report', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const seen = [];
  const storage = {
    retain: ({ signal }) =>
      new Promise((resolve, reject) => {
        seen.push(signal);
        signal.addEventListener('abort', () => reject(signal.reason));
      }),
  };
  const reported = [];
  const retention = createRetention({
    storage,
    report: (error) => reported.push(error),
  });
  retention.start();
  t.mock.timers.tick(0);
  await settle();
  assert.equal(seen.length, 1);
  assert.equal(seen[0].aborted, false);
  await retention.stop();
  assert.equal(seen[0].aborted, true);
  assert.deepEqual(reported, []);
  retention.start();
  t.mock.timers.tick(DAY);
  await settle();
  assert.equal(seen.length, 1);
});

test('a real storage sweeps through its default policies', async (t) => {
  const { createRetention } = await load();
  const storage = await productStorage();
  t.after(() => storage.close());
  const reported = [];
  const retention = createRetention({
    storage,
    report: (error) => reported.push(error),
  });
  retention.start();
  await new Promise((resolve) => void setTimeout(resolve, 50));
  await retention.stop();
  assert.deepEqual(reported, []);
  const page = await storage.retain({ limit: 8 });
  assert.equal(page.cursor, null);
});

const remembered = (last, extra = {}) => {
  const writes = [];
  const marker = {
    read: async () => last,
    write: async (time) => writes.push(time),
    ...extra,
  };
  return { marker, writes };
};

test('a worker started soon after a sweep waits out the day', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const { storage, calls } = scripted([null, null]);
  const clock = { now: 10 * DAY };
  const { marker, writes } = remembered(clock.now - 3 * 60 * 60 * 1000);
  const retention = createRetention({
    storage,
    marker,
    now: () => clock.now,
    report: assert.ifError,
  });
  retention.start();
  t.mock.timers.tick(0);
  await settle();
  assert.equal(calls.length, 0);
  const rest = DAY - 3 * 60 * 60 * 1000;
  t.mock.timers.tick(rest - 1);
  await settle();
  assert.equal(calls.length, 0);
  clock.now += rest;
  t.mock.timers.tick(1);
  await settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(writes, [clock.now]);
  await retention.stop();
});

test('a worker that missed the day sweeps and records it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const { storage, calls } = scripted([null]);
  const now = 10 * DAY;
  const { marker, writes } = remembered(now - DAY - 1);
  const retention = createRetention({
    storage,
    marker,
    now: () => now,
    report: assert.ifError,
  });
  retention.start();
  t.mock.timers.tick(0);
  await settle();
  assert.equal(calls.length, 1);
  assert.deepEqual(writes, [now]);
  await retention.stop();
});

test('a sweep that fails is not recorded', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  const { storage } = scripted([new Error('broken')]);
  const reported = [];
  const { marker, writes } = remembered(null);
  const retention = createRetention({
    storage,
    marker,
    now: () => 5,
    report: (error) => reported.push(error.message),
  });
  retention.start();
  t.mock.timers.tick(0);
  await settle();
  assert.deepEqual(reported, ['broken']);
  assert.deepEqual(writes, []);
  await retention.stop();
});

test('an unreadable or future marker does not stop the sweep', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { createRetention } = await load();
  for (const marker of [
    remembered(null, {
      read: async () => {
        throw new Error('unreadable');
      },
    }).marker,
    remembered(10 * DAY + 2 * DAY).marker,
  ]) {
    const { storage, calls } = scripted([null]);
    const reported = [];
    const retention = createRetention({
      storage,
      marker,
      now: () => 10 * DAY,
      report: (error) => reported.push(error.message),
    });
    retention.start();
    t.mock.timers.tick(0);
    await settle();
    assert.equal(calls.length, 1);
    await retention.stop();
    assert.ok(reported.every((text) => text === 'unreadable'));
  }
});

test('the marker keeps the last sweep in local metadata', async (t) => {
  const { createRetentionMarker } = await load();
  const { productSchema } = await loadSchema();
  const storage = await productStorage();
  t.after(() => storage.close());
  const marker = createRetentionMarker(storage);
  assert.equal(await marker.read(), null);
  await marker.write(1234);
  assert.equal(await marker.read(), 1234);
  await marker.write(5678);
  assert.equal(await marker.read(), 5678);
  const entity = productSchema.entities['storage-maintenance'];
  assert.equal(entity.sync, 'local');
  assert.equal(entity.strategy, 'mutable');
});
