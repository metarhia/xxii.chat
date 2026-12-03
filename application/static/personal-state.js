import { categoryOf, checkValue } from './personal-registry.js';
import { entitiesOf, planOps, viewOf } from './personal-merge.js';
import { SETTINGS_KEY, targetOf } from './personal-merge.js';
import { syncedResetOps } from './personal-policy.js';
import { applyQueued } from './personal-local.js';

const LIMIT = 512;
const SINGLETONS = new Set(['profile', 'app-settings', 'call-settings']);

const fail = (code) => {
  const error = new Error(code);
  error.code = code;
  throw error;
};

const fingerprint = (view) =>
  JSON.stringify(view, (key, value) =>
    value instanceof Map ? [...value] : value,
  );

const checkOps = (ops) => {
  for (const { entity, fields } of ops) {
    const one = categoryOf(entity);
    if (one === null || one.entity === '') fail('personal/entity');
    for (const name of Object.keys(fields)) {
      if (!checkValue(entity, name, fields[name])) fail('personal/field');
    }
  }
};

const createPersonalState = (options) => {
  const { api = null, events = null, isEnabled = () => false } = options;
  const { local, now = Date.now } = options;
  const deviceOf = () =>
    typeof options.device === 'function' ? options.device() : options.device;
  const { report = () => {} } = options;
  let binding = null;
  let tail = Promise.resolve();
  let offs = [];
  let isClosed = false;
  const listeners = new Map();
  const raw = new Map();
  const prints = new Map();
  const pending = new Set();
  const running = new Set();
  const queued = [];

  const checkBinding = (expected) => {
    if (isClosed || binding !== expected) fail('personal/changed');
  };

  const request = (args, expected) =>
    expected?.scope ? { ...args, expected } : args;

  const serial = (task, expected = binding) => {
    const run = () => {
      checkBinding(expected);
      return task(expected);
    };
    const next = tail.then(run, run);
    tail = next.catch(() => {});
    return next;
  };

  const mode = () => {
    const isOn = isEnabled() && api !== null && binding !== null;
    return isOn ? 'replica' : 'local';
  };

  const queuedFor = (entity) =>
    queued.flatMap((entry) => entry.ops.filter((op) => op.entity === entity));

  const stateOf = (id) => {
    const state = {};
    for (const entity of entitiesOf(id)) {
      if (mode() === 'local') {
        state[entity] = isEnabled() ? [] : local.items(entity);
      } else {
        state[entity] = applyQueued(raw.get(entity) ?? [], queuedFor(entity));
      }
    }
    return state;
  };

  const view = (id) => viewOf(id, stateOf(id));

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

  const queryAll = async (entity, expected) => {
    if (SINGLETONS.has(entity)) {
      checkBinding(expected);
      const target = targetOf(entity, SETTINGS_KEY);
      const args = { entity, target };
      const page = await api.query(request(args, expected));
      checkBinding(expected);
      return page.items;
    }
    const items = [];
    let after;
    do {
      checkBinding(expected);
      const args = { entity, limit: LIMIT, after };
      const page = await api.query(request(args, expected));
      checkBinding(expected);
      items.push(...page.items);
      after = page.next ?? undefined;
    } while (after !== undefined);
    return items;
  };

  const load = async (id, expected = binding) => {
    for (const entity of entitiesOf(id)) {
      const items = await queryAll(entity, expected);
      checkBinding(expected);
      raw.set(entity, items);
    }
  };

  const refresh = async (id) => {
    if (mode() === 'replica') await load(id);
    return notify(id);
  };

  const known = () => new Set([...listeners.keys(), ...prints.keys()]);

  const schedule = (id) => {
    if (isClosed) return;
    if (running.has(id)) return void pending.add(id);
    running.add(id);
    const expected = binding;
    refresh(id)
      .catch((error) => {
        if (!isClosed && binding === expected) report(error);
      })
      .then(() => {
        running.delete(id);
        if (!pending.delete(id) || isClosed) return;
        schedule(id);
      });
  };

  const read = (id) => {
    const isCold = mode() === 'replica' && !raw.has(entitiesOf(id)[0]);
    if (isCold) schedule(id);
    return view(id);
  };

  const onChanged = (event) => {
    if (event?.rebuilding) return;
    const entities = new Set(event?.entities ?? []);
    for (const id of known()) {
      if (
        event?.reset ||
        entitiesOf(id).some((entity) => entities.has(entity))
      ) {
        schedule(id);
      }
    }
  };

  const onState = (view) => {
    if (isClosed) return;
    const ready = view?.state === 'ready';
    if (!ready && binding === null) return;
    if (ready && binding !== null) {
      const sameScope = binding.scope === view.scope;
      if (sameScope && binding.deviceId === view.deviceId) return;
    }
    binding = ready ? { scope: view.scope, deviceId: view.deviceId } : null;
    raw.clear();
    queued.length = 0;
    for (const id of known()) {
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
    if (mode() === 'replica' && !raw.has(entitiesOf(id)[0])) schedule(id);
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

  const send = async (ops, expected) => {
    checkBinding(expected);
    if (ops.length > 0) {
      const payload = ops.length === 1 ? ops[0] : { batch: ops };
      await api.mutate(request(payload, expected));
    }
    checkBinding(expected);
  };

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
      if (!raw.has(entitiesOf(id)[0])) await load(id, expected);
      const ops = planOps(id, action, stateOf(id), ctx);
      checkOps(ops);
      await send(ops, expected);
      await load(id, expected);
      notify(id);
      return { mode: 'replica', ops };
    });

  const settle = async (id, entry, expected) => {
    try {
      await serial(async () => {
        try {
          await send(entry.ops, expected);
        } finally {
          if (!isClosed && binding === expected) await load(id, expected);
        }
      }, expected);
    } finally {
      const index = queued.indexOf(entry);
      if (index !== -1) queued.splice(index, 1);
      if (!isClosed && binding === expected) notify(id);
    }
  };

  const act = async (id, action) => {
    if (categoryOf(id) === null) fail('personal/category');
    const ctx = { device: deviceOf(), now: now() };
    const isFast = mode() === 'replica' && raw.has(entitiesOf(id)[0]);
    if (!isFast) return slowAct(id, action, ctx);
    const ops = planOps(id, action, stateOf(id), ctx);
    checkOps(ops);
    const expected = binding;
    const entry = { ops };
    queued.push(entry);
    notify(id);
    await settle(id, entry, expected);
    return { mode: 'replica', ops };
  };

  const reset = (id, kind) =>
    serial(async (expected) => {
      if (kind === 'local') return { ops: [] };
      if (kind !== 'synced') fail('personal/reset');
      if (mode() !== 'replica') fail('personal/unavailable');
      await load(id, expected);
      const ctx = { device: deviceOf(), now: now() };
      const ops = syncedResetOps(id, stateOf(id), ctx);
      checkOps(ops);
      await send(ops, expected);
      await load(id, expected);
      notify(id);
      return { ops };
    });

  const dispose = () => {
    isClosed = true;
    for (const off of offs) off();
    offs = [];
    listeners.clear();
    raw.clear();
    prints.clear();
    pending.clear();
    queued.length = 0;
  };

  return {
    mode,
    start,
    read,
    refresh,
    subscribe,
    listenerCount,
    act,
    actLocal,
    reset,
    dispose,
  };
};

export { createPersonalState };
