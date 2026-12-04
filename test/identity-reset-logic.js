'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { createLocks, createOpfsStorage } = require('./fakes.js');

const loadStorage = () => import('../application/static/identity-storage.js');
const loadOpfs = () => import('../application/static/identity-opfs.js');
const loadUsage = () => import('../application/static/storage-usage.js');
const loadReset = () => import('../application/static/settings-reset.js');
const loadRecordingFiles = () =>
  import('../application/static/recording-files.js');
const loadService = () => import('../application/static/identity.js');

const bytes = (text) => new Uint8Array(Buffer.from(text));

const withNavigator = async (storage, run) => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    value: { storage },
    configurable: true,
    writable: true,
  });
  globalThis.FileSystemFileHandle = function FileSystemFileHandle() {};
  globalThis.FileSystemFileHandle.prototype.createWritable = () => null;
  try {
    return await run();
  } finally {
    delete globalThis.FileSystemFileHandle;
    Object.defineProperty(globalThis, 'navigator', saved);
  }
};

const put = async (root, path, text) => {
  const parts = path.split('/');
  const name = parts.pop();
  let directory = root;
  for (const part of parts) {
    directory = await directory.getDirectoryHandle(part, { create: true });
  }
  const handle = await directory.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(bytes(text));
  await writable.close();
};

const dump = (directory, prefix = '') => {
  const lines = [];
  for (const [name, entry] of directory.entries) {
    if (entry instanceof Uint8Array) {
      lines.push(`${prefix}${name}=${Buffer.from(entry).toString('hex')}`);
    } else {
      lines.push(...dump(entry, `${prefix}${name}/`));
    }
  }
  return lines.sort();
};

const treeOf = (root) => dump(root).map((line) => line.split('=')[0]);

const snapshotOf = (root, name) =>
  JSON.stringify(dump(root.entries.get(name), `${name}/`));

const setup = async () => {
  const storage = createOpfsStorage();
  const { root } = storage;
  await put(root, 'files/aa', 'blob');
  await put(root, 'files/bb', 'blob');
  await put(root, 'chat/log', 'log');
  await put(root, 'dm/a_b/log', 'log');
  await put(root, 'recordings/r1/meta.json', '{}');
  return storage;
};

const openIdentity = async (storage) => {
  const { createOpfsStore } = await loadOpfs();
  const { openIdentity: open } = await loadStorage();
  const env = { store: createOpfsStore(storage), locks: createLocks() };
  return { env, opened: await open(env) };
};

test('usage measuring never walks the identity directory', async () => {
  const storage = await setup();
  await withNavigator(storage, async () => {
    await openIdentity(storage);
    const before = snapshotOf(storage.root, 'identity');
    const { estimate } = await loadUsage();
    const sizes = await estimate({
      estimate: async () => ({ usage: 16, quota: 64 }),
      getDirectory: assert.fail,
    });
    assert.deepEqual(sizes, { usage: 16, quota: 64 });
    assert.equal(snapshotOf(storage.root, 'identity'), before);
  });
});

test('recording routes cannot name the identity directory', async () => {
  const { routeOf } = await loadRecordingFiles();
  for (const path of [
    '/recordings/identity/slot-a',
    '/recordings/../identity/slot-a',
    '/recordings/%2e%2e/identity/slot-a',
    '/recordings/r1/../../identity/slot-a',
    '/recordings/r1/slot-a',
  ]) {
    const route = routeOf(path);
    const isScoped = route === null || route.id.length > 0;
    assert.equal(isScoped, true, path);
    if (route) assert.ok(!route.id.includes('.') && !route.id.includes('/'));
  }
  assert.equal(routeOf('/recordings/identity'), null);
});

test('resetting preferences keeps the hint and the legacy peer', async () => {
  const { resetSettings, isResettable } = await loadReset();
  const map = new Map(
    Object.entries({
      'xxii:settings': '{}',
      'xxii:ice': '{}',
      'xxii:device': 'a'.repeat(64),
      'xxii:peer': 'legacy',
      'xxii:nick': 'alex',
    }),
  );
  const storage = {
    get length() {
      return map.size;
    },
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => map.delete(key),
  };
  assert.equal(isResettable('xxii:device'), false);
  assert.equal(isResettable('xxii:peer'), false);
  resetSettings(storage);
  assert.deepEqual(Array.from(map.keys()), [
    'xxii:device',
    'xxii:peer',
    'xxii:nick',
  ]);
});

test('an identity reset leaves replica and files alone', async () => {
  const storage = await setup();
  await withNavigator(storage, async () => {
    const { createIdentityService } = await loadService();
    const { createOpfsStore } = await loadOpfs();
    const locks = createLocks();
    const service = createIdentityService({
      check: async () => ({ supported: true, missing: [] }),
      createEnv: () => ({ store: createOpfsStore(storage), locks }),
    });
    const before = await service.api.identity();
    const files = treeOf(storage.root);
    const others = files.filter((name) => !name.startsWith('identity'));
    const state = await service.api.reset({ confirm: 'reset-identity' });
    assert.equal(state.state, 'ready');
    const after = await service.api.identity();
    assert.notEqual(after.deviceId, before.deviceId);
    const now = treeOf(storage.root);
    assert.deepEqual(
      now.filter((name) => !name.startsWith('identity')),
      others,
    );
    assert.ok(now.some((name) => name.startsWith('identity')));
  });
});
