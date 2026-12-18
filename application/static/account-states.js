import { productId, productRecord } from './storage-schema.js';

const ENTITY = 'account-state';
const SCOPE = 'local:accounts';
const DAMAGES = ['', 'account/fork', 'account/back'];

const idOf = (userId) => productId(ENTITY, SCOPE, userId);

const isKept = (data, userId) =>
  data.state?.userId === userId &&
  Number.isSafeInteger(data.state.seq) &&
  typeof data.state.head === 'string' &&
  Number.isSafeInteger(data.period) &&
  DAMAGES.includes(data.damaged);

const accountStates = (storage) => {
  const readOne = async (userId) => {
    const row = await storage.readRecord(idOf(userId));
    const record = productRecord(row);
    if (record === null || record.id !== userId) return null;
    const isOwn = record.entity === ENTITY && record.scope === SCOPE;
    if (!isOwn || !isKept(record.data, userId)) return null;
    const { state, period, damaged } = record.data;
    return { state, period, damaged };
  };

  const load = async (userIds) => {
    const rows = await Promise.all(userIds.map(readOne));
    const kept = new Map();
    userIds.forEach((userId, i) => {
      if (rows[i] !== null) kept.set(userId, rows[i]);
    });
    return kept;
  };

  const save = async (accounts) => {
    const options = { entity: ENTITY, scope: SCOPE };
    const commands = [];
    accounts.forEach((kept, userId) => {
      const { state, period, damaged } = kept;
      const data = { state, period, damaged };
      commands.push({ op: 'set', id: idOf(userId), data, options });
    });
    if (commands.length > 0) await storage.mutate(commands);
  };

  return { load, save };
};

export { accountStates };
