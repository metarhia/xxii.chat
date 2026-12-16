import { fail } from './canonical.js';
import { isAdmin } from './permissions.js';
import { isBlockedValue, marksOf } from './personal-merge.js';
import { resolveDraft } from './drafts-merge.js';

const MAX_FIELDS = 64;
const DEVICE = /^[0-9a-f]{64}$/;

const KINDS = new Map([
  ['b-', { kind: 'block', entity: 'blocked-contacts' }],
  ['u-', { kind: 'seen', entity: 'blocked-contacts' }],
  ['w-', { kind: 'read', entity: 'read-marks' }],
  ['d-', { kind: 'draft', entity: 'drafts' }],
]);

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

const viewOf = (kind, value) => {
  if (kind === 'block' || kind === 'seen') return isBlockedValue(value);
  if (kind === 'draft') return JSON.stringify(resolveDraft(value));
  return null;
};

const isDominated = (state, value, name) => {
  const mine = marksOf(value).find((mark) => `w-${mark.device}` === name);
  if (mine === undefined) return true;
  return marksOf(value).some((mark) => {
    if (mark.device === mine.device) return false;
    if (!state.devices.has(mark.device)) return false;
    return mark.t >= mine.t && mark.at >= mine.at;
  });
};

const verdictOf = (state, item, work, name, info) => {
  if (!state.revoked.has(info.device)) return 'unknown-device';
  if (info.kind === 'read') {
    return isDominated(state, work, name) ? null : 'not-dominated';
  }
  const before = viewOf(info.kind, item.value);
  const after = viewOf(info.kind, without(work, name));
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
    if (state.devices.has(info.device)) continue;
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
  const { state, actor, items, mutable = true } = options;
  if (!isAdmin(state, actor)) fail('gc/admin-only');
  if (mutable !== true) fail('gc/conflict');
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

const checkRetire = (options) => {
  const { entity, fields, state, sender } = options;
  if (!isAdmin(state, sender)) return false;
  const names = Object.keys(fields);
  if (names.length === 0 || names.length > MAX_FIELDS) return false;
  return names.every((name) => {
    const info = fieldKind(entity, name);
    if (info === null || fields[name] !== null) return false;
    return state.revoked.has(info.device) && !state.devices.has(info.device);
  });
};

const isRetireOp = (fields) =>
  Object.values(fields).some((value) => value === null);

export { MAX_FIELDS, fieldKind, planRetire, checkRetire, isRetireOp };
