import {
  CHANGED,
  STRATEGIES,
  isChanged,
  isOffered,
  offeredStrategies,
  parsePreference,
  planFor,
  preferenceKey,
} from './conflict-strategies.js';
import { t } from './locale.js';

const MAX_TRIED = 256;
const PAGE = 100;

const failure = (error) => ({
  error: {
    code: error?.code ?? error?.name ?? 'EFAILED',
    message: error?.message ?? t('error.conflict.failed'),
    changed: isChanged(error),
  },
});

const isText = (value) => typeof value === 'string' && value !== '';

const createConflictService = (options) => {
  const { storage, proxy, preferences, report } = options;
  const { resolvers = [], authority = () => false } = options;
  const tried = new Map();
  const refused = new Map();
  let queue = Promise.resolve();

  const announce = (detail = {}) =>
    proxy.broadcast('conflicts/changed', detail);

  const contextOf = (entity) => ({
    hasAuthority: Boolean(storage.entity(entity).authority),
    isAuthority: authority(entity),
    resolvers,
  });

  const savedOf = async (entity) => {
    const text = await preferences.read(preferenceKey(entity));
    return parsePreference(text);
  };

  const remember = (map, id, value) => {
    map.delete(id);
    map.set(id, value);
    if (map.size > MAX_TRIED) map.delete(map.keys().next().value);
  };

  const describe = async ({ id } = {}) => {
    if (!isText(id)) throw new TypeError('Invalid conflict id');
    const conflict = await storage.conflict(id);
    if (conflict === null) return null;
    const offered = offeredStrategies(conflict, contextOf(conflict.entity));
    const saved = await savedOf(conflict.entity);
    return { conflict, offered, saved, refused: refused.get(id) ?? null };
  };

  const list = async ({ cursor = null } = {}) => {
    const page = await storage.conflicts({ cursor, limit: PAGE });
    return { items: page.items, cursor: page.cursor };
  };

  const apply = async (conflict, choice, extra = {}) => {
    const { id, key } = conflict;
    const { strategy, resolver } = choice;
    const request = { key, strategy, ...extra };
    if (strategy === 'custom') request.resolver = resolver;
    try {
      const head = await storage.resolve(id, request);
      return { status: head === null ? 'kept' : 'resolved', head };
    } catch (error) {
      return failure(error);
    }
  };

  const resolve = async (input = {}) => {
    const { id, key, strategy, resolver, prefer, value } = input;
    if (!isText(id) || !isText(key) || !STRATEGIES.includes(strategy)) {
      throw new TypeError('Invalid conflict resolution');
    }
    const conflict = await storage.conflict(id);
    if (conflict?.key !== key) {
      return failure(Object.assign(new Error(CHANGED), { code: 'ECONFLICT' }));
    }
    const offered = offeredStrategies(conflict, contextOf(conflict.entity));
    if (!isOffered(offered, { strategy, resolver })) {
      const text = t('error.conflict.strategy');
      return failure(Object.assign(new Error(text), { code: 'EINVALID' }));
    }
    const extra = {};
    if (isText(prefer)) extra.prefer = prefer;
    if (strategy === 'manual') extra.value = value;
    const outcome = await apply(conflict, { strategy, resolver }, extra);
    if (!outcome.error) refused.delete(id);
    announce({ id });
    return outcome;
  };

  const automatic = async ({ id, key }) => {
    const conflict = await storage.conflict(id);
    if (conflict?.key !== key) return false;
    const saved = await savedOf(conflict.entity);
    const offered = offeredStrategies(conflict, contextOf(conflict.entity));
    const plan = planFor(saved, conflict, offered);
    if (plan === null || tried.get(id) === key) return false;
    remember(tried, id, key);
    const outcome = await apply(conflict, plan);
    if (!outcome.error) return true;
    remember(refused, id, outcome.error);
    return false;
  };

  const handle = async (event) => {
    const resolved = await automatic(event);
    announce(resolved ? {} : { id: event.id, entity: event.entity });
  };

  const onConflict = (event) => {
    queue = queue.then(() => handle(event)).catch(report);
  };

  const onError = () => {
    queue = queue.then(() => announce()).catch(report);
  };

  const recovered = (ids) => {
    queue = queue
      .then(() => announce({ recovered: ids.slice() }))
      .catch(report);
  };

  storage.on('conflict', onConflict);
  storage.on('error', onError);
  proxy.register('conflicts', { list, describe, resolve });

  const close = () => {
    storage.off('conflict', onConflict);
    storage.off('error', onError);
  };

  return { close, recovered, describe, list, resolve };
};

export { createConflictService };
