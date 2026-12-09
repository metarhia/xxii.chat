'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const usage = import('../application/static/storage-usage.js');
const reset = import('../application/static/settings-reset.js');

const MB = 1024 * 1024;

test('texts show the total and the quota', async () => {
  const { usageText } = await usage;
  assert.equal(
    usageText({ total: 100 * MB, quota: 1024 * MB }),
    'Browser storage · 100.0 MB used · 924.0 MB available of 1.0 GB',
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
  const working = {
    estimate: async () => ({ usage: 5, quota: 10 }),
    getDirectory: assert.fail,
  };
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
  const { STORAGE_ROOT } = await usage;
  const root = dir('', [
    dir(STORAGE_ROOT, [
      dir('binaries', [
        dir('scope', [
          dir('bodies', [
            dir('done', [file('part', 200), moved]),
            dir('draft', [file('part', 98)]),
          ]),
          dir('pending', [file('draft.json', 2)]),
        ]),
      ]),
      dir('keys', [file('device.json', 8)]),
      dir('records', [file('message', 20)]),
    ]),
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
    { key: 'pending', label: 'Temporary files', bytes: 100 },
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
    'xxii:device': 'a'.repeat(64),
    'xxii:sidebar-pins': '{}',
    'xxii:hidden': '{}',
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
    'xxii:device',
    'xxii:sidebar-pins',
    'xxii:hidden',
    'xxii:drafts',
    'xxii:read',
    'xxii:destinations',
    'xxii:storage-persist',
    'other',
  ]);
  assert.equal(isResettable('xxii:call-volume:'), true);
  assert.equal(isResettable('xxii:call-volumes'), false);
});
