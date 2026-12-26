'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { productStorage } = require('./fixtures/storage.js');

const ASSET = 'local-studio-asset';
const COUNT = 65;

test('studio assets page on when a sorted query has no total', async (t) => {
  const { createStudioStore } =
    await import('../application/static/studio-store.js');
  const { binaryNamespace } =
    await import('../application/static/binary-io.js');
  const { productData, productId } =
    await import('../application/static/storage-schema.js');
  const native = await productStorage();
  t.after(() => native.close());
  const query = async (request, options) => {
    const page = await native.query(request, options);
    return request.sort ? { ...page, total: null } : page;
  };
  const storage = new Proxy(native, {
    get(target, name) {
      if (name === 'query') return query;
      const value = target[name];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const units = new Map();
  const proxy = { register: (name, methods) => units.set(name, methods) };
  createStudioStore({
    storage,
    proxy,
    account: async () => ({ userId, deviceId }),
    report: assert.fail,
  });
  const scope = `local:studio:${userId}`;
  const namespace = await binaryNamespace(scope);
  const expected = [];
  for (let n = 0; n < COUNT; n++) {
    const id = `asset-${String(n).padStart(3, '0')}`;
    const digest = n.toString(16).padStart(64, '0');
    const binary = { namespace, hash: 'sha256', digest, size: 1 };
    const data = { name: id, type: 'image/png', binary, created: n };
    const recordId = productId(ASSET, scope, id);
    await native.set(recordId, productData(ASSET, id, data), {
      entity: ASSET,
      scope,
    });
    expected.push(id);
  }
  const { assets } = units.get('studiostore');
  const owner = `${userId}/${deviceId}`;
  const seen = [];
  let after = null;
  do {
    const page = await assets({ owner, after });
    seen.push(...page.items.map((item) => item.id));
    after = page.cursor;
  } while (after !== null);
  assert.deepEqual(seen, expected);
});

test('refusals of the studio store keep their code', async (t) => {
  const { createStudioStore } =
    await import('../application/static/studio-store.js');
  const { recordingHost } =
    await import('../application/static/owner-lifecycle.js');
  const storage = await productStorage();
  t.after(() => storage.close());
  const userId = '11'.repeat(32);
  const deviceId = '22'.repeat(32);
  const units = new Map();
  const router = { register: (name, methods) => units.set(name, methods) };
  const proxy = recordingHost(router, []);
  createStudioStore({
    storage,
    proxy,
    account: async () => ({ userId, deviceId }),
    report: assert.fail,
  });
  const { settings, save } = units.get('studiostore');
  const { owner, revision } = await settings();
  const values = { texts: 'x'.repeat(128 * 1024) };
  const large = await save({ owner, revision, values });
  assert.equal(large.code, 'studio.error.limit');
  const other = await save({ owner: 'other', revision, values: {} });
  assert.equal(other.code, 'studio.error.account');
  await assert.rejects(save({ owner, revision, values: { other: 1 } }), {
    message: 'Invalid Studio settings',
  });
});
