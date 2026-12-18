'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const loadPages = () => import('../application/static/query-pages.js');
const library = () => import('../application/static/globalstorage.js');

const coded = (code) =>
  Object.assign(new Error('Storage changed during the query'), { code });

test('pages follow the query cursor to the end', async (t) => {
  const { forEachPage } = await loadPages();
  const { open } = await library();
  const storage = await open({ memory: true });
  t.after(() => storage.close());
  for (let n = 0; n < 70; n++) {
    await storage.insert({ n }, { entity: 'record' });
  }
  const permit = (meta, data) => data.n % 2 === 0;
  const seen = [];
  const sizes = [];
  const query = { entity: 'record', limit: 16 };
  await forEachPage(storage, query, { permit }, async (items) => {
    sizes.push(items.length);
    for (const item of items) seen.push(item.data.n);
  });
  const even = Array.from({ length: 35 }, (_, i) => i * 2);
  assert.deepEqual(
    seen.sort((a, b) => a - b),
    even,
  );
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual(sizes, [16, 16, 3]);
  assert.deepEqual(query, { entity: 'record', limit: 16 });
});

const fakeStorage = (script) => {
  const calls = [];
  return {
    calls,
    query: async (query, options) => {
      calls.push({ query, options });
      return script(calls.length, query);
    },
  };
};

test('a busy query is retried with a bounded backoff', async () => {
  const { forEachPage } = await loadPages();
  const storage = fakeStorage((count, { cursor }) => {
    if (count <= 2) throw coded('EBUSY');
    if (cursor === undefined) return { items: [1, 2], cursor: 'c'.repeat(64) };
    return { items: [3], cursor: null };
  });
  const permit = () => true;
  const visited = [];
  const started = Date.now();
  await forEachPage(storage, { entity: 'x', limit: 2 }, { permit }, (items) => {
    visited.push(...items);
  });
  assert.ok(Date.now() - started >= 140);
  assert.deepEqual(visited, [1, 2, 3]);
  assert.equal(storage.calls.length, 4);
  assert.deepEqual(
    storage.calls.map(({ query }) => query.cursor),
    [undefined, undefined, undefined, 'c'.repeat(64)],
  );
  assert.ok(storage.calls.every(({ options }) => options.permit === permit));
  assert.ok(storage.calls.every(({ query }) => !('after' in query)));
});

test('a query that stays busy fails after the last retry', async () => {
  const { forEachPage, BUSY_RETRIES } = await loadPages();
  const storage = fakeStorage(() => {
    throw coded('EBUSY');
  });
  const visit = () => assert.fail('no page');
  await assert.rejects(forEachPage(storage, { entity: 'x' }, {}, visit), {
    code: 'EBUSY',
  });
  assert.equal(storage.calls.length, BUSY_RETRIES + 1);
});

test('an abort or a closed storage stops the retries', async (t) => {
  const { forEachPage } = await loadPages();
  const controller = new AbortController();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waiting = Promise.withResolvers();
  const { signal } = controller;
  const listen = signal.addEventListener.bind(signal);
  t.mock.method(signal, 'addEventListener', (...args) => {
    listen(...args);
    if (args[0] === 'abort') waiting.resolve();
  });
  const busy = fakeStorage(() => {
    throw coded('EBUSY');
  });
  const visit = () => assert.fail('no page');
  const pending = forEachPage(busy, { entity: 'x' }, { signal }, visit);
  await waiting.promise;
  controller.abort(new Error('stopped'));
  await assert.rejects(pending, /stopped/);
  assert.equal(busy.calls.length, 1);
  const closed = fakeStorage(() => {
    throw coded('ECLOSED');
  });
  await assert.rejects(forEachPage(closed, { entity: 'x' }, {}, visit), {
    code: 'ECLOSED',
  });
  assert.equal(closed.calls.length, 1);
  const aborted = AbortSignal.abort(new Error('gone'));
  const idle = fakeStorage(() => assert.fail('no query'));
  await assert.rejects(
    forEachPage(idle, { entity: 'x' }, { signal: aborted }, visit),
    /gone/,
  );
});
