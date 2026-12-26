'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const siteData = import('../application/static/site-data.js');

const request = (outcome) => {
  const pending = {};
  queueMicrotask(() => {
    if (outcome) {
      pending.error = outcome;
      pending.onerror();
    } else {
      pending.onsuccess();
    }
  });
  return pending;
};

const fakeSite = ({ locked = new Map(), databaseError = null } = {}) => {
  const state = {
    registrations: ['/'],
    buckets: ['drafts'],
    caches: ['xxii.release.v7-a', 'other'],
    databases: ['globalstorage-xxii-storage-v2', 'unknown'],
    files: ['globalstorage-xxii-storage-v2', 'stray.bin'],
    local: { 'xxii:legacy': '1' },
    session: { 'xxii:starting': '/' },
    cookies: ['token=abc', 'theme=dark'],
    cookieWrites: [],
  };
  const storageOf = (items) => ({
    clear: () => {
      for (const key of Object.keys(items)) delete items[key];
    },
  });
  const scope = {
    navigator: {
      serviceWorker: {
        getRegistrations: async () =>
          state.registrations.map((scopeUrl) => ({
            unregister: async () => {
              state.registrations = state.registrations.filter(
                (item) => item !== scopeUrl,
              );
              return true;
            },
          })),
      },
      storageBuckets: {
        keys: async () => [...state.buckets],
        delete: async (name) => {
          state.buckets = state.buckets.filter((item) => item !== name);
        },
      },
      storage: {
        getDirectory: async () => ({
          async *keys() {
            yield* state.files;
          },
          removeEntry: async (name, options) => {
            assert.deepEqual(options, { recursive: true });
            const left = locked.get(name) ?? 0;
            if (left > 0) {
              locked.set(name, left - 1);
              throw new DOMException('Locked', 'NoModificationAllowedError');
            }
            state.files = state.files.filter((item) => item !== name);
          },
        }),
      },
    },
    caches: {
      keys: async () => [...state.caches],
      delete: async (name) => {
        state.caches = state.caches.filter((item) => item !== name);
        return true;
      },
    },
    indexedDB: {
      databases: async () => state.databases.map((name) => ({ name })),
      deleteDatabase: (name) => {
        if (!databaseError) {
          state.databases = state.databases.filter((item) => item !== name);
        }
        return request(databaseError);
      },
    },
    localStorage: storageOf(state.local),
    sessionStorage: storageOf(state.session),
    document: {
      get cookie() {
        return state.cookies.join('; ');
      },
      set cookie(text) {
        state.cookieWrites.push(text);
      },
    },
    location: { protocol: 'https:', hostname: 'chat.example.com' },
  };
  return { scope, state };
};

test('clear all removes every kind of site data', async () => {
  const { clearSiteData } = await siteData;
  const { scope, state } = fakeSite();
  assert.deepEqual(await clearSiteData(scope), []);
  assert.deepEqual(state.registrations, []);
  assert.deepEqual(state.buckets, []);
  assert.deepEqual(state.caches, []);
  assert.deepEqual(state.databases, []);
  assert.deepEqual(state.files, []);
  assert.deepEqual(state.local, {});
  assert.deepEqual(state.session, {});
  assert.deepEqual(state.cookieWrites, [
    'token=; Max-Age=0; Path=/; Secure',
    'token=; Max-Age=0; Path=/; Domain=chat.example.com; Secure',
    'theme=; Max-Age=0; Path=/; Secure',
    'theme=; Max-Age=0; Path=/; Domain=chat.example.com; Secure',
  ]);
});

test('a file in use is retried, a file still locked is reported', async () => {
  const { clearSiteData } = await siteData;
  const locked = new Map([
    ['globalstorage-xxii-storage-v2', 1],
    ['stray.bin', Infinity],
  ]);
  const { scope, state } = fakeSite({ locked });
  delete scope.navigator.storageBuckets;
  const failed = await clearSiteData(scope);
  assert.deepEqual(
    failed.map(({ part, error }) => [part, error.name]),
    [['files', 'NoModificationAllowedError']],
  );
  assert.deepEqual(state.files, ['stray.bin']);
  assert.deepEqual(state.local, {});
  assert.equal(state.cookieWrites.length, 4);
});

test('a database that fails to delete is reported', async () => {
  const { clearSiteData } = await siteData;
  const databaseError = new DOMException('Busy', 'UnknownError');
  const { scope, state } = fakeSite({ databaseError });
  const failed = await clearSiteData(scope);
  assert.deepEqual(
    failed.map(({ part, error }) => [part, error]),
    [['databases', databaseError]],
  );
  assert.deepEqual(state.files, []);
});

test('every part of the site data has a name', async () => {
  const { clearSiteData, partText, partsText } = await siteData;
  const broken = new Proxy({}, { get: () => assert.fail('No access') });
  const failed = await clearSiteData(broken);
  assert.equal(failed.length, 7);
  assert.deepEqual(
    failed.map(({ part }) => partText(part)),
    failed.map(({ part }) => part),
  );
  assert.equal(
    partsText(failed.slice(0, 2)),
    'service workers, storage buckets',
  );
});

test('a browser that cannot list databases is reported', async () => {
  const { clearSiteData } = await siteData;
  const { scope } = fakeSite();
  delete scope.indexedDB.databases;
  const failed = await clearSiteData(scope);
  assert.deepEqual(
    failed.map(({ part }) => part),
    ['databases'],
  );
});
