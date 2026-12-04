import { assign } from './globalstorage.js';
import { sha256Hex } from './hash.js';

const TARGET = 'xxiiTarget';
const PAGE = 32;
const TARGET_LIMIT = 128;
const BLOCKS = 'blocked-contacts';
const encoder = new TextEncoder();

const recordKey = (parts) => sha256Hex(encoder.encode(JSON.stringify(parts)));

const payload = (view) => {
  const fields = view?.data;
  if (!fields || !Object.hasOwn(fields, TARGET)) return null;
  const { [TARGET]: target, ...value } = fields;
  if (typeof target !== 'string') return null;
  return { id: target, value };
};

const namespaceOf = async (userId, scope) =>
  `protected:${await recordKey([userId, scope])}`;

const findRecord = async (replica, namespace, target) => {
  const key = await recordKey([namespace, target]);
  const view = await replica.read(key);
  return view?.scope === namespace ? payload(view) : null;
};

const readProtectedValue = async (replica, userId, scope, target) => {
  const namespace = await namespaceOf(userId, scope);
  return (await findRecord(replica, namespace, target))?.value ?? null;
};

const createProtectedRecords = async (replica, userId, scope) => {
  await replica.open();
  const namespace = await namespaceOf(userId, scope);
  const keyOf = (target) => recordKey([namespace, target]);
  const blocked = new Map();

  const query = async (entity, after, limit) => {
    const filters =
      after === undefined
        ? [{ field: TARGET, op: 'exists', value: true }]
        : [{ field: TARGET, op: 'gt', value: after }];
    const sort = { field: TARGET, order: 'asc' };
    const { records, nextOffset } = await replica.query({
      entity,
      scope: namespace,
      limit,
      filters,
      sort,
    });
    const items = records.map(payload).filter(Boolean);
    const last = records.at(-1)?.data?.[TARGET] ?? null;
    const next = nextOffset === null ? null : last;
    return { items, next };
  };

  const join = async (deltas) => {
    const affected = new Map();
    for (let at = 0; at < deltas.length; at += PAGE) {
      const batch = deltas.slice(at, at + PAGE);
      const commands = [];
      const targets = new Map();
      for (const { entity, target, data } of batch) {
        if (
          typeof target !== 'string' ||
          !target ||
          target.length > TARGET_LIMIT
        ) {
          throw new TypeError('Invalid protected record target');
        }
        if (Object.hasOwn(data, TARGET)) {
          throw new TypeError('Reserved protected record field');
        }
        const id = await keyOf(target);
        const tag = assign({ [TARGET]: target }, { time: 0, replica: 'xxii' });
        commands.push({
          id,
          entity,
          scope: namespace,
          op: 'join',
          delta: { ...data, ...tag },
          sync: true,
        });
        targets.set(id, { entity, target });
      }
      const changes = await replica.mutate(commands);
      for (const view of changes) {
        const change = targets.get(view.id);
        affected.set(view.id, change);
        if (change.entity === BLOCKS) {
          blocked.set(change.target, payload(view)?.value ?? null);
        }
      }
    }
    return [...affected.values()];
  };

  const reset = async () => {
    blocked.clear();
    const filters = [{ field: TARGET, op: 'exists', value: true }];
    for (;;) {
      const { records } = await replica.query({
        scope: namespace,
        filters,
        limit: PAGE,
      });
      if (records.length === 0) return;
      await replica.mutate(
        records.map(({ id, entity }) => ({
          id,
          entity,
          scope: namespace,
          op: 'reset-state',
          sync: false,
        })),
      );
    }
  };

  if (scope.startsWith('personal:')) {
    let after;
    for (;;) {
      const { items, next } = await query(BLOCKS, after, PAGE);
      for (const { id, value } of items) blocked.set(id, value);
      if (next === null) break;
      after = next;
    }
  }

  return {
    id: replica.id,
    clock: () => replica.clock,
    get: async (target) =>
      (await findRecord(replica, namespace, target))?.value ?? null,
    cachedBlock: (target) => blocked.get(target) ?? null,
    query,
    join,
    reset,
  };
};

export { createProtectedRecords, readProtectedValue };
