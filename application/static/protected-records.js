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
  const where = after === undefined ? {} : { externalId: { gt: after } };
  const query = {
    entity,
    scope: namespace,
    where,
    sort: 'externalId',
    limit: limit + 1,
  };
  const page = await storage.query(query);
  if (page.truncated) throw new Error('Protected record query incomplete');
  const records = page.items.slice(0, limit).map(productRecord);
  return {
    items: records.map(({ id, data }) => ({ id, value: data })),
    next: page.items.length <= limit ? null : records.at(-1).id,
  };
};

export { protectedNamespace, readProtectedValue, protectedPage };
