import {
  productId,
  productData,
  productRecord,
  findProductRecord,
} from './storage-schema.js';

export const storageProducts = (storage) => ({
  read: (id, options) => findProductRecord(storage, id, options),
  async set(entity, scope, id, data, options = {}) {
    const uuid = await productId(entity, scope, id);
    const value = productData(id, data);
    return storage.set(uuid, value, { ...options, entity, scope });
  },
  async *scan(entity, scope) {
    let after = '';
    for (;;) {
      const where = after ? { externalId: { gt: after } } : {};
      const result = await storage.query({
        entity,
        scope,
        where,
        sort: 'externalId',
        limit: 128,
      });
      for (const item of result.items) yield productRecord(item);
      if (!result.items.length) {
        if (result.truncated) throw new Error('Product scan incomplete');
        return;
      }
      after = result.items.at(-1).data.externalId;
      if (result.items.length < 128 && !result.truncated) return;
    }
  },
});
