import { isDeviceId, isRandomId } from './ids.js';
import { isHex } from './canonical.js';
import { putOps } from './personal-merge.js';

const ENTITY = 'checkpoint-sets';
const CHUNK = 128;
const MAX_PARTS = 1024;

const lineOf = (entry) => `${entry.deviceId}/${entry.opId}/${entry.digest}`;

const entryOf = (line) => {
  if (typeof line !== 'string') return null;
  const [deviceId, opId, digest, rest] = line.split('/');
  const isShape = isDeviceId(deviceId) && isRandomId(opId) && isHex(digest, 32);
  return isShape && rest === undefined ? { deviceId, opId, digest } : null;
};

const mutationsOf = (eventId, entries) => {
  const mutations = [];
  const total = Math.ceil(entries.length / CHUNK);
  for (let part = 0; part < total; part++) {
    const chunk = entries.slice(part * CHUNK, (part + 1) * CHUNK);
    const leaves = JSON.stringify(chunk.map(lineOf));
    const key = `${eventId}-${part}`;
    mutations.push(...putOps(ENTITY, key, { event: eventId, part, leaves }));
  }
  return mutations;
};

const parseLeaves = (text) => {
  try {
    const lines = JSON.parse(text);
    const list = Array.isArray(lines) ? lines.map(entryOf) : [null];
    return list.every((entry) => entry !== null) ? list : null;
  } catch {
    return null;
  }
};

const assemble = (values) => {
  const groups = new Map();
  for (const value of values) {
    if (value?.on !== true || typeof value.event !== 'string') continue;
    const group = groups.get(value.event) ?? [];
    group.push(value);
    groups.set(value.event, group);
  }
  const sets = new Map();
  for (const [eventId, group] of groups) {
    const parts = group.toSorted((a, b) => a.part - b.part);
    const isDense = parts.every((item, index) => item.part === index);
    if (!isDense) continue;
    const entries = [];
    for (const item of parts) {
      const list = parseLeaves(item.leaves);
      if (list === null) break;
      entries.push(...list);
    }
    sets.set(eventId, entries);
  }
  return sets;
};

const readValues = async (store) => {
  const values = [];
  let after;
  for (let page = 0; page < MAX_PARTS; page++) {
    const read = await store.query({ entity: ENTITY, limit: 256, after });
    for (const item of read.items) values.push(item.value);
    if (read.next === null) break;
    after = read.next;
  }
  return values;
};

export { ENTITY, CHUNK, mutationsOf, assemble, readValues };
