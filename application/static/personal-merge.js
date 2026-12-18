import { MAX_TARGET, categoryOf, portableFields } from './personal-registry.js';
import { checkValue, defaultsOf } from './personal-registry.js';
import { isPaged, newestOf } from './personal-registry.js';

const SAFE = /^[\w.:/@=+-]+$/;
const LATER = 'later';
const LATER_NAME = 'Watch Later';
const MAX_HISTORY = 100;
const SETTINGS_KEY = 'main';

const RELATED = {
  'video-playlists': ['video-playlists', 'playlist-items'],
  'playlist-items': ['video-playlists', 'playlist-items'],
};

const entitiesOf = (id) => RELATED[id] ?? [id];

const hashText = (value) => {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ value.length;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    a = Math.imul(a ^ code, 0x01000193) >>> 0;
    b = Math.imul(b + code + (a & 0xff), 0x85ebca6b) >>> 0;
  }
  return a.toString(16).padStart(8, '0') + b.toString(16).padStart(8, '0');
};

const targetOf = (entity, key) => {
  const target = `${entity}:${key}`;
  const isPlain = typeof key === 'string' && SAFE.test(key);
  const isFit = isPlain && target.length <= MAX_TARGET && key[0] !== '~';
  return isFit ? target : `${entity}:~${hashText(`${key}`)}`;
};

const keyOfItem = (entity, item) => {
  const { id, value } = item;
  if (typeof value?.key === 'string') return value.key;
  return id.slice(entity.length + 1);
};

const objectOf = (value) =>
  typeof value === 'object' && value !== null ? value : {};

const op = (entity, key, fields) => ({
  entity,
  target: targetOf(entity, key),
  fields,
});

const compareText = (a, b) => {
  if (a === b) return 0;
  return a < b ? -1 : 1;
};

const comparePlaced = (a, b) => a.pos - b.pos || compareText(a.id, b.id);

const setEntries = (entity, items) => {
  const list = [];
  for (const item of items) {
    const value = objectOf(item.value);
    if (value.on !== true) continue;
    const entry = { ...value, key: keyOfItem(entity, item) };
    delete entry.on;
    list.push(entry);
  }
  return list;
};

const viewSet = (entity, items = []) =>
  setEntries(entity, items).sort((a, b) => compareText(a.key, b.key));

const putOps = (entity, key, fields = {}) => [
  op(entity, key, { ...fields, on: true, key }),
];

const removeOps = (entity, key) => [
  { entity, target: targetOf(entity, key), gone: true },
];

const countsOf = (value, prefix) => {
  const result = {};
  for (const name of Object.keys(objectOf(value))) {
    if (!name.startsWith(prefix)) continue;
    const count = value[name];
    if (Number.isSafeInteger(count)) result[name.slice(prefix.length)] = count;
  }
  return result;
};

const seenOf = (value) => {
  const seen = {};
  for (const name of Object.keys(objectOf(value))) {
    if (!name.startsWith('u-')) continue;
    const map = objectOf(value[name]);
    for (const device of Object.keys(map)) {
      seen[device] = Math.max(seen[device] ?? 0, map[device]);
    }
  }
  return seen;
};

const isBlockedValue = (value) => {
  const blocks = countsOf(value, 'b-');
  const seen = seenOf(value);
  return Object.keys(blocks).some(
    (device) => blocks[device] > (seen[device] ?? 0),
  );
};

const viewBlocked = (entity, items = []) => {
  const keys = [];
  for (const item of items) {
    if (isBlockedValue(item.value)) keys.push(keyOfItem(entity, item));
  }
  return keys.sort(compareText);
};

const blockOps = (entity, key, value, device, blocked) => {
  if (isBlockedValue(value) === blocked) return [];
  if (blocked) {
    const own = countsOf(value, 'b-')[device] ?? 0;
    return [op(entity, key, { [`b-${device}`]: own + 1, key })];
  }
  const seen = { ...objectOf(value)[`u-${device}`] };
  const blocks = countsOf(value, 'b-');
  for (const name of Object.keys(blocks)) {
    seen[name] = Math.max(seen[name] ?? 0, blocks[name]);
  }
  return [op(entity, key, { [`u-${device}`]: seen, key })];
};

const between = (before, after) => {
  if (before === undefined && after === undefined) return 1;
  if (before === undefined) return after - 1;
  if (after === undefined) return before + 1;
  const middle = (before + after) / 2;
  return middle > before && middle < after ? middle : null;
};

const placeOps = (sorted, id, index) => {
  const rest = sorted.filter((entry) => entry.id !== id);
  const at = Math.max(0, Math.min(index, rest.length));
  const pos = between(rest[at - 1]?.pos, rest[at]?.pos);
  if (pos !== null) return [{ id, pos }];
  const order = [...rest.slice(0, at), { id }, ...rest.slice(at)];
  return order.map((entry, i) => ({ id: entry.id, pos: i + 1 }));
};

