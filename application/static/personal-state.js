import { fail } from './canonical.js';
import { categoryOf, checkValue } from './personal-registry.js';
import { isPaged, newestOf } from './personal-registry.js';
import { entitiesOf, planOps, viewOf } from './personal-merge.js';
import { SETTINGS_KEY, targetOf } from './personal-merge.js';
import { syncedResetOps } from './personal-policy.js';
import { applyQueued } from './personal-local.js';
import { queueLock } from './queue-lock.js';

const LIMIT = 512;
const PAGE = 256;
const TARGETS = 256;
const RETRY_MS = 1000;
const SINGLETONS = new Set(['profile', 'app-settings', 'call-settings']);

const TIMERS = {
  set: (task, delay) => setTimeout(task, delay),
  clear: (id) => clearTimeout(id),
};

const fingerprint = (view) =>
  JSON.stringify(view, (key, value) =>
    value instanceof Map ? [...value] : value,
  );

const checkOps = (ops) => {
  for (const { entity, fields = {} } of ops) {
    const one = categoryOf(entity);
    if (one === null || one.entity === '') fail('personal/entity');
    for (const name of Object.keys(fields)) {
      if (!checkValue(entity, name, fields[name])) fail('personal/field');
    }
  }
};

const entityOf = (id) => id.slice(0, id.indexOf(':'));

const chunksOf = (list, size) => {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
};

const isWithin = (entity, entry, id, value) =>
  entry.done || newestOf(entity, id, value) <= entry.edge;

