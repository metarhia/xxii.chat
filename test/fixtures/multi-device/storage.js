'use strict';

const { open } = require('globalstorage');

const STATIC = '../../../application/static/';

const openProductStorage = async (extra = {}) => {
  const { productSchema } = await import(STATIC + 'storage-schema.js');
  const entities = { ...productSchema.entities, ...extra };
  const storage = await open({ memory: true, schema: { entities } });
  await storage.keys.loadOrCreate('xxii-protected-state', 'data');
  return storage;
};

const seedProduct = async (storage, entity, target, scope, value) => {
  const { productId, productData } = await import(STATIC + 'storage-schema.js');
  const id = await productId(entity, scope, target);
  return storage.set(id, productData(target, value), { entity, scope });
};

const recordFaults = (storage, match = () => true) => {
  let remaining = Infinity;
  const wrap = (method) => {
    const apply = storage[method].bind(storage);
    storage[method] = async (...args) => {
      if (match(method, args) && remaining-- === 0) throw new Error('crash');
      return apply(...args);
    };
  };
  wrap('set');
  wrap('delete');
  return {
    arm: (boundary) => {
      remaining = boundary;
    },
    disarm: () => {
      remaining = Infinity;
    },
  };
};

module.exports = { openProductStorage, seedProduct, recordFaults };
