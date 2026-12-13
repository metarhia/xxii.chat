'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { productStorage } = require('./fixtures/storage.js');

const loadSchema = () => import('../application/static/storage-schema.js');

const scopeOf = (n) => `hosted:chat:room-${n}`;

const seedMessages = async (storage, count) => {
  const { productData, productId } = await loadSchema();
  for (let n = 0; n < count; n++) {
    const scope = scopeOf(n);
    const id = productId('message', scope, 'm1');
    const data = productData('message', 'm1', { chat: `room-${n}` });
    await storage.set(id, data, { entity: 'message', scope });
  }
};

test('a lookup over a full page finds the only permitted record', async (t) => {
  const { findProductRecord } = await loadSchema();
  const storage = await productStorage();
  t.after(() => storage.close());
  await seedMessages(storage, 64);
  const wanted = scopeOf(17);
  const record = await findProductRecord(storage, 'm1', {
    entity: 'message',
    permit: ({ scope }) => scope === wanted,
  });
  assert.equal(record?.scope, wanted);
  assert.equal(record.id, 'm1');
});

test('a lookup with more matches than its window is ambiguous', async (t) => {
  const { findProductRecord } = await loadSchema();
  const storage = await productStorage();
  t.after(() => storage.close());
  await seedMessages(storage, 65);
  await assert.rejects(
    findProductRecord(storage, 'm1', {
      entity: 'message',
      permit: ({ scope }) => scope === scopeOf(3),
    }),
    /Ambiguous or incomplete/,
  );
  await assert.rejects(
    findProductRecord(storage, 'm1', { entity: 'message' }),
    /Ambiguous or incomplete/,
  );
});

test('a product record is bound to its own entity and scope', async () => {
  const { productId, productRecord } = await loadSchema();
  const scope = 'local:preferences:u';
  const entity = 'local-preference';
  const id = productId(entity, scope, 'xxii:ice');
  const data = { externalId: 'xxii:ice', key: 'xxii:ice', value: 'v' };
  const item = { id, entity, scope, revision: 'r', data };
  assert.deepEqual(productRecord(item), {
    id: 'xxii:ice',
    recordId: id,
    entity,
    scope,
    revision: 'r',
    data: { key: 'xxii:ice', value: 'v' },
  });
  const removed = productId('drafts', scope, 'd1');
  const draft = { id: removed, entity: 'drafts', scope, data: { text: 't' } };
  assert.equal(productRecord(draft).id, 'd1');
  assert.deepEqual(productRecord(draft).data, { text: 't' });
  const forged = [
    { ...item, scope: 'local:preferences:v' },
    { ...item, entity: 'local-private-preference' },
    { ...item, data: { ...data, externalId: 'other' } },
    { ...item, id: JSON.stringify([entity, scope, 'xxii:ice'], null, 1) },
    { ...item, id: `[${id}]` },
    { ...item, id: 'xxii:ice' },
    { ...item, id: crypto.randomUUID() },
    { ...item, data: null },
  ];
  for (const record of forged) assert.equal(productRecord(record), null);
});

test('hosted sync refuses ids of another entity or scope', async () => {
  const { validateHostedSyncRecord } =
    await import('../application/static/hosted-records.js');
  const { productId } = await loadSchema();
  const scope = 'hosted:chat:general';
  const entity = 'message';
  const data = {
    externalId: 'm1',
    author: 'a'.repeat(64),
    chat: 'general',
    content: 'hi',
    timestamp: 1,
  };
  const id = productId(entity, scope, 'm1');
  const meta = { id, entity, scope, strategy: 'mutable', deleted: false };
  const valid = (forged, fields = data) =>
    validateHostedSyncRecord({ ...meta, ...forged }, fields, null);
  assert.equal(await valid({}), true);
  const ids = [
    productId(entity, 'hosted:chat:other', 'm1'),
    productId('post', scope, 'm1'),
    productId('file', scope, 'm1'),
    JSON.stringify([entity, scope, 'm1'], null, 1),
    `["${entity}"]`,
    '[m1',
    'm1',
    crypto.randomUUID(),
  ];
  for (const forged of ids) assert.equal(await valid({ id: forged }), false);
  const other = { ...data, externalId: 'm2' };
  assert.equal(await valid({}, other), false);
  assert.equal(await valid({ id: productId(entity, scope, 'm2') }), false);
});

