import { coded, isCount } from './canonical.js';
import { createAccountCache } from './account-cache.js';
import { accountStates } from './account-states.js';
import { createSeeds } from './account-seeds.js';
import { pairOfSeed } from './account-keys.js';
import { deviceOf } from './account-list.js';
import { isUserId } from './ids.js';
import { createRelayUnit } from './relay-unit.js';

const UNIT = 'account';
const PAGE = 256;

const scopedArgs = (userId, after, scope) => {
  const args = { userId, after, limit: PAGE };
  return scope ? { ...args, scope } : args;
};

const isStateArgs = (args) =>
  isUserId(args?.userId) &&
  typeof args.head === 'string' &&
  isCount(args.seq) &&
  (args.scope === undefined || typeof args.scope === 'string');

const createListAccounts = (options) => {
  const { storage, account, useAccount, useKeys, client } = options;
  const { broadcast = () => {}, report = () => {} } = options;
  const shelf = accountStates(storage);
  const unit = createRelayUnit(UNIT, 'account/offline', null);
  const pending = new Map();
  const held = { userId: '', cache: null };
  const opened = { name: '', seeds: null, pairs: new Map() };

  const read = async (userId, after, scope) => {
    const api = await unit(client());
    const page = await api.read(scopedArgs(userId, after, scope));
    return { record: page.record, events: page.events };
  };

  const onDamage = (damage) => {
    broadcast('accounts/damaged', damage);
    report(coded(damage.code));
  };

  const cacheFor = (userId) => {
    if (held.userId !== userId) {
      held.userId = userId;
      held.cache = createAccountCache({
        read,
        load: shelf.load,
        save: shelf.save,
        onDamage,
        ownUserId: userId,
      });
    }
    for (const item of pending) held.cache.hint(item[0], item[1]);
    pending.clear();
    return held.cache;
  };

  const current = async () => {
    const own = await account();
    if (own === null) throw coded('auth/required');
    return { own, cache: cacheFor(own.userId) };
  };

  const hint = (userId, head) => {
    if (held.cache === null) pending.set(userId, head);
    else held.cache.hint(userId, head);
  };

  const accounts = {
    check: async (userIds, scope) => {
      const { cache } = await current();
      return cache.check(userIds, scope);
    },
    hint,
    stateOf: (userId) => held.cache?.stateOf(userId) ?? null,
    damageOf: (userId) => held.cache?.damageOf(userId) ?? '',
  };

  const seedsOf = (store, keys) => {
    const texts = store.texts();
    const name = `${store.userId} ${keys.deviceId} ${texts.length}`;
    if (opened.name === name) return opened;
    const pair = { privateKey: keys.encPrivate, publicKey: keys.encPublic };
    const seeds = createSeeds({ texts, deviceId: keys.deviceId, keys: pair });
    seeds.catch(() => {
      if (opened.seeds === seeds) opened.name = '';
    });
    opened.name = name;
    opened.seeds = seeds;
    opened.pairs = new Map();
    return opened;
  };

  const openedNow = () =>
    useAccount((store) => useKeys(async (keys) => seedsOf(store, keys)));

  const seedOf = async (number) => {
    const found = await openedNow();
    const seeds = await found.seeds;
    const seed = await seeds.seed(number);
    return seed.slice();
  };

  const pairOf = async (number) => {
    const found = await openedNow();
    const known = found.pairs.get(number);
    if (known !== undefined) return known;
    const made = found.seeds.then((seeds) => seeds.seed(number));
    const pair = made.then(pairOfSeed);
    found.pairs.set(number, pair);
    pair.catch(() => found.pairs.delete(number));
    return pair;
  };

  const ownStateOf = async (store) => store.state();

  const stateOf = async (cache, userId, scope) => {
    const states = await cache.check([userId], scope);
    return states.get(userId);
  };

  const state = async (args) => {
    if (!isStateArgs(args)) throw coded('account/invalid');
    const { userId, head, seq, scope = '' } = args;
    const { own, cache } = await current();
    if (userId === own.userId) return useAccount(ownStateOf);
    const kept = await stateOf(cache, userId, scope);
    if (kept.seq >= seq) return kept;
    cache.hint(userId, head);
    return stateOf(cache, userId, scope);
  };

  const knownState = async (cache, userId) => {
    const states = await cache.check([userId]).catch(() => null);
    if (states === null) return cache.stateOf(userId);
    return states.get(userId) ?? null;
  };

  const peerDevice = async (userId, deviceId) => {
    const { own, cache } = await current();
    const isOwn = userId === own.userId;
    const state = isOwn
      ? await useAccount(ownStateOf)
      : await knownState(cache, userId);
    const device = state === null ? null : deviceOf(state, deviceId);
    if (device === null || device.removed !== 0) return null;
    return { userId, kind: device.kind };
  };

  const close = () => {
    pending.clear();
    opened.name = '';
    opened.seeds = null;
    opened.pairs = new Map();
  };

  return { accounts, pairOf, seedOf, state, peerDevice, close };
};

export { createListAccounts };
