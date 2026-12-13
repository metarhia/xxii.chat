import { fail } from './canonical.js';
import { sha256Hex } from './hash.js';
import { findProductRecord, productRecord } from './storage-schema.js';

const protectedEncoder = new TextEncoder();

const protectedNamespace = async (userId, scope) => {
  const bytes = protectedEncoder.encode(JSON.stringify([userId, scope]));
  return `protected:${await sha256Hex(bytes)}`;
};

const readProtectedValue = async (storage, userId, scope, target, entity) => {
  const namespace = await protectedNamespace(userId, scope);
  const value = await findProductRecord(storage, target, {
    entity,
    scope: namespace,
  });
  return value?.data ?? null;
};

const protectedPage = async (storage, namespace, entity, after, limit) => {
  const query = { entity, scope: namespace, cursor: after, limit };
  const page = await storage.query(query).catch((error) => {
    const isCursor =
      error instanceof TypeError && error.message === 'Invalid query cursor';
    if (after !== undefined && isCursor) {
      fail('personal/cursor');
    }
    throw error;
  });
  const records = page.items.map(productRecord);
  return {
    items: records.map(({ id, data }) => ({ id, value: data })),
    next: page.cursor,
  };
};

export { protectedNamespace, readProtectedValue, protectedPage };
