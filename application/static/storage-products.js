import {
  productId,
  productData,
  productRecord,
  findProductRecord,
} from './storage-schema.js';
import { queryPage } from './query-pages.js';

const SCAN_PAGE = 128;

export const storageProducts = (storage) => ({
  read: (id, options) => findProductRecord(storage, id, options),
  async set(entity, scope, id, data, options = {}) {
    const recordId = productId(entity, scope, id);
    const value = productData(entity, id, data);
    return storage.set(recordId, value, { ...options, entity, scope });
  },
  async *scan(entity, scope) {
    let cursor;
    do {
      const query = { entity, scope, cursor, limit: SCAN_PAGE };
      const page = await queryPage(storage, query, {});
      for (const item of page.items) yield productRecord(item);
      cursor = page.cursor;
    } while (cursor !== null);
  },
});