const lastPos = (sorted) => sorted[sorted.length - 1]?.pos;

const viewPins = (entity, items = []) => {
  const pins = [];
  for (const item of items) {
    const value = objectOf(item.value);
    const isPin = value.on === true && Number.isFinite(value.order);
    if (isPin) {
      const key = keyOfItem(entity, item);
      pins.push({ id: key, key, pos: value.order });
    }
  }
  return pins.sort(comparePlaced).map(({ key, pos }) => ({ key, order: pos }));
};

const pinsOf = (entity, items) =>
  viewPins(entity, items).map(({ key, order }) => ({ id: key, pos: order }));

const pinOps = (entity, key, items, pinned) => {
  if (!pinned) return removeOps(entity, key);
  const order = (lastPos(pinsOf(entity, items)) ?? 0) + 1;
  return putOps(entity, key, { order });
};

const movePinOps = (entity, key, items, index) => {
  const moves = placeOps(pinsOf(entity, items), key, index);
  return moves.flatMap(({ id, pos }) => [op(entity, id, { order: pos })]);
};

const listIdOf = (name) => (name === LATER_NAME ? LATER : `n${hashText(name)}`);

const itemIdOf = (listId, vid) => `i${hashText(`${listId}\n${vid}`)}`;

const viewPlaylists = (lists = [], entries = []) => {
  const map = new Map();
  map.set(LATER, { id: LATER, name: LATER_NAME, at: 0, entries: [] });
  for (const item of lists) {
    const value = objectOf(item.value);
    const id = keyOfItem('video-playlists', item);
    if (id === LATER && value.on === false) continue;
    if (value.on === true || id === LATER) {
      const name = typeof value.name === 'string' ? value.name : LATER_NAME;
      map.set(id, { id, name, at: value.at ?? 0, entries: [] });
    }
  }
  for (const item of entries) {
    const value = objectOf(item.value);
    const entry = map.get(value.list);
    if (value.on !== true || entry === undefined) continue;
    const id = keyOfItem('playlist-items', item);
    entry.entries.push({
      id,
      vid: value.vid,
      video: value.video,
      pos: value.pos,
    });
  }
  const result = [...map.values()];
  for (const list of result) list.entries.sort(comparePlaced);
  const rank = (list) => (list.id === LATER ? 0 : 1);
  return result.sort(
    (a, b) => rank(a) - rank(b) || a.at - b.at || compareText(a.id, b.id),
  );
};

const listOps = (action, state, ctx) => {
  const { type, id = listIdOf(action.name ?? '') } = action;
  if (type === 'create') {
    return putOps('video-playlists', id, { name: action.name, at: ctx.now });
  }
  if (type === 'rename') {
    return putOps('video-playlists', id, { name: action.name });
  }
  return removeOps('video-playlists', id);
};

const entryOps = (action, state) => {
  const lists = viewPlaylists(
    state['video-playlists'],
    state['playlist-items'],
  );
  const list = lists.find((one) => one.id === action.list);
  if (list === undefined) return [];
  const { type } = action;
  const fields = { list: list.id };
  if (type === 'add') {
    const { video } = action;
    const id = itemIdOf(list.id, video.vid);
    if (list.entries.some((entry) => entry.id === id)) return [];
    const pos = (lastPos(list.entries) ?? 0) + 1;
    return putOps('playlist-items', id, {
      ...fields,
      vid: video.vid,
      video,
      pos,
    });
  }
  if (type === 'remove') return removeOps('playlist-items', action.id);
  const moves = placeOps(list.entries, action.id, action.index);
  const place = ({ id, pos }) =>
    putOps('playlist-items', id, { ...fields, pos });
  return moves.flatMap(place);
};

const viewHistory = (items = [], max = MAX_HISTORY) => {
  const list = [];
  for (const item of items) {
    const p = objectOf(objectOf(item.value).p);
    if (p.gone === false && checkValue('video-history', 'p', p)) list.push(p);
  }
  list.sort((a, b) => b.at - a.at || compareText(a.vid, b.vid));
  return list.slice(0, max);
};

const progressOps = (item, now) => {
  const { vid, href, name, time } = item;
  const p = { vid, href, name, time, at: now, gone: false };
  if (Object.hasOwn(item, 'duration')) p.duration = item.duration;
  return [op('video-history', vid, { p })];
};

const forgetOps = (item) => removeOps('video-history', item.vid);

