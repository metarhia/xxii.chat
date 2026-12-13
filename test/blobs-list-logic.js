'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { productStorage } = require('./fixtures/storage.js');

const FILE = path.join(__dirname, '../application/domain/blobs.js');
const ENTITY = 'opaque-blob';
const COUNT = 10050;
const PAGE = 999;

const hash = (text) => crypto.hash('sha256', text);
const scopeOf = (text) => `local:opaque-blobs:${hash(text)}`;

const loadBlobs = (storage, products) => {
  const sandbox = {
    node: { crypto },
    config: {
      protected: {
        persist: true,
        blobPage: PAGE,
        blobBytes: 1024,
        scopes: 8,
      },
    },
    DomainError: class DomainError extends Error {},
    db: { globalstorage: { storage, products } },
    domain: {},
  };
  const blobs = vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), sandbox, {
    filename: FILE,
  });
  sandbox.domain.blobs = blobs;
  return blobs;
};

const seed = async (storage, scope, count) => {
  const { productData, productId } =
    await import('../application/static/storage-schema.js');
  const namespace = `opaque-${scope.slice('local:opaque-blobs:'.length)}`;
  const ids = [];
  let batch = [];
  for (let n = 0; n < count; n++) {
    const digest = hash(`${scope}/${n}`);
    const key = `opaque-blob-${hash(`${scope}:${digest}`)}`;
    const binary = { namespace, hash: 'sha256', digest, size: 1 };
    const data = productData(ENTITY, key, { binary });
    const id = productId(ENTITY, scope, key);
    batch.push({ op: 'insert', id, data, options: { entity: ENTITY, scope } });
    ids.push(digest);
    if (batch.length === 500 || n === count - 1) {
      await storage.mutate(batch);
      batch = [];
    }
  }
  return ids.sort();
};

test('a blob list past the candidate cap returns each blob once', async (t) => {
  const storage = await productStorage();
  t.after(() => storage.close());
  const { storageProducts } =
    await import('../application/static/storage-products.js');
  const blobs = loadBlobs(storage, storageProducts(storage));
  const scope = scopeOf('a');
  const expected = await seed(storage, scope, COUNT);
  await seed(storage, scopeOf('b'), PAGE + 1);
  blobs.authorize = async () => ({ namespace: scope, check: async () => {} });
  const seen = [];
  let after = '';
  let pages = 0;
  do {
    const page = await blobs.list(null, { scope: 'a', after });
    assert.ok(!(page instanceof Error), page.message);
    assert.equal(page.total, COUNT);
    seen.push(...page.ids);
    pages++;
    after = page.next ?? '';
  } while (after !== '');
  assert.equal(pages, Math.ceil(COUNT / PAGE));
  assert.deepEqual(seen, expected);
});
