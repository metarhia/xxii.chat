import { fail } from './canonical.js';
import { isUserId } from './ids.js';
import { productId, productData, productRecord } from './storage-schema.js';

const ENTITY = 'account-event';

const createAccountSource =
  ({ storage, locks = navigator.locks }) =>
  (userId) => {
    if (!isUserId(userId)) fail('account/user');
    const scope = `local:account:${userId}`;
    const idOf = (seq) => productId(ENTITY, scope, String(seq));

    const read = async (seq) => {
      const row = await storage.readRecord(idOf(seq));
      if (!row) return null;
      const isOwn =
        row.scope === scope &&
        row.entity === ENTITY &&
        productRecord(row)?.id === String(seq);
      if (!isOwn) fail('account/corrupt');
      return row;
    };

    const load = async () => {
      const events = [];
      for (let seq = 1; ; seq++) {
        const row = await read(seq);
        if (row === null) return events;
        const { text, period, ordered } = row.data;
        events.push({ text, period, ordered });
      }
    };

    const put = async (seq, { text, period, ordered }) => {
      const current = await read(seq);
      const key = String(seq);
      const data = productData(ENTITY, key, { text, period, ordered });
      const revision = current?.revision ?? null;
      const options = { entity: ENTITY, scope, revision };
      const isSaved = await storage.set(idOf(seq), data, options);
      if (!isSaved) fail('account/changed');
    };

    return {
      backend: { load, put },
      lock: (task) => locks.request(`xxii:account:${userId}`, task),
    };
  };

export { createAccountSource };
