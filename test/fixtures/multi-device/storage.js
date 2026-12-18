'use strict';

const STATIC = '../../../application/static/';

const openProductStorage = async (extra = {}) => {
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { open } = await import(`${STATIC}globalstorage.js`);
  const entities = { ...productSchema.entities, ...extra };
  const storage = await open({ memory: true, schema: { entities } });
  await storage.keys.loadOrCreate('xxii-protected-state', 'data');
  return storage;
};

const seedProduct = async (storage, entity, target, scope, value) => {
  const { productId, productData } = await import(`${STATIC}storage-schema.js`);
  const id = productId(entity, scope, target);
  return storage.set(id, productData(entity, target, value), { entity, scope });
};

const recordFaults = (storage, match = () => true) => {
  let remaining = Infinity;
  let isHit = false;
  const wrap = (method) => {
    const apply = storage[method].bind(storage);
    storage[method] = async (...args) => {
      if (match(method, args) && remaining-- === 0) {
        isHit = true;
        throw new Error('crash');
      }
      return apply(...args);
    };
  };
  wrap('set');
  wrap('delete');
  return {
    arm: (boundary) => {
      remaining = boundary;
      isHit = false;
    },
    disarm: () => {
      remaining = Infinity;
    },
    hit: () => isHit,
  };
};

module.exports = { openProductStorage, seedProduct, recordFaults };
