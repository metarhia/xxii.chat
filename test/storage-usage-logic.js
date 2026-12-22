'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const usage = import('../application/static/storage-usage.js');
const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');
const reset = import('../application/static/settings-reset.js');

const MB = 1024 * 1024;

test('texts show the total and the quota', async () => {
  const { usageText } = await usage;
  assert.equal(
    plain(usageText({ total: 100 * MB, quota: 1024 * MB })),
    'Browser storage · 100.0 MB used · 924.0 MB available of 1.0 GB',
  );
  assert.equal(
    plain(usageText({ total: 2048, quota: 0 })),
    'Browser storage · 2 KB used',
  );
  assert.equal(
    plain(usageText({ total: 11 * 1024 * MB, quota: 64 * 1024 * MB })),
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

const area = (observable, options = {}) => ({
  medium: 'files',
  files: 1,
  logical: observable,
  observable,
  allocated: null,
  estimated: false,
  ...options,
});

const usageOf = (areas) => {
  const empty = Object.fromEntries(
    [
      'records',
      'revisions',
      'binaries',
      'drafts',
      'entries',
      'periods',
      'indexes',
      'keys',
      'journals',
      'metadata',
      'temporary',
    ].map((name) => [name, area(0)]),
  );
  const unrecognized = { ...area(0), paths: [] };
  return { root: 'xxii', areas: { ...empty, unrecognized, ...areas } };
};

test('storage details group the library usage areas', async () => {
  const { storageDetails } = await usage;
  const report = usageOf({
    binaries: area(200),
    drafts: area(98),
    temporary: area(2),
    records: area(20),
    indexes: area(null, { medium: 'indexeddb', logical: 5, estimated: true }),
    keys: area(8),
    unrecognized: { ...area(1), paths: ['stray'] },
  });
  let seen = null;
  const storage = {
    usage: async (options) => {
      seen = options;
      return report;
    },
  };
  const signal = AbortSignal.timeout(1000);
  assert.deepEqual(await storageDetails(storage, signal), [
    {
      key: 'blobs',
      label: 'Saved files and media',
      bytes: 200,
      estimated: false,
    },
    { key: 'pending', label: 'Temporary files', bytes: 100, estimated: false },
    {
      key: 'replica',
      label: 'Local messages and records',
      bytes: 25,
      estimated: true,
    },
    {
      key: 'account',
      label: 'Account and device data',
      bytes: 8,
      estimated: false,
    },
    { key: 'other', label: 'Other local files', bytes: 1, estimated: false },
  ]);
  assert.equal(seen.signal, signal);
});

test('storage details show unavailable and estimated figures', async () => {
  const { storageDetails, usageSize, usageTotal } = await usage;
  const missing = area(null, { logical: null });
  const report = usageOf({
    keys: missing,
    records: area(10),
    indexes: missing,
  });
  const rows = await storageDetails({ usage: async () => report });
  assert.deepEqual(rows, [
    {
      key: 'replica',
      label: 'Local messages and records',
      bytes: 10,
      estimated: true,
    },
    {
      key: 'account',
      label: 'Account and device data',
      bytes: null,
      estimated: false,
    },
  ]);
  assert.deepEqual(
    rows.map((row) => plain(usageSize(row))),
    ['about 10 B', 'Unavailable'],
  );
  assert.deepEqual(usageTotal(rows), { bytes: 10, estimated: true });
  assert.equal(plain(usageSize({ bytes: 2048, estimated: false })), '2 KB');
});

test('storage details require the library usage report', async () => {
  const { storageDetails } = await usage;
  assert.equal(await storageDetails(null), null);
  assert.equal(await storageDetails({}), null);
  const failing = { usage: async () => Promise.reject(new Error('no')) };
  assert.equal(await storageDetails(failing), null);
  assert.deepEqual(
    await storageDetails({ usage: async () => usageOf({}) }),
    [],
  );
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
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => map.delete(key),
  };
  const removed = await resetSettings(storage);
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
