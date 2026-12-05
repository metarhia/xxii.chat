'use strict';

const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { open } = require('globalstorage');
const {
  productSchema,
  productId,
  productRecord,
} = require('../../../application/static/storage-schema.js');
const {
  storageProducts,
} = require('../../../application/static/storage-products.js');

const backendStorage = async ({ db, config, domain }) => {
  const path = await mkdtemp(join(tmpdir(), 'xxii-backend-storage-'));
  const previous = {
    storage: db.storage,
    products: db.products,
    productId: db.productId,
    productRecord: db.productRecord,
  };
  const persist = config.persist;
  const invalidate = () => {
    domain.protected.scopes.clear();
    domain.protected.scopeCount = null;
    domain.blobs.usage.clear();
    domain.conversation.reset();
  };
  let storage = null;
  const restart = async ({ clear = false } = {}) => {
    await storage?.close();
    invalidate();
    if (clear) await rm(path, { recursive: true, force: true });
    storage = await open({ path, schema: productSchema });
    Object.assign(db, {
      storage,
      products: storageProducts(storage),
      productId,
      productRecord,
    });
  };
  const close = async () => {
    try {
      await storage?.close();
    } finally {
      Object.assign(db, previous);
      config.persist = persist;
      invalidate();
      await rm(path, { recursive: true, force: true });
    }
  };
  config.persist = true;
  return { path, reset: () => restart({ clear: true }), restart, close };
};

module.exports = { backendStorage };
