import { t } from './locale.js';

const SAVED = 'saved-messages';
const FOLLOWED = 'followed-threads';

let hub = null;
let isActive = () => false;
let blockedPeers = new Set();
let blockedScope = '';
const savedOf = (item) => {
  const { chat, id, nick, text } = item;
  return chat === undefined ? { text } : { chat, id, nick, text };
};

const clip = (value, max) =>
  typeof value === 'string' ? value.slice(0, max) : undefined;

const fieldsOf = (item) => {
  const fields = { text: clip(item.text, 4096) ?? '' };
  const named = { chat: 128, id: 128, nick: 64 };
  for (const name of Object.keys(named)) {
    const value = clip(item[name], named[name]);
    if (value !== undefined) fields[name] = value;
  }
  return fields;
};

const pagedOf = (id) => ({
  has: (key) => isActive() && hub.lookup(id, key)?.on === true,
  find: async (key) => isActive() && (await hub.find(id, key))?.on === true,
  more: async () => isActive() && hub.more(id),
  hasMore: () => isActive() && hub.hasMore(id),
  watch: (listener) => hub.subscribe(id, listener),
});

const saved = pagedOf(SAVED);
const followed = pagedOf(FOLLOWED);

const readSaved = () => {
  if (!isActive()) return new Map();
  const list = hub.read(SAVED);
  return new Map(list.map((item) => [item.key, savedOf(item)]));
};

const writeSaved = (key, item) => {
  if (!isActive()) return false;
  if (item === null) return hub.write(SAVED, { type: 'remove', key });
  const fields = { ...fieldsOf(item), at: Date.now() };
  return hub.write(SAVED, { type: 'put', key, fields });
};

const readFollowed = () => {
  if (!isActive()) return new Map();
  const list = hub.read(FOLLOWED);
  return new Map(list.map((item) => [item.key, item.at ?? 0]));
};

const writeFollowed = (key, at) => {
  if (!isActive()) return false;
  if (at === null) return hub.write(FOLLOWED, { type: 'remove', key });
  return hub.write(FOLLOWED, { type: 'put', key, fields: { at } });
};

const isBlocked = (peer) =>
  isActive() && blockedScope === hub.scope() && blockedPeers.has(peer);

const setBlocked = (peer, blocked) => {
  const action = { type: 'block', key: peer, blocked };
  if (!isActive() || !hub.write('blocked-contacts', action)) {
    const error = new Error(t('error.collections.blocked'));
    error.code = 'error.collections.blocked';
    throw error;
  }
};

const connectCollections = (target, canUse, onChange) => {
  hub = target;
  isActive = canUse;
  hub.subscribe('blocked-contacts', (peers) => {
    blockedPeers = new Set(peers);
    blockedScope = hub.scope();
    onChange();
  });
};

export { saved, followed, readSaved, writeSaved, readFollowed, writeFollowed };
export { isBlocked, setBlocked, connectCollections };
