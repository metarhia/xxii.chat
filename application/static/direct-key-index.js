import { queryPage } from './query-pages.js';
import { queueLock } from './queue-lock.js';
import { productRecord } from './storage-schema.js';
import { storageProducts } from './storage-products.js';

const POSITION = 'key-position';

const createDirectKeys = (storage) => {
  const products = storageProducts(storage);
  const write = queueLock();

  const read = async (scope, commit) => {
    const row = await products.read(commit, { entity: POSITION, scope });
    return row?.data;
  };

  const place = (scope, entry) =>
    write(async () => {
      const { author, accounts, commit, broken, refused } = entry;
      if (broken && !refused) {
        const prior = await read(scope, broken);
        if (prior?.author !== author) {
          const data = { seq: 0, ...prior, failedBy: author, choice: '' };
          await products.set(POSITION, scope, broken, data);
        }
      }
      const known = await read(scope, commit);
      const failedBy = known?.failedBy ?? '';
      const failed = failedBy && failedBy !== author;
      const pair = accounts.map((item) => item[1]).join(':');
      const choice = refused || failed ? '' : `${pair}:${commit}`;
      const data = { ...entry, choice, failedBy };
      await products.set(POSITION, scope, commit, data);
    });

  const choose = async (scope, members, numbers) => {
    const pair = members.map((id) => numbers.get(id)).join(':');
    const where = { choice: { gt: `${pair}:`, lt: `${pair}:~` } };
    const query = { entity: POSITION, scope, where, sort: 'choice', limit: 1 };
    const result = await queryPage(storage, query, {});
    return productRecord(result.items[0])?.data ?? null;
  };

  return { place, choose };
};

export { createDirectKeys };
