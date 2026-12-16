import { categoryOf, defaultsOf } from './personal-registry.js';
import { settingsOps, viewOf, planOps, viewSet } from './personal-merge.js';
import { SETTINGS_KEY, keyOfItem, forgetOps } from './personal-merge.js';

const tombstones = (id, state, ctx) => {
  const one = categoryOf(id);
  const items = state[id] ?? [];
  if (one.merge === 'progress') {
    const list = viewOf(id, state);
    return list.flatMap((item) => forgetOps(item, ctx.now));
  }
  if (id === 'contact-volume') {
    const keys = items.map((item) => keyOfItem(id, item));
    const action = (key) => ({ type: 'set', key, value: 100 });
    return keys.flatMap((key) => planOps(id, action(key), state, ctx));
  }
  return viewSet(id, items).flatMap(({ key }) =>
    planOps(id, { type: 'remove', key }, state, ctx),
  );
};

const syncedResetOps = (id, state, ctx) => {
  const one = categoryOf(id);
  const mode = one?.reset.synced ?? 'none';
  if (mode === 'defaults') {
    const defaults = defaultsOf(id);
    return settingsOps(id, defaults, SETTINGS_KEY);
  }
  if (mode === 'tombstone') return tombstones(id, state, ctx);
  return [];
};

export { syncedResetOps };
