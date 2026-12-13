'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { openProductStorage } = require('./fixtures/multi-device/storage.js');

const STATIC = '../application/static/';
const USER = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const SCOPE = `personal:${USER}`;

const setup = async (t) => {
  const { createProtectedFileManifests } = await import(
    `${STATIC}protected-file-manifests.js`
  );
  const { blobIdOf } = await import(`${STATIC}file-manifest.js`);
  const storage = await openProductStorage();
  t.after(() => storage.close());
  const open = async (userId = USER, scope = SCOPE) => {
    const store = createProtectedFileManifests({ storage, userId, scope });
    await store.open();
    return store;
  };
  const blob = async (text) => {
    const bytes = new TextEncoder().encode(text);
    return { bytes, id: await blobIdOf(bytes) };
  };
  return { storage, open, blob };
};

test('manifests are verified within their account scope', async (t) => {
  const { open, blob } = await setup(t);
  const store = await open();
  const one = await blob('sealed manifest');
  const other = await blob('different ciphertext');
  await store.put(one.id, one.bytes);
  assert.equal(store.has(one.id), true);
  assert.deepEqual(await store.read(one.id), one.bytes);
  await assert.rejects(store.put(one.id, other.bytes), {
    code: 'file/blob-id',
  });
  assert.throws(() => store.put('nope', one.bytes), { code: 'file/blob-id' });
  const foreign = await open(OTHER, `personal:${OTHER}`);
  assert.equal(foreign.has(one.id), false);
  assert.equal(await foreign.read(one.id), null);
  assert.equal(store.count(), 1);
});

test('manifest publication retries after quota failure', async (t) => {
  const { storage, open, blob } = await setup(t);
  const store = await open();
  const one = await blob('fits');
  const two = await blob('does not fit yet');
  await store.put(one.id, one.bytes);
  const { insert } = storage;
  storage.insert = async () => {
    throw new DOMException('disk quota', 'QuotaExceededError');
  };
  await assert.rejects(store.put(two.id, two.bytes), {
    name: 'QuotaExceededError',
  });
  assert.equal(store.has(two.id), false);
  assert.equal(await store.read(two.id), null);
  assert.deepEqual(await store.read(one.id), one.bytes);
  storage.insert = insert;
  await store.put(two.id, two.bytes);
  assert.deepEqual(await store.read(two.id), two.bytes);
  assert.equal(store.count(), 2);
});

test('rehydrated manifests retain timestamps and removal', async (t) => {
  const { open, blob } = await setup(t);
  const store = await open();
  const one = await blob('kept ciphertext');
  const two = await blob('released ciphertext');
  await store.put(one.id, one.bytes);
  await store.put(two.id, two.bytes);
  const at = store.stored().get(one.id).at;
  assert.ok(Number.isSafeInteger(at));
  assert.equal(await store.remove(two.id), true);
  assert.equal(await store.remove(two.id), false);
  const again = await open();
  assert.deepEqual(again.ids(), [one.id]);
  assert.equal(again.stored().get(one.id).at, at);
  assert.equal(await again.read(two.id), null);
});

test('stored manifest bytes that miss their id read as absent', async (t) => {
  const { storage, open, blob } = await setup(t);
  const store = await open();
  const one = await blob('first manifest');
  const two = await blob('second manifest');
  await store.put(one.id, one.bytes);
  await store.put(two.id, two.bytes);
  const { findProductRecord } = await import(`${STATIC}storage-schema.js`);
  const bucket = createHash('sha256')
    .update(JSON.stringify([USER, SCOPE]))
    .digest('hex');
  const entity = 'protected-manifest';
  const options = { entity, scope: `local:${entity}:${bucket}` };
  const target = await findProductRecord(storage, one.id, options);
  const other = await findProductRecord(storage, two.id, options);
  const swapped = { binary: other.data.binary };
  const revision = await storage.update(target.recordId, swapped, {
    ...options,
    revision: target.revision,
  });
  assert.notEqual(revision, false);
  assert.equal(await store.read(one.id), null);
  assert.equal(store.has(one.id), false);
  assert.deepEqual(await store.read(two.id), two.bytes);
});
