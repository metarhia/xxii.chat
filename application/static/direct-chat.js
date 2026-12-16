import { Emitter } from './metautil.js';
import { EntityMap } from './entity-map.js';

const ENTITIES = [
  'message',
  'attachment',
  'reaction',
  'vote',
  'call',
  'recording',
];
const PAGE = 256;
const MAX_STATES = 256;
const UNAVAILABLE = [
  'direct/closed',
  'direct/unknown',
  'direct/changed',
  'direct/starting',
  'direct/off',
  'personal/rebuilding',
];

const unavailable = ({ code, message } = {}) =>
  UNAVAILABLE.includes(code) || UNAVAILABLE.includes(message);

const remember = (map, key, value) => {
  map.delete(key);
  map.set(key, value);
  if (map.size > MAX_STATES) map.delete(map.keys().next().value);
};

const createDirectChat = (options) => {
  const { api, report = () => {}, changed = () => {} } = options;
  const views = new Map();

  const open = ({ conversation, peer, expected }) => {
    const known = views.get(conversation);
    if (known) return known;
    const records = new EntityMap();
    const replica = Object.assign(new Emitter(), {
      get: (id) => records.get(id)?.value ?? null,
      keys: (entity) => records.keys(entity),
    });
    const view = {
      conversation,
      peer,
      expected,
      records,
      replica,
      delivery: new Map(),
      readSent: new Map(),
      busy: Promise.resolve(),
      loading: null,
      loaded: false,
      generation: 0,
    };
    views.set(conversation, view);
    return view;
  };

  const current = (view, generation) =>
    views.get(view.conversation) === view && view.generation === generation;

  const reset = (view) => {
    view.generation++;
    view.loaded = false;
    view.loading = null;
    view.records.clear();
    view.delivery.clear();
    view.readSent.clear();
  };

  const close = (view) => {
    if (views.get(view.conversation) !== view) return;
    views.delete(view.conversation);
    reset(view);
  };

  const apply = (view, items, origin) => {
    const deltas = [];
    for (const { entity, id, value } of items) {
      if (!ENTITIES.includes(entity)) continue;
      const known = view.records.get(id);
      const projected = entity === 'attachment' ? 'file' : entity;
      if (value === null || value === undefined) {
        if (!known) continue;
        view.records.delete(id);
        view.delivery.delete(id);
        view.readSent.delete(known.op);
        deltas.push({ entity: known.entity, target: id, data: {} });
        continue;
      }
      const { op, ...data } = value;
      if (known && known.entity !== projected) continue;
      view.records.set(id, { entity: projected, value: data, op });
      if (typeof op === 'string') {
        const before = view.delivery.get(id);
        if (before?.op !== op) remember(view.delivery, id, { op });
      }
      deltas.push({ entity: projected, target: id, data });
    }
    if (deltas.length > 0) {
      view.replica.emit('log', { deltas, origin }).catch(report);
    }
  };

  const refresh = async (view, generation = view.generation) => {
    if (!current(view, generation) || view.delivery.size === 0) return;
    const ids = [...view.delivery];
    const opIds = ids.map(([, { op }]) => op);
    const { conversation, expected } = view;
    const found = await api.delivery({ conversation, expected, opIds });
    if (!current(view, generation)) return;
    for (const [id, entry] of ids) {
      if (view.delivery.get(id) === entry) entry.state = found[entry.op];
    }
  };

  const load = (view) => {
    if (!current(view, view.generation)) return Promise.resolve(false);
    if (view.loaded) return Promise.resolve(true);
    if (view.loading) return view.loading;
    const { conversation, expected, generation } = view;
    const task = view.busy.then(async () => {
      try {
        for (const entity of ENTITIES) {
          let after;
          do {
            if (!current(view, generation)) return false;
            const page = await api.query({
              conversation,
              expected,
              entity,
              limit: PAGE,
              after,
            });
            if (!current(view, generation)) return false;
            apply(
              view,
              page.items.map((item) => ({ ...item, entity })),
              'sync',
            );
            after = page.next ?? undefined;
          } while (after !== undefined);
        }
        await refresh(view, generation);
        if (!current(view, generation)) return false;
        view.loaded = true;
        changed(view);
        return true;
      } catch (error) {
        if (current(view, generation) && !unavailable(error)) {
          throw error;
        }
        return false;
      } finally {
        if (current(view, generation)) view.loading = null;
      }
    });
    view.loading = task;
    view.busy = task.catch(() => {});
    return task;
  };

  const handle = (event) => {
    const view = views.get(event?.conversation);
    if (!view) return;
    if (event.reset) {
      reset(view);
      changed(view);
      if (!event.rebuilding) load(view).catch(report);
      return;
    }
    const { conversation, expected, generation } = view;
    const records = (event.records ?? []).filter(({ entity }) =>
      ENTITIES.includes(entity),
    );
    const entities = Map.groupBy(records, ({ entity }) => entity);
    view.busy = view.busy
      .then(async () => {
        for (const [entity, changes] of entities) {
          for (let at = 0; at < changes.length; at += PAGE) {
            if (!current(view, generation)) return;
            const targets = changes.slice(at, at + PAGE).map(({ id }) => id);
            const { items } = await api.query({
              conversation,
              expected,
              entity,
              targets,
            });
            if (!current(view, generation)) return;
            const values = new Map(items.map(({ id, value }) => [id, value]));
            const updates = targets.map((id) => ({
              entity,
              id,
              value: values.get(id),
            }));
            apply(view, updates, event.origin);
          }
        }
        await refresh(view, generation);
        if (current(view, generation)) changed(view);
      })
      .catch((error) => {
        if (current(view, generation) && !unavailable(error)) {
          report(error);
        }
      });
  };

  const markRead = async (conversation, ids) => {
    const view = views.get(conversation);
    if (!view) return 0;
    const { generation } = view;
    const available = ids
      .map((id) => view.records.get(id)?.op)
      .filter((op) => typeof op === 'string');
    const recent = [...new Set(available)].slice(-MAX_STATES);
    const opIds = recent.filter((op) => !view.readSent.has(op));
    if (opIds.length === 0) return 0;
    for (const op of opIds) remember(view.readSent, op, true);
    try {
      await api.read({ conversation, expected: view.expected, opIds });
    } catch (error) {
      if (!current(view, generation)) return 0;
      for (const op of opIds) view.readSent.delete(op);
      throw error;
    }
    return current(view, generation) ? opIds.length : 0;
  };

  return {
    open,
    close,
    load,
    handle,
    markRead,
    refresh,
    deliveryOf: (conversation, id) =>
      views.get(conversation)?.delivery.get(id)?.state,
  };
};

export { createDirectChat };
