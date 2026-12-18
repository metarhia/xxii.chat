import { targetOf, SETTINGS_KEY } from './personal-merge.js';
import { portableFields } from './personal-registry.js';

const portableOf = (entity, values) => {
  const result = {};
  for (const name of portableFields(entity)) {
    if (values?.[name] !== undefined) result[name] = values[name];
  }
  return result;
};

const itemOfSettings = (entity, values, key = SETTINGS_KEY) => ({
  id: targetOf(entity, key),
  value: portableOf(entity, values),
});

const applyQueued = (items, ops) => {
  if (ops.length === 0) return items;
  const result = items.slice();
  const index = new Map(result.map((item, i) => [item.id, i]));
  for (const { target, fields, gone } of ops) {
    const at = index.get(target);
    if (gone === true) {
      if (at !== undefined) result[at] = { id: target, value: null };
    } else if (at === undefined) {
      index.set(target, result.length);
      result.push({ id: target, value: { ...fields } });
    } else {
      const value = { ...result[at].value, ...fields };
      result[at] = { id: target, value };
    }
  }
  return result;
};

export { applyQueued, itemOfSettings };
