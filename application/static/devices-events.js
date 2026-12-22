import { labelOf } from './devices-view.js';
import { plain, t } from './locale.js';
import { isHashObject } from './metautil.js';
import { readJson, writeJson } from './view.js';

const KEY = 'xxii:devices-seen';
const LIMIT = 20;

const snapshotOf = (membership) => {
  const devices = {};
  for (const { deviceId, name, kind } of membership.devices) {
    devices[deviceId] = { name, kind };
  }
  const { userId, admin, head, removed } = membership;
  return { userId, admin, head, devices, removed };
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
  const isKnown = (id) => Object.hasOwn(before.devices, id);
  const isRecovered = after.admin !== before.admin && !isKnown(after.admin);
  if (isRecovered) {
    add('recovered', after.admin, t('account.event.recovered'));
  }
  for (const id of Object.keys(after.devices)) {
    if (isKnown(id) || id === after.admin) continue;
    add(
      'added',
      id,
      plain('account.event.added', { name: nameOf(after, id, labels) }),
    );
  }
  const known = new Set(before.removed);
  for (const id of after.removed) {
    if (known.has(id)) continue;
    add(
      'removed',
      id,
      plain('account.event.removed', { name: nameOf(before, id, labels) }),
    );
  }
  if (after.admin !== before.admin && !isRecovered) {
    const name = nameOf(after, after.admin, labels);
    add('admin', after.admin, plain('account.event.admin', { name }));
  }
  return events;
};

const loadSeen = (storage) => {
  const found = readJson(storage, KEY);
  if (!isHashObject(found)) return { snapshot: null, events: [] };
  const snapshot = isHashObject(found.snapshot) ? found.snapshot : null;
  const events = Array.isArray(found.events) ? found.events : [];
  return { snapshot, events: events.filter(isHashObject).slice(-LIMIT) };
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

export { snapshotOf, diffSnapshots, loadSeen, saveSeen, advance, dismissAll };
