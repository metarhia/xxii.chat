import { deny } from './identity-storage.js';
import { isUserId } from './ids.js';
import { productId, productData, productRecord } from './storage-schema.js';

const createMembershipSource =
  ({ storage, locks = navigator.locks }) =>
  (userId) => {
    if (!isUserId(userId)) deny('membership/user', 'id');
    const scope = 'local:membership:' + userId;
    const metaEntity = (key) =>
      key === 'genesis' ? 'membership-genesis' : 'membership';
    const read = async (entity, key) => {
      const row = await storage.readRecord(productId(entity, scope, key));
      if (!row) return null;
      if (
        row.scope !== scope ||
        row.entity !== entity ||
        productRecord(row)?.id !== key
      ) {
        deny('membership/corrupt', 'record identity');
      }
      return row;
    };
    const backend = {
      read: async (key) =>
        (await read(metaEntity(key), key))?.data.text ?? null,
      async swap(key, expected, text) {
        const entity = metaEntity(key);
        const current = await read(entity, key);
        if ((current?.data.text ?? null) !== expected) return false;
        const id = productId(entity, scope, key);
        return Boolean(
          await storage.set(id, productData(entity, key, { text }), {
            entity,
            scope,
            revision: current?.revision ?? null,
          }),
        );
      },
      event: async (index) =>
        (await read('membership-event', String(index)))?.data.text ?? null,
      async appendEvent(index, text) {
        const key = String(index);
        const entity = 'membership-event';
        const id = productId(entity, scope, key);
        await storage.insert(productData(entity, key, { text }), {
          id,
          entity,
          scope,
        });
      },
    };
    return {
      backend,
      lock: (task) => locks.request('xxii:membership:' + userId, task),
    };
  };

export { createMembershipSource };