const createPersonalState = (options) => {
  const { api = null, events = null, isEnabled = () => false } = options;
  const { local, now = Date.now } = options;
  const deviceOf = () =>
    typeof options.device === 'function' ? options.device() : options.device;
  const { report = () => {}, timers = TIMERS } = options;
  let binding = null;
  let last = null;
  let isStale = false;
  let retry = null;
  const queue = queueLock();
  let offs = [];
  let isClosed = false;
  const listeners = new Map();
  const held = new Map();
  const views = new Map();
  const prints = new Map();
  const pending = new Set();
  const fetching = new Set();
  const queued = [];

  const checkBinding = (expected) => {
    if (isClosed || binding !== expected) fail('personal/changed');
  };

  const request = (args, expected) =>
    expected?.scope ? { ...args, expected } : args;

  const serial = (task, expected = binding) =>
    queue(() => {
      checkBinding(expected);
      return task(expected);
    });

  const mode = () => {
    const isOn = isEnabled() && api !== null && binding !== null;
    return isOn ? 'replica' : 'local';
  };

  const queuedFor = (entity) =>
    queued.flatMap((entry) => entry.ops.filter((op) => op.entity === entity));

  const itemsIn = (entity, entry) => {
    const items = [];
    for (const [id, value] of entry.items) {
      if (value === null) continue;
      const isShown = !isPaged(entity) || isWithin(entity, entry, id, value);
      if (isShown) items.push({ id, value });
    }
    return items;
  };

  const itemsOf = (entity) => {
    const entry = held.get(entity);
    return entry === undefined ? [] : itemsIn(entity, entry);
  };

  const stateOf = (id) => {
    const state = {};
    for (const entity of entitiesOf(id)) {
      if (mode() === 'local') {
        state[entity] = isEnabled() ? [] : local.items(entity);
      } else {
        state[entity] = applyQueued(itemsOf(entity), queuedFor(entity));
      }
    }
    return state;
  };

  const view = (id) => {
    const next = viewOf(id, stateOf(id));
    if (mode() === 'replica') views.set(id, { binding, view: next });
    return next;
  };

  const notify = (id) => {
    const next = view(id);
    const print = fingerprint([mode(), binding, next]);
    if (prints.get(id) === print) return false;
    prints.set(id, print);
    const set = listeners.get(id) ?? new Set();
    for (const listener of [...set]) {
      try {
        listener(next, id);
      } catch (error) {
        report(error);
      }
    }
    return true;
  };

  const known = () =>
    new Set([...listeners.keys(), ...prints.keys(), ...views.keys()]);

  const touch = (entities) => {
    for (const id of known()) {
      if (entitiesOf(id).some((entity) => entities.includes(entity))) {
        notify(id);
      }
    }
  };

  const loadWhole = async (entity, expected) => {
    const items = new Map();
    const entry = { items, edge: '', done: true };
    if (SINGLETONS.has(entity)) {
      const target = targetOf(entity, SETTINGS_KEY);
      const page = await api.query(request({ entity, target }, expected));
      checkBinding(expected);
      for (const item of page.items) items.set(item.id, item.value);
      return entry;
    }
    let after;
    do {
      const args = { entity, limit: LIMIT, after };
      const page = await api.query(request(args, expected));
      checkBinding(expected);
      for (const item of page.items) items.set(item.id, item.value);
      after = page.next ?? undefined;
    } while (after !== undefined);
    return entry;
  };

  const loadPage = async (entity, entry, expected) => {
    const after = entry.edge === '' ? undefined : entry.edge;
    const args = { entity, limit: PAGE, after };
    const page = await api.query(request(args, expected));
    checkBinding(expected);
    for (const item of page.items) entry.items.set(item.id, item.value);
    if (page.next) entry.edge = page.next;
    else entry.done = true;
  };

  const loadEntity = async (entity, expected, count = 0) => {
    if (!isPaged(entity)) return loadWhole(entity, expected);
    const entry = { items: new Map(), edge: '', done: false };
    do {
      await loadPage(entity, entry, expected);
    } while (!entry.done && itemsIn(entity, entry).length < count);
    return entry;
  };

  const hold = async (id, expected) => {
    for (const entity of entitiesOf(id)) {
      if (held.has(entity)) continue;
      const entry = await loadEntity(entity, expected);
      held.set(entity, entry);
    }
  };

  const put = (entity, entry, id, value) => {
    if (!isPaged(entity)) {
      if (value === null) entry.items.delete(id);
      else entry.items.set(id, value);
      return;
    }
    const isNew = value !== null && isWithin(entity, entry, id, value);
    if (isNew || entry.items.has(id)) entry.items.set(id, value);
  };

  const readIds = async (ids, expected) => {
    const groups = new Map();
    for (const id of new Set(ids)) {
      const entity = entityOf(id);
      if (!held.has(entity)) continue;
      const list = groups.get(entity) ?? [];
      list.push(id);
      groups.set(entity, list);
    }
    for (const [entity, list] of groups) {
      for (const targets of chunksOf(list, TARGETS)) {
        const page = await api.query(request({ entity, targets }, expected));
        checkBinding(expected);
        const entry = held.get(entity);
        for (const item of page.items) put(entity, entry, item.id, item.value);
      }
    }
    return [...groups.keys()];
  };

  const reload = async (expected) => {
    isStale = false;
    const entities = [...held.keys()];
    for (const entity of entities) {
      const count = itemsOf(entity).length;
      held.set(entity, await loadEntity(entity, expected, count));
    }
    return entities;
  };

  const later = (task, expected = binding) =>
    serial(task, expected)
      .then((entities) => {
        if (!isClosed && binding === expected) touch(entities);
      })
      .catch((error) => {
        if (!isClosed && binding === expected) report(error);
      });

  const schedule = (id) => {
    if (isClosed || mode() !== 'replica' || pending.has(id)) return;
    pending.add(id);
    later(async (expected) => {
      try {
        await hold(id, expected);
      } finally {
        pending.delete(id);
      }
      return entitiesOf(id);
    });
  };

  const isHeld = (id) => entitiesOf(id).every((entity) => held.has(entity));

  const read = (id) => {
    if (mode() !== 'replica') return viewOf(id, stateOf(id));
    if (!isHeld(id)) schedule(id);
    const cached = views.get(id);
    if (cached?.binding === binding) return cached.view;
    return view(id);
  };

  const refresh = async (id) => {
    if (mode() === 'replica') {
      const expected = binding;
      await serial(() => hold(id, expected), expected);
    }
    return notify(id);
  };

  const stopRetry = () => {
    if (retry !== null) timers.clear(retry);
    retry = null;
  };

  const catchUp = async (ids, expected) => {
    try {
      if (ids === null) return await reload(expected);
      return await readIds(ids, expected);
    } catch (error) {
      if (isClosed || binding !== expected) throw error;
      isStale = true;
      retry ??= timers.set(() => {
        retry = null;
        if (isClosed || binding !== expected || !isStale) return;
        later((current) => catchUp(null, current), expected);
      }, RETRY_MS);
      throw error;
    }
  };

  const onChanged = (event) => {
    if (isClosed || mode() !== 'replica') return;
    const { stream, seq, ids } = event ?? {};
    const isNext =
      last !== null && stream === last.stream && seq === last.seq + 1;
    last = { stream, seq };
    const known = isNext && !isStale && Array.isArray(ids) ? ids : null;
    later((expected) => catchUp(known, expected));
  };

  const onState = (next) => {
    if (isClosed) return;
    const ready = next?.state === 'ready';
    if (!ready && binding === null) return;
    if (ready && binding !== null) {
      const sameScope = binding.scope === next.scope;
      if (sameScope && binding.deviceId === next.deviceId) return;
    }
    const ids = known();
    binding = ready ? { scope: next.scope, deviceId: next.deviceId } : null;
    const hasCounter = ready && typeof next.stream === 'string';
    last = hasCounter ? { stream: next.stream, seq: next.seq } : null;
    isStale = false;
    stopRetry();
    held.clear();
    views.clear();
    fetching.clear();
    queued.length = 0;
    for (const id of ids) {
      if (ready) schedule(id);
      else notify(id);
    }
  };

  const start = async () => {
    if (isClosed) return;
    if (events !== null && offs.length === 0) {
      offs = [
        events.on('personal/changed', onChanged),
        events.on('personal/state', onState),
      ];
    }
    if (api === null || !isEnabled()) return;
    try {
      onState(await api.state());
    } catch (error) {
      report(error);
    }
  };

  const subscribe = (id, listener) => {
    if (categoryOf(id) === null) fail('personal/category');
    const set = listeners.get(id) ?? new Set();
    set.add(listener);
    listeners.set(id, set);
    if (mode() === 'replica' && !isHeld(id)) schedule(id);
    return () => {
      set.delete(listener);
      if (set.size === 0) listeners.delete(id);
    };
  };

  const listenerCount = () => {
    let count = 0;
    for (const set of listeners.values()) count += set.size;
    return count;
  };

  const more = async (id) => {
    if (mode() !== 'replica' || !isPaged(id)) return false;
    const expected = binding;
    const entry = await serial(async () => {
      await hold(id, expected);
      const found = held.get(id);
      if (!found.done) await loadPage(id, found, expected);
      return found;
    }, expected);
    touch([id]);
    return !entry.done;
  };

  const hasMore = (id) => mode() === 'replica' && held.get(id)?.done === false;

  const fetch = (id, target, expected) =>
    serial(async () => {
      await hold(id, expected);
      const entry = held.get(id);
      if (entry.done || entry.items.has(target)) return [];
      const page = await api.query(request({ entity: id, target }, expected));
      checkBinding(expected);
      entry.items.set(target, page.items[0]?.value ?? null);
      return [];
    }, expected);

  const knownOf = (entry, target) => {
    if (entry?.items.has(target)) return entry.items.get(target);
    return entry?.done ? null : undefined;
  };

  const ask = (id, target) => {
    if (fetching.has(target)) return;
    fetching.add(target);
    const expected = binding;
    fetch(id, target, expected)
      .catch((error) => {
        if (!isClosed && binding === expected) report(error);
      })
      .finally(() => fetching.delete(target));
  };

  const storedOf = (id, target, hasOps) => {
    if (mode() === 'local') {
      const found = stateOf(id)[id].find((item) => item.id === target);
      return found?.value ?? null;
    }
    const value = knownOf(held.get(id), target);
    if (value === undefined && !hasOps) ask(id, target);
    return value;
  };

  const lookup = (id, key) => {
    const target = targetOf(id, key);
    const ops = queuedFor(id).filter((op) => op.target === target);
    const value = storedOf(id, target, ops.length > 0);
    if (ops.length === 0) return value;
    const base = value ? [{ id: target, value }] : [];
    const [item] = applyQueued(base, ops);
    return item?.value ?? null;
  };

  const find = async (id, key) => {
    if (mode() === 'replica') await fetch(id, targetOf(id, key), binding);
    return lookup(id, key) ?? null;
  };

  const send = async (ops, expected) => {
    checkBinding(expected);
    for (const chunk of chunksOf(ops, TARGETS)) {
      const payload = chunk.length === 1 ? chunk[0] : { batch: chunk };
      await api.mutate(request(payload, expected));
      checkBinding(expected);
    }
  };

  const targetsOf = (ops) => ops.map((op) => op.target);

  const localAct = (id, action, ctx) => {
    if (isEnabled()) fail('personal/unavailable');
    const ops = planOps(id, action, stateOf(id), ctx);
    local.act(id, action, ops);
    notify(id);
    return { mode: 'local', ops };
  };

  const actLocal = (id, action) => {
    if (categoryOf(id) === null) fail('personal/category');
    if (mode() !== 'local') fail('personal/mode');
    return localAct(id, action, { device: deviceOf(), now: now() });
  };

  const slowAct = (id, action, ctx) =>
    serial(async (expected) => {
      if (mode() === 'local') return localAct(id, action, ctx);
      await hold(id, expected);
      const ops = planOps(id, action, stateOf(id), ctx);
      checkOps(ops);
      await send(ops, expected);
      await readIds(targetsOf(ops), expected);
      touch(entitiesOf(id));
      return { mode: 'replica', ops };
    });

  const settle = async (id, entry, expected) => {
    try {
      await serial(async () => {
        try {
          await send(entry.ops, expected);
        } finally {
          if (!isClosed && binding === expected) {
            await readIds(targetsOf(entry.ops), expected);
          }
        }
      }, expected);
    } finally {
      const index = queued.indexOf(entry);
      if (index !== -1) queued.splice(index, 1);
      if (!isClosed && binding === expected) touch(entitiesOf(id));
    }
  };

  const act = async (id, action) => {
    if (categoryOf(id) === null) fail('personal/category');
    const ctx = { device: deviceOf(), now: now() };
    const isFast = mode() === 'replica' && isHeld(id);
    if (!isFast) return slowAct(id, action, ctx);
    const ops = planOps(id, action, stateOf(id), ctx);
    checkOps(ops);
    const expected = binding;
    const entry = { ops };
    queued.push(entry);
    touch(entitiesOf(id));
    await settle(id, entry, expected);
    return { mode: 'replica', ops };
  };

  const reset = (selection, kind) =>
    serial(async (expected) => {
      if (kind === 'local') return { ops: [] };
      if (kind !== 'synced') fail('personal/reset');
      if (mode() !== 'replica') fail('personal/unavailable');
      const ids = Array.isArray(selection) ? selection : [selection];
      const entities = ids.flatMap(entitiesOf);
      for (const entity of entities) {
        held.set(entity, await loadEntity(entity, expected, Infinity));
      }
      const ctx = { device: deviceOf(), now: now() };
      const ops = ids.flatMap((id) => syncedResetOps(id, stateOf(id), ctx));
      checkOps(ops);
      await send(ops, expected);
      for (const entity of entities) {
        held.set(entity, await loadEntity(entity, expected));
      }
      touch(entities);
      return { ops };
    });

  const dispose = () => {
    isClosed = true;
    stopRetry();
    for (const off of offs) off();
    offs = [];
    listeners.clear();
    held.clear();
    views.clear();
    prints.clear();
    pending.clear();
    fetching.clear();
    queued.length = 0;
  };

  return {
    mode,
    start,
    read,
    refresh,
    subscribe,
    listenerCount,
    more,
    hasMore,
    lookup,
    find,
    act,
    actLocal,
    reset,
    dispose,
  };
};

export { createPersonalState };
