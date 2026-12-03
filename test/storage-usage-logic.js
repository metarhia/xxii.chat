'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const usage = import('../application/static/storage-usage.js');
const reset = import('../application/static/settings-reset.js');

const MB = 1024 * 1024;

test('breakdown separates recordings from other browser storage', async () => {
  const { breakdownOf } = await usage;
  const sizes = { chat: 3 * MB, dm: MB, files: 80 * MB, recordings: 200 * MB };
  const parts = breakdownOf({ usage: 300 * MB, quota: 6000 * MB, sizes });
  assert.deepEqual(parts, {
    recordings: 200 * MB,
    app: 100 * MB,
    total: 300 * MB,
    quota: 6000 * MB,
  });
});

test('the app part never goes below zero', async () => {
  const { breakdownOf } = await usage;
  const sizes = { chat: 5, dm: 5, files: 50, recordings: 100 };
  const parts = breakdownOf({ usage: 100, quota: 1000, sizes });
  assert.equal(parts.app, 0);
  assert.equal(parts.total, 100);
});

test('missing, zero, and bad numbers count as zero', async () => {
  const { breakdownOf } = await usage;
  const empty = {
    recordings: 0,
    app: 0,
    total: 0,
    quota: 0,
  };
  assert.deepEqual(breakdownOf(), empty);
  assert.deepEqual(breakdownOf({}), empty);
  assert.deepEqual(breakdownOf({ usage: 0, quota: 0, sizes: {} }), empty);
  const bad = { usage: NaN, quota: -1, sizes: { chat: 'x', files: null } };
  assert.deepEqual(breakdownOf(bad), empty);
  const only = breakdownOf({ usage: 2048 });
  assert.equal(only.app, 2048);
  assert.equal(only.total, 2048);
});

test('shares scale to the quota and keep small parts visible', async () => {
  const { breakdownOf, sharesOf } = await usage;
  const sizes = { chat: 0, dm: 0, files: 500, recordings: 1, extra: 9 };
  const parts = breakdownOf({ usage: 600, quota: 1000, sizes });
  const shares = sharesOf(parts);
  assert.equal(shares.app, 59.9);
  assert.equal(shares.recordings, 0.5);
  const none = sharesOf(breakdownOf({}));
  assert.deepEqual(Object.values(none), [0, 0]);
  const total = sharesOf(breakdownOf({ usage: 400, quota: 0 }));
  assert.equal(total.app, 100);
});

test('texts show the total, the quota, and each part', async () => {
  const { breakdownOf, usageText, partsText } = await usage;
  const sizes = { chat: 2 * MB, dm: 0, files: 81 * MB, recordings: 0 };
  const parts = breakdownOf({ usage: 100 * MB, quota: 1024 * MB, sizes });
  assert.equal(
    usageText(parts),
    'Browser storage · 100.0 MB used · 924.0 MB available of 1.0 GB',
  );
  assert.equal(
    partsText(parts),
    'Recordings 0 B · Other browser storage 100.0 MB',
  );
  assert.equal(
    usageText({ total: 2048, quota: 0 }),
    'Browser storage · 2 KB used',
  );
  assert.equal(
    usageText({ total: 11 * 1024 * MB, quota: 64 * 1024 * MB }),
    'Browser storage · 11.0 GB used · 53.0 GB available of 64.0 GB',
  );
});

test('estimate is feature detected and survives failures', async () => {
  const { estimate } = await usage;
  assert.equal(await estimate(null), null);
  assert.equal(await estimate({}), null);
  const failing = { estimate: async () => Promise.reject(new Error('no')) };
  assert.equal(await estimate(failing), null);
  const working = { estimate: async () => ({ usage: 5, quota: 10 }) };
  assert.deepEqual(await estimate(working), { usage: 5, quota: 10 });
  const odd = { estimate: async () => ({ usage: undefined, quota: 7 }) };
  assert.deepEqual(await estimate(odd), { usage: 0, quota: 7 });
});

const file = (name, size) => ({
  name,
  kind: 'file',
  getFile: async () => ({ size }),
});

const dir = (name, entries) => ({
  name,
  kind: 'directory',
  async *values() {
    yield* entries;
  },
});

test('storage details use file sizes instead of the estimate', async () => {
  const { storageDetails } = await usage;
  const moved = {
    kind: 'file',
    getFile: async () => {
      throw new DOMException('File was moved', 'NotFoundError');
    },
  };
  const root = dir('', [
    dir('xxii-storage', [
      dir('blobs', [dir('scope', [file('media', 200), moved])]),
      dir('pending', [file('transfer', 100)]),
      dir('recovery', [file('patch', 2)]),
      dir('records', [file('message', 20)]),
    ]),
    dir('identity', [file('state', 8)]),
    file('unknown', 1),
  ]);
  const storage = {
    getDirectory: async () => root,
    estimate: async () => ({
      usage: 3.8 * 1024 ** 3,
      usageDetails: { fileSystem: 331, caches: 160, indexedDB: 7 },
    }),
  };
  assert.deepEqual(await storageDetails(storage), [
    { key: 'blobs', label: 'Saved files and media', bytes: 200 },
    { key: 'pending', label: 'Temporary files', bytes: 102 },
    { key: 'replica', label: 'Local messages and records', bytes: 20 },
    { key: 'account', label: 'Account and device data', bytes: 8 },
    { key: 'other', label: 'Other local files', bytes: 1 },
  ]);
});

test('storage details require access to the local file system', async () => {
  const { storageDetails } = await usage;
  assert.equal(await storageDetails({}), null);
  const storage = { estimate: async () => ({ usage: 300 }) };
  assert.equal(await storageDetails(storage), null);
  storage.getDirectory = async () => dir('', []);
  assert.deepEqual(await storageDetails(storage), []);
});

test('reset removes only settings keys', async () => {
  const { resetSettings, isResettable } = await reset;
  const entries = {
    'xxii:settings': '{}',
    'xxii:call-settings': '{}',
    'xxii:speech-language:en': 'en',
    'xxii:devices': '{}',
    'xxii:ice': '{}',
    'xxii:call-volume:p-a': '150',
    'xxii:call-volume:p-b': '50',
    'xxii:nick': 'alex',
    'xxii:peer': 'p-me',
    'xxii:drafts': '[]',
    'xxii:read': '[]',
    'xxii:destinations': '[]',
    'xxii:storage-persist': '1',
    other: 'x',
  };
  const map = new Map(Object.entries(entries));
  const storage = {
    get length() {
      return map.size;
    },
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => map.delete(key),
  };
  const removed = resetSettings(storage);
  assert.equal(removed.length, 7);
  assert.deepEqual(Array.from(map.keys()), [
    'xxii:nick',
    'xxii:peer',
    'xxii:drafts',
    'xxii:read',
    'xxii:destinations',
    'xxii:storage-persist',
    'other',
  ]);
  assert.equal(isResettable('xxii:call-volume:'), true);
  assert.equal(isResettable('xxii:call-volumes'), false);
});
