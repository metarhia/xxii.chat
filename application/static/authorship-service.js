import { fail, isPlainObject } from './canonical.js';
import { immutableNames, userFieldOf } from './authorship-rules.js';
import { sealProof, verifyProof } from './authorship.js';

const MAX_TEXT = 4096;
const MAX_ID = 128;

const isValue = (value) =>
  (typeof value === 'string' && value.length <= MAX_TEXT) ||
  Number.isSafeInteger(value);

const checkFields = (entity, fields) => {
  const names = immutableNames(entity);
  if (names.length === 0 || !isPlainObject(fields)) {
    fail('authorship/entity');
  }
  const given = Object.keys(fields);
  const isKnown = given.every((name) => names.includes(name));
  if (!isKnown || !given.every((name) => isValue(fields[name]))) {
    fail('authorship/fields');
  }
};

const createAuthorshipService = (options) => {
  const { identity, peers = async () => null } = options;
  const sign = async ({ entity, id, fields } = {}) => {
    const isId = typeof id === 'string' && id.length > 0;
    if (!isId || id.length > MAX_ID) fail('authorship/id');
    checkFields(entity, fields);
    const keys = await identity.use(async (item) => item);
    const state = await identity.useMembership(async (store) => {
      const { state: current } = await store.status();
      const entry = current.devices.get(keys.deviceId);
      if (!entry?.perms.includes('send-message')) fail('authorship/denied');
      return { userId: current.userId, head: current.head };
    });
    const field = userFieldOf(entity);
    if (fields[field] !== state.userId) fail('authorship/user');
    const text = await sealProof({
      entity,
      id,
      record: fields,
      state,
      deviceId: keys.deviceId,
      signPrivate: keys.signPrivate,
    });
    return { proof: text };
  };

  const verify = async ({ proof, entity, id, record } = {}) => {
    try {
      const found = await verifyProof({
        text: proof,
        entity,
        id,
        record,
        resolve: async (userId) => {
          const own = await identity.useMembership(async (store) => {
            const { state } = await store.status();
            return state.userId === userId ? store : null;
          });
          return own ?? peers(userId);
        },
      });
      return { trust: 'verified', ...found };
    } catch {
      return { trust: 'unverified' };
    }
  };

  return { api: { sign, verify } };
};

export { createAuthorshipService };