// One draft of a chat, as left there last; the screens read no conflicts
const viewDrafts = (items = []) => {
  const result = new Map();
  for (const item of items) {
    const value = objectOf(item.value);
    const current = {
      text: value.text ?? '',
      mentions: value.mentions ?? [],
      files: value.files ?? [],
      seen: value.seen ?? 0,
      reply: '',
    };
    const key = keyOfItem('drafts', item);
    const isShown = current.text !== '' || current.files.length > 0;
    if (isShown) result.set(key, { current, conflicts: [] });
  }
  return result;
};

const draftOps = (action) => {
  const { type, key } = action;
  if (type === 'clear') return removeOps('drafts', key);
  const input = objectOf(action.input);
  const fields = {
    key,
    text: input.text ?? '',
    mentions: input.mentions ?? [],
    files: input.files ?? [],
    seen: input.seen ?? 0,
  };
  return [op('drafts', key, fields)];
};

const settingsOps = (id, values, key = SETTINGS_KEY) => {
  const fields = {};
  for (const name of portableFields(id)) {
    const value = values[name];
    const isValid = value !== undefined && checkValue(id, name, value);
    if (isValid) fields[name] = value;
  }
  return Object.keys(fields).length === 0 ? [] : [op(id, key, fields)];
};

const viewSettings = (id, items = [], key = SETTINGS_KEY) => {
  const settings = defaultsOf(id);
  const target = targetOf(id, key);
  const value = objectOf(items.find((item) => item.id === target)?.value);
  for (const name of portableFields(id)) {
    if (checkValue(id, name, value[name])) settings[name] = value[name];
  }
  if (id === 'profile' && value.operation) settings.operation = value.operation;
  return settings;
};

const viewVolumes = (items = []) => {
  const result = new Map();
  for (const item of items) {
    const value = objectOf(item.value).value;
    const isValid = checkValue('contact-volume', 'value', value);
    if (isValid) result.set(keyOfItem('contact-volume', item), value);
  }
  return result;
};

const newestFirst = (entity, items) =>
  items
    .map((item) => ({ item, rank: newestOf(entity, item.id, item.value) }))
    .sort((a, b) => compareText(a.rank, b.rank))
    .map(({ item }) => item);

const viewPage = (id, items = []) => {
  const kind = categoryOf(id).merge;
  if (kind === 'progress') return viewHistory(items);
  const sorted = newestFirst(id, items);
  if (kind === 'set') return setEntries(id, sorted);
  const found = sorted.filter((item) => item.value !== null);
  return found.map((item) => ({ ...item.value, key: keyOfItem(id, item) }));
};

const viewOf = (id, state) => {
  const one = categoryOf(id);
  const items = state[id];
  if (isPaged(id)) return viewPage(id, items);
  const kind = one?.merge;
  if (kind === 'set') return viewSet(id, items);
  if (kind === 'block') return viewBlocked(id, items);
  if (kind === 'pins') return viewPins(id, items);
  if (kind === 'progress') return viewHistory(items);
  if (kind === 'draft') return viewDrafts(items);
  if (kind === 'playlist' || kind === 'playlist-item') {
    return viewPlaylists(state['video-playlists'], state['playlist-items']);
  }
  if (id === 'contact-volume') return viewVolumes(items);
  return viewSettings(id, items);
};

const valueOf = (state, id, key) => {
  const target = targetOf(id, key);
  return state[id]?.find((item) => item.id === target)?.value;
};

const planOps = (id, action, state, ctx) => {
  const one = categoryOf(id);
  const { type, key } = action;
  const kind = one?.merge;
  if (kind === 'set' && type === 'put') return putOps(id, key, action.fields);
  if (kind === 'set' && type === 'remove') return removeOps(id, key);
  if (kind === 'block') {
    const value = valueOf(state, id, key);
    return blockOps(id, key, value, ctx.device, action.blocked);
  }
  if (kind === 'pins' && type === 'pin') {
    return pinOps(id, key, state[id], action.pinned);
  }
  if (kind === 'pins') return movePinOps(id, key, state[id], action.index);
  if (kind === 'playlist') return listOps(action, state, ctx);
  if (kind === 'playlist-item') return entryOps(action, state);
  if (kind === 'progress' && type === 'progress') {
    return progressOps(action.item, ctx.now);
  }
  if (kind === 'progress') return forgetOps(action.item);
  if (kind === 'draft') return draftOps(action);
  if (id === 'contact-volume') {
    return settingsOps(id, { value: action.value }, key);
  }
  return settingsOps(id, action.fields, key ?? SETTINGS_KEY);
};

export { LATER_NAME, SETTINGS_KEY, entitiesOf, targetOf, keyOfItem, viewSet };
export { putOps, removeOps, isBlockedValue, blockOps, between, placeOps };
export { listIdOf, forgetOps, settingsOps, viewOf, planOps };