test('the longest product ids fit the record id limit', async () => {
  const { productId, productSchema } = await loadSchema();
  const names = Object.keys(productSchema.entities);
  const longest = Math.max(...names.map((name) => name.length));
  assert.equal(longest, 'local-private-preference'.length);
  const target = '\u0001'.repeat(128);
  const personal = `protected:${'f'.repeat(64)}`;
  const hosted = `hosted:chat:${'a'.repeat(64)}`;
  const worst = productId('local-private-preference', personal, target);
  assert.equal(Buffer.byteLength(worst), 876);
  const shared = productId('contactRequest', hosted, target);
  assert.equal(Buffer.byteLength(shared), 868);
  assert.throws(
    () => productId('message', 'x'.repeat(256), target),
    RangeError,
  );
});

test('a lookup permits a record only when permit returns true', async (t) => {
  const { findProductRecord } = await loadSchema();
  const storage = await productStorage();
  t.after(() => storage.close());
  await seedMessages(storage, 1);
  const scope = scopeOf(0);
  for (const answer of ['no', {}, 1, [], 'true']) {
    const permit = () => answer;
    const options = { entity: 'message', permit };
    assert.equal(await findProductRecord(storage, 'm1', options), null);
    const scoped = { ...options, scope };
    assert.equal(await findProductRecord(storage, 'm1', scoped), null);
  }
  const permit = async () => true;
  const found = await findProductRecord(storage, 'm1', { scope, permit });
  assert.equal(found?.scope, scope);
});

test('hosted sync refuses a write over a mismatched stored one', async () => {
  const { validateHostedSyncRecord } =
    await import('../application/static/hosted-records.js');
  const { productId } = await loadSchema();
  const scope = 'hosted:chat:general';
  const entity = 'message';
  const data = {
    externalId: 'm1',
    author: 'a'.repeat(64),
    chat: 'general',
    content: 'hi',
    timestamp: 1,
  };
  const id = productId(entity, scope, 'm1');
  const meta = { id, entity, scope, strategy: 'mutable', deleted: false };
  assert.equal(await validateHostedSyncRecord(meta, data, data), true);
  for (const previous of [
    { ...data, externalId: 'm2' },
    { ...data, externalId: undefined },
  ]) {
    assert.equal(await validateHostedSyncRecord(meta, data, previous), false);
  }
});

test('the kept external id entities are read through a function', async () => {
  const schema = await loadSchema();
  assert.equal(Object.hasOwn(schema, 'KEEPS_EXTERNAL_ID'), false);
  assert.equal(schema.keepsExternalId('message'), true);
  assert.equal(schema.keepsExternalId('local-preference'), true);
  assert.equal(schema.keepsExternalId('drafts'), false);
});

test('a protected page maps only an invalid cursor', async () => {
  const { protectedPage } =
    await import('../application/static/protected-records.js');
  const failing = (error) => ({
    query: async () => {
      throw error;
    },
  });
  const cursor = new TypeError('Invalid query cursor');
  await assert.rejects(protectedPage(failing(cursor), 'p', 'drafts', 'x', 2), {
    code: 'personal/cursor',
  });
  const other = new TypeError('Unknown query option: after');
  await assert.rejects(
    protectedPage(failing(other), 'p', 'drafts', 'x', 2),
    other,
  );
});

test('synchronized collections use the snapshot policy', async (t) => {
  const { productSchema } = await loadSchema();
  const policies = new Set();
  for (const entity of Object.values(productSchema.entities)) {
    policies.add(`${entity.strategy}:${entity.sync}`);
  }
  assert.deepEqual([...policies].sort(), [
    'immutable:local',
    'immutable:snapshot',
    'mutable:local',
    'mutable:snapshot',
    'versioned:local',
  ]);
  assert.equal(productSchema.entities.message.sync, 'snapshot');
  const storage = await productStorage();
  t.after(() => storage.close());
  const { productData, productId } = await loadSchema();
  const scope = scopeOf(1);
  const id = productId('message', scope, 'm1');
  await storage.set(id, productData('message', 'm1', { chat: 'room-1' }), {
    entity: 'message',
    scope,
  });
  const meta = await storage.metadata(id);
  assert.equal(meta.sync, 'snapshot');
});
