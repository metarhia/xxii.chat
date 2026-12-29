'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: flush } = require('node:timers/promises');

const integrity = `sha256-${'a'.repeat(43)}=`;

const setup = async (t) => {
  const { downloadAssets } =
    await import('../application/static/release-download.js');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = new Map();
  const saved = [];
  const cache = { put: async (url) => saved.push(url) };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.integrity, integrity);
    const { signal } = options;
    const request = Promise.withResolvers();
    requests.set(url, request);
    signal.addEventListener('abort', () => request.reject(signal.reason));
    return request.promise;
  });
  const start = (assets) => downloadAssets(cache, assets);
  const finish = async (url) => {
    requests.get(url).resolve({ ok: true });
    await flush();
  };
  return { start, requests, finish, saved };
};

test('a slow release can keep downloading while files arrive', async (t) => {
  const { start, finish, saved } = await setup(t);
  const assets = {};
  for (let i = 0; i < 12; i++) assets[`/${i}.js`] = integrity;
  const task = start(assets);
  for (const url in assets) {
    t.mock.timers.tick(20000);
    await finish(url);
  }
  await task;
  assert.deepEqual(saved, Object.keys(assets));
});

test('a stalled release cancels its outstanding requests', async (t) => {
  const { start, finish, saved } = await setup(t);
  const task = start({ '/a.js': integrity, '/b.js': integrity });
  await finish('/a.js');
  t.mock.timers.tick(30000);
  await assert.rejects(task, { name: 'TimeoutError' });
  assert.deepEqual(saved, ['/a.js']);
});

test('an asset failure ends the release with its original error', async (t) => {
  const { start, requests, saved } = await setup(t);
  const task = start({ '/a.js': integrity, '/b.js': integrity });
  requests.get('/b.js').resolve({ ok: false, status: 404 });
  await assert.rejects(task, /Asset \/b.js: HTTP 404/);
  assert.deepEqual(saved, []);
});
