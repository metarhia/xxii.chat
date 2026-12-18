import { fail } from './canonical.js';
import { readEvent } from './account-list.js';
import { openKey, openPrior } from './account-keys.js';

const isOwnAdd = (record, deviceId) =>
  record.action === 'add' &&
  record.device.deviceId === deviceId &&
  Object.hasOwn(record, 'seal');

const sealsOf = async (texts, deviceId) => {
  const keys = [];
  const own = new Map();
  let userId = '';
  for (const text of texts) {
    const { record, eventId } = await readEvent(text);
    const isGenesis = record.action === 'genesis';
    if (isGenesis) userId = eventId;
    const { key } = record;
    if (key !== undefined) {
      keys[key.number] = key;
      const isSealed = key.seals.some((item) => item[0] === deviceId);
      const opener = isGenesis ? '' : userId;
      if (isSealed) own.set(key.number, { key, userId: opener });
    }
    if (isOwnAdd(record, deviceId)) {
      const current = keys.length - 1;
      const seals = [[deviceId, ...record.seal]];
      own.set(current, { key: { ...keys[current], seals }, userId });
    }
  }
  return { userId, keys, own };
};

const createSeeds = async (options) => {
  const { texts, deviceId, keys: pair } = options;
  const { userId, keys, own } = await sealsOf(texts, deviceId);
  const opened = new Map();

  const openOwn = (number) => {
    const entry = own.get(number);
    const target = { userId: entry.userId, deviceId, keys: pair };
    return openKey(entry.key, target);
  };

  const openBelow = (number, upper) => {
    const priorPublic = keys[number].public;
    const prior = { userId, seed: upper, priorPublic };
    return openPrior(keys[number + 1], prior);
  };

  const remember = async (number, task) => {
    const value = await task;
    opened.set(number, value);
    return value;
  };

  const topOf = (number) => {
    let top = number;
    while (!own.has(top) && !opened.has(top)) {
      top++;
      if (top >= keys.length) fail('account-key/absent');
    }
    return top;
  };

  const seed = async (number) => {
    const isNumber = Number.isSafeInteger(number) && number >= 0;
    if (!isNumber || number >= keys.length) fail('account-key/number');
    const top = topOf(number);
    let value = opened.get(top);
    if (value === undefined) value = await remember(top, openOwn(top));
    for (let below = top - 1; below >= number; below--) {
      const known = opened.get(below);
      const task = known ?? remember(below, openBelow(below, value));
      value = await task;
    }
    return value;
  };

  const last = keys.length - 1;
  return { userId, number: last, seed, current: () => seed(last) };
};

export { createSeeds };
