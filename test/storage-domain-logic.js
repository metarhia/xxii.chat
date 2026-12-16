'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { open, createMemoryFiles } = require('globalstorage');
const { recordSlot } = require('globalstorage/lib/records.js');

const STATIC = '../application/static/';
const userId = 'a'.repeat(64);
const deviceId = 'b'.repeat(64);

const setup = async (t, options = {}) => {
  const schema = await import(`${STATIC}storage-schema.js`);
  const storage = await open({
    memory: true,
    schema: schema.productSchema,
    ...options,
  });
  t.after(() => storage.close());
  return { storage, ...schema };
};

const hostedMessages = async (t, scopes, messages) => {
  const { storage, productId, productData, findProductRecord } = await setup(t);
  const { createHostedRecords } = await import(`${STATIC}hosted-records.js`);
  for (const [target, room] of messages) {
    const id = productId('message', room, target);
    const data = productData('message', target, {
      chat: room.split(':')[2],
      author: userId,
      content: 'Hi',
    });
    await storage.insert(data, { id, entity: 'message', scope: room });
  }
  const policy = new AbortController();
  const account = async () => ({ userId, deviceId });
  account.signal = () => policy.signal;
  const hosted = createHostedRecords({
    storage,
    account,
    client: { active: true },
    lease: () => ({ scopes, writable: scopes, signal: policy.signal }),
  });
  return { hosted, storage, findProductRecord };
};

test('hosted projections keep external IDs and honor scopes', async (t) => {
  const scope = 'hosted:chat:general';
  const hidden = 'hosted:chat:hidden';
  const { hosted, storage, findProductRecord } = await hostedMessages(
    t,
    new Set([scope]),
    [
      ['event', scope],
      ['event', hidden],
    ],
  );
  const page = await hosted.query({ entity: 'message' });
  assert.deepEqual(
    page.items.map(({ id, scope }) => ({ id, scope })),
    [{ id: 'event', scope }],
  );
  assert.equal(page.items[0].value.externalId, undefined);
  const read = await hosted.read({ targets: ['event'] });
  assert.deepEqual(read.items, page.items);
  const scoped = await hosted.read({
    targets: [scope, hidden].map((scope) => ({
      id: 'event',
      entity: 'message',
      scope,
    })),
  });
  assert.deepEqual(scoped.items, page.items);
  await assert.rejects(
    findProductRecord(storage, 'event', { entity: 'message' }),
  );
});

test('hosted pages follow visible IDs across chats', async (t) => {
  const a = 'hosted:chat:a';
  const b = 'hosted:chat:b';
  const hidden = 'hosted:chat:hidden';
  const scopes = new Set([a, b]);
  const { hosted, storage } = await hostedMessages(t, scopes, [
    ['m5', a],
    ['m1', a],
    ['m2', hidden],
    ['m3', hidden],
    ['m4', b],
    ['m6', hidden],
  ]);
  const page = (limit, after) =>
    hosted.query({ entity: 'message', limit, after });
  const all = await page(8);
  assert.deepEqual(
    all.items.map(({ id }) => id),
    ['m1', 'm4', 'm5'],
  );
  assert.equal(all.next, null);
  for (const limit of [1, 2]) {
    let after;
    for (let i = 0; i < all.items.length; i += limit) {
      const { items, next } = await page(limit, after);
      assert.deepEqual(items, all.items.slice(i, i + limit));
      assert.equal(next, i + limit < all.items.length ? items.at(-1).id : null);
      after = next;
    }
  }
  const first = await page(1);
  scopes.delete(b);
  assert.deepEqual(await page(1, first.next), {
    items: all.items.slice(-1),
    next: null,
  });
  storage.query = async () => ({ items: [], truncated: true });
  await assert.rejects(page(1), { code: 'hosting/query-incomplete' });
});

test('private preferences are encrypted per account', async (t) => {
  const files = createMemoryFiles();
  const { storage, productId } = await setup(t, { files });
  const { createLocalPreferences } = await import(
    `${STATIC}local-preferences.js`
  );
  let current = { userId, deviceId };
  let api;
  const proxy = {
    register: (_, value) => {
      api = value;
    },
    broadcast: () => {},
  };
  const report = (error) => {
    throw error;
  };
  const prefs = createLocalPreferences({
    storage,
    proxy,
    account: () => current,
    report,
  });
  const { binding } = await api.state();
  const key = 'xxii:ice';
  await api.writePrivate({ binding, key, value: 'private TURN credential' });
  const page = await api.privatePage({ binding });
  assert.deepEqual(page.items, [[key, 'private TURN credential']]);
  const scope = `local:preferences:${userId}`;
  const id = productId('local-private-preference', scope, key);
  const slot = recordSlot(id);
  const physical = await files.read(
    `records/${slot.slice(0, 2)}`,
    `${slot}.json`,
  );
  assert.doesNotMatch(physical, /private TURN credential/);
  current = { userId: 'c'.repeat(64), deviceId };
  prefs.invalidate();
  await assert.rejects(api.privatePage({ binding }));
  const next = await api.state();
  assert.deepEqual(await api.privatePage({ binding: next.binding }), {
    items: [],
    next: null,
  });
});

test('protected manifests use sealed bytes and local metadata', async (t) => {
  const { storage } = await setup(t);
  const { createProtectedFileManifests } = await import(
    `${STATIC}protected-file-manifests.js`
  );
  const { blobIdOf } = await import(`${STATIC}file-manifest.js`);
  const { personalScope } = await import(`${STATIC}scopes.js`);
  const scope = personalScope(userId);
  const input = new TextEncoder().encode('opaque product manifest');
  const id = await blobIdOf(input);
  const manifests = createProtectedFileManifests({ storage, scope, userId });
  assert.equal(await manifests.put(id, input), id);
  assert.deepEqual(await manifests.read(id), input);
  const reopened = createProtectedFileManifests({ storage, scope, userId });
  await reopened.open();
  assert.equal(reopened.has(id), true);
  assert.equal(await reopened.remove(id), true);
  assert.equal(await reopened.read(id), null);
});
