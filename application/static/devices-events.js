import { labelOf, presetLabel } from './devices-view.js';

const KEY = 'xxii:devices-seen';
const LIMIT = 20;

const snapshotOf = (membership) => {
  const devices = {};
  for (const device of membership.devices) {
    const { name, preset } = device;
    devices[device.deviceId] = { name, preset, perms: device.perms.join() };
  }
  const { userId, gen, admin, head } = membership;
  return { userId, gen, admin, head, devices, revoked: membership.revoked };
};

const nameOf = (snapshot, deviceId, labels) => {
  const entry = snapshot.devices[deviceId];
  if (entry === undefined) return `${deviceId.slice(0, 8)}`;
  return labelOf({ deviceId, name: entry.name }, labels);
};

const sameUser = (before, after) =>
  before !== null && before.userId === after.userId;

const diffSnapshots = (before, after, labels = {}) => {
  if (!sameUser(before, after)) return [];
  const events = [];
  const add = (type, deviceId, text) => events.push({ type, deviceId, text });
  if (after.gen > before.gen) {
    add('recovered', after.admin, 'The account was recovered');
  }
  for (const id of Object.keys(after.devices)) {
    const name = nameOf(after, id, labels);
    const old = before.devices[id];
    if (old === undefined) {
      add('admitted', id, `${name} was added`);
    } else if (old.perms !== after.devices[id].perms) {
      const role = presetLabel(after.devices[id].preset);
      add('permissions', id, `${name} now has the ${role} role`);
    }
  }
  const known = new Set(before.revoked);
  for (const id of after.revoked) {
    if (known.has(id)) continue;
    const name = nameOf(before, id, labels);
    add('revoked', id, `${name} was revoked`);
  }
  if (after.admin !== before.admin && after.gen === before.gen) {
    const name = nameOf(after, after.admin, labels);
    add('admin', after.admin, `${name} now manages the account`);
  }
  return events;
};

const readJson = (storage, key) => {
  try {
    const text = storage?.getItem(key);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
};

const writeJson = (storage, key, value) => {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    return;
  }
};

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const loadSeen = (storage) => {
  const found = readJson(storage, KEY);
  if (!isRecord(found)) return { snapshot: null, events: [] };
  const snapshot = isRecord(found.snapshot) ? found.snapshot : null;
  const events = Array.isArray(found.events) ? found.events : [];
  return { snapshot, events: events.filter(isRecord).slice(-LIMIT) };
};

const saveSeen = (storage, seen) => writeJson(storage, KEY, seen);

const advance = (seen, membership, at, labels) => {
  const snapshot = snapshotOf(membership);
  if (seen.snapshot !== null && seen.snapshot.head === snapshot.head) {
    return { seen, fresh: [] };
  }
  const fresh = diffSnapshots(seen.snapshot, snapshot, labels);
  const stamped = fresh.map((event) => ({ ...event, at }));
  const events = [...seen.events, ...stamped].slice(-LIMIT);
  return { seen: { snapshot, events }, fresh: stamped };
};

const dismissAll = (seen) => ({ ...seen, events: [] });

export { KEY, LIMIT, snapshotOf, diffSnapshots, loadSeen, saveSeen };
export { advance, dismissAll };
