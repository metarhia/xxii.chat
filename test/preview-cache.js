'use strict';

const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');

let PreviewCache;

const created = [];
const revoked = [];
let sequence = 0;
const original = {
  create: URL.createObjectURL,
  revoke: URL.revokeObjectURL,
};

before(async () => {
  ({ PreviewCache } = await import('../application/static/preview-cache.js'));
  URL.createObjectURL = () => {
    const url = `blob:preview-${++sequence}`;
    created.push(url);
    return url;
  };
  URL.revokeObjectURL = (url) => {
    revoked.push(url);
  };
});

after(() => {
  URL.createObjectURL = original.create;
  URL.revokeObjectURL = original.revoke;
});

const cacheOf = (options) =>
  new PreviewCache({
    pins: () => new Set(),
    show() {},
    markWaiting() {},
    load: async () => new Blob(['image']),
    ...options,
  });

const file = (checksum) => ({ checksum });

test('a stale load keeps the newer request', async () => {
  const resolvers = [];
  const cache = cacheOf({
    load: () =>
      new Promise((resolve) => {
        resolvers.push(resolve);
      }),
  });
  const image = file('race');
  const first = cache.request(image);
  cache.drop();
  const second = cache.request(image);
  resolvers[0](new Blob(['old']));
  await first;
  const third = cache.request(image);
  assert.equal(third, second);
  assert.equal(resolvers.length, 2);
  resolvers[1](new Blob(['new']));
  const url = await second;
  assert.equal(cache.urls.get('race'), url);
  assert.equal(await third, url);
});

test('reset while loading discards the late blob', async () => {
  let resolve;
  const cache = cacheOf({
    load: () =>
      new Promise((done) => {
        resolve = done;
      }),
  });
  const task = cache.request(file('stale'));
  cache.drop();
  const before = created.length;
  resolve(new Blob(['late']));
  assert.equal(await task, '');
  assert.equal(cache.urls.has('stale'), false);
  assert.equal(created.length, before);
});

test('reuses an in-flight load and the cached url', async () => {
  let calls = 0;
  let resolve;
  const cache = cacheOf({
    load: () => {
      calls++;
      return new Promise((done) => {
        resolve = done;
      });
    },
  });
  const image = file('once');
  const first = cache.request(image);
  const second = cache.request(image);
  assert.equal(first, second);
  resolve(new Blob(['png']));
  const url = await first;
  assert.equal(await cache.request(image), url);
  assert.equal(calls, 1);
  assert.equal(cache.get('once'), url);
});

test('retries a preview only while it is displayed', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] });
  t.after(() => mock.timers.reset());
  const shown = new Set();
  const updates = [];
  let calls = 0;
  const cache = cacheOf({
    initialDelay: 1000,
    maxDelay: 8000,
    pins: () => shown,
    show: (checksum, url) => updates.push([checksum, url]),
    load: async () => {
      calls++;
      return calls < 3 ? null : new Blob(['img']);
    },
  });
  const image = file('light');
  assert.equal(await cache.request(image), '');
  mock.timers.tick(2000);
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  assert.equal(calls, 1);
  shown.add('light');
  assert.equal(await cache.request(image), '');
  assert.equal(calls, 2);
  mock.timers.tick(2000);
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
  const url = cache.urls.get('light');
  assert.equal(calls, 3);
  assert.equal(typeof url, 'string');
  assert.equal(url.length > 0, true);
  assert.deepEqual(updates, [['light', url]]);
});

test('evicts only cached previews and refreshes that set when use ends', () => {
  const shown = new Set(['keep']);
  const cache = cacheOf({ limit: 2, pins: () => shown });
  cache.remember('keep', 'blob:keep');
  cache.remember('a', 'blob:a');
  cache.remember('b', 'blob:b');
  cache.remember('c', 'blob:c');
  assert.equal(cache.urls.size, 3);
  assert.equal(cache.urls.has('keep'), true);
  assert.equal(cache.urls.has('a'), false);
  assert.equal(revoked.includes('blob:a'), true);
  cache.get('b');
  cache.remember('d', 'blob:d');
  assert.equal(cache.urls.has('b'), true);
  assert.equal(cache.urls.has('c'), false);
  shown.delete('keep');
  cache.trim();
  assert.equal(cache.urls.has('keep'), false);
  assert.equal(revoked.includes('blob:keep'), true);
  assert.equal(cache.urls.size, 2);
});

test('drop revokes every object url', () => {
  const cache = cacheOf({ pins: () => new Set(['kept']) });
  cache.remember('kept', 'blob:kept');
  cache.remember('other', 'blob:other');
  cache.drop();
  assert.equal(cache.urls.size, 0);
  assert.equal(revoked.includes('blob:kept'), true);
  assert.equal(revoked.includes('blob:other'), true);
});
