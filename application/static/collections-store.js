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

const readSaved = () => {
  if (!isActive()) return new Map();
  const list = hub.read('saved-messages').slice();
  list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return new Map(list.map((item) => [item.key, savedOf(item)]));
};

const writeSaved = (key, item) => {
  if (!isActive()) return false;
  if (item === null) {
    return hub.write('saved-messages', { type: 'remove', key });
  }
  const fields = { ...fieldsOf(item), at: Date.now() };
  return hub.write('saved-messages', { type: 'put', key, fields });
};

const readFollowed = () => {
  if (!isActive()) return new Map();
  const list = hub.read('followed-threads').slice();
  list.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
  return new Map(list.map((item) => [item.key, item.at ?? 0]));
};

const writeFollowed = (key, at) => {
  if (!isActive()) return false;
  if (at === null) {
    return hub.write('followed-threads', { type: 'remove', key });
  }
  const action = { type: 'put', key, fields: { at } };
  return hub.write('followed-threads', action);
};

const isBlocked = (peer) =>
  isActive() && blockedScope === hub.scope() && blockedPeers.has(peer);

const setBlocked = (peer, blocked) => {
  const action = { type: 'block', key: peer, blocked };
  if (!isActive() || !hub.write('blocked-contacts', action)) {
    throw new Error('Could not update blocked contacts.');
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

export { readSaved, writeSaved, readFollowed, writeFollowed };
export { isBlocked, setBlocked, connectCollections };
