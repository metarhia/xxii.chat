import { fail } from './canonical.js';
import { deviceOf } from './account-list.js';
import { isBlockedValue } from './personal-merge.js';

const MAX_FIELDS = 64;
const DEVICE = /^[0-9a-f]{64}$/;

const KINDS = new Map([
  ['b-', { kind: 'block', entity: 'blocked-contacts' }],
  ['u-', { kind: 'seen', entity: 'blocked-contacts' }],
]);

const isAdmin = (state, deviceId) => state.admin === deviceId;

const isPresent = (state, deviceId) => {
  const device = deviceOf(state, deviceId);
  return device !== null && device.removed === 0;
};

const isRemoved = (state, deviceId) => {
  const device = deviceOf(state, deviceId);
  return device !== null && device.removed !== 0;
};

const fieldKind = (entity, name) => {
  const rule = KINDS.get(name.slice(0, 2));
  if (rule === undefined || rule.entity !== entity) return null;
  const device = name.slice(2);
  if (!DEVICE.test(device)) return null;
  return { kind: rule.kind, device };
};

const without = (value, name) => {
  const copy = { ...value };
  delete copy[name];
  return copy;
};

const verdictOf = (state, item, work, name, info) => {
  if (!isRemoved(state, info.device)) return 'unknown-device';
  const before = isBlockedValue(item.value);
  const after = isBlockedValue(without(work, name));
  return before === after ? null : 'changes-view';
};

const planItem = (state, item) => {
  const { entity, target } = item;
  let work = { ...item.value };
  const retire = [];
  const kept = [];
  for (const name of Object.keys(item.value).sort()) {
    const info = fieldKind(entity, name);
    if (info === null || item.value[name] === null) continue;
    if (isPresent(state, info.device)) continue;
    const reason = verdictOf(state, item, work, name, info);
    if (reason !== null) {
      kept.push({ entity, target, field: name, reason });
      continue;
    }
    work = without(work, name);
    retire.push(name);
  }
  return { retire, kept };
};

const planRetire = (options) => {
  const { state, actor, items } = options;
  if (!isAdmin(state, actor)) fail('gc/admin-only');
  const ops = [];
  const kept = [];
  const sorted = items.toSorted((a, b) => {
    const x = `${a.entity}/${a.target}`;
    const y = `${b.entity}/${b.target}`;
    return x < y ? -1 : 1;
  });
  for (const item of sorted) {
    const plan = planItem(state, item);
    kept.push(...plan.kept);
    for (let i = 0; i < plan.retire.length; i += MAX_FIELDS) {
      const fields = {};
      for (const name of plan.retire.slice(i, i + MAX_FIELDS)) {
        fields[name] = null;
      }
      ops.push({ entity: item.entity, target: item.target, fields });
    }
  }
  return { ops, kept };
};

export { planRetire };
