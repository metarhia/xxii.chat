import { fail } from './canonical.js';
import { chatOf, readStored } from './chat-entry.js';
import { isUserId, randomId } from './ids.js';

const MAX_AUTHORS = 64;
const MAX_CHATS = 256;

const viewOf = ({ userId, picture, op }) => ({ userId, picture, op });

const checkAuthors = (authors) => {
  const isList = Array.isArray(authors) && authors.length <= MAX_AUTHORS;
  if (!isList || !authors.every(isUserId)) fail('chat/invalid');
};

// Pictures of the authors of a list, each by the newest `profile` entry
// of its account there: asked from the node's rows, verified against its
// head, and learned from entries as they come. The own one is written
// right after an own message when the list lacks it or holds another one
const createChatProfiles = (options) => {
  const { session, broadcast, isOnline, quietly } = options;
  const { fetchFound, verifiedAt, openBody, files } = options;
  const { readState, ownProfile = async () => null } = options;

  const cacheOf = (current, chat) => {
    const found = current.profiles.get(chat);
    if (found !== undefined) return found;
    if (current.profiles.size >= MAX_CHATS) {
      current.profiles.delete(current.profiles.keys().next().value);
    }
    const made = { items: new Map(), asked: new Set() };
    current.profiles.set(chat, made);
    return made;
  };

  const note = (cache, item) => {
    const known = cache.items.get(item.userId);
    if (known && !item.direct && known.seq >= item.seq) return false;
    if (known?.op === item.op && known.deleted === item.deleted) return false;
    cache.items.set(item.userId, item);
    return true;
  };

  const openAt = async (current, chat, userId, seq) => {
    const parsed = await verifiedAt(current, chat, seq);
    const header = parsed?.header ?? null;
    if (header?.type !== 'profile' || header.userId !== userId) return null;
    const body = await openBody(current, chat, parsed, new Set(), seq);
    if (body === null) return null;
    const { opId, seen } = header;
    const item = { userId, picture: body.picture, op: opId, seq };
    if (!chat.startsWith('direct:')) return item;
    const best = await current.order.profile(chat, userId, { opId, seen, seq });
    if (opId !== best.opId) return null;
    const state = await readState(chat, opId);
    const deleted = Boolean(state?.deleted);
    if (deleted) item.picture = null;
    return { ...item, direct: true, deleted };
  };

  // Only the entry at the position the row names counts: the skip paths
  // may pass older ones
  const ask = async (current, chat, users) => {
    const args = { chat, users };
    const reply = await fetchFound(current, chat, 'authors', args);
    const cache = cacheOf(current, chat);
    for (const { userId, seq } of reply.profiles) {
      if (!users.includes(userId)) continue;
      const item = await openAt(current, chat, userId, seq);
      if (item !== null) note(cache, item);
    }
    const left = reply.left.filter((userId) => users.includes(userId));
    for (const userId of users) {
      if (!left.includes(userId)) cache.asked.add(userId);
    }
    return left;
  };

  const askAll = async (current, chat, authors) => {
    const cache = cacheOf(current, chat);
    let users = authors.filter((userId) => !cache.asked.has(userId));
    while (users.length > 0 && isOnline()) {
      const left = await ask(current, chat, users);
      if (left.length === users.length) return;
      users = left;
    }
  };

  const list = async (args) => {
    const current = session();
    const { chat, authors } = args ?? {};
    chatOf(chat);
    checkAuthors(authors);
    if (current.storageOnly) return { items: [] };
    const cache = cacheOf(current, chat);
    const { items } = cache;
    if (chat.startsWith('direct:')) {
      for (const userId of authors) {
        if (items.has(userId)) continue;
        const known = await current.order.profile(chat, userId);
        if (!known) continue;
        const item = await openAt(current, chat, userId, known.seq);
        if (item) note(cache, item);
      }
    }
    await quietly(askAll(current, chat, [...new Set(authors)]));
    const found = authors.map((userId) => items.get(userId));
    return { items: found.filter(Boolean).map(viewOf) };
  };

  const learn = async (current, chat, entries) => {
    const cache = cacheOf(current, chat);
    const changed = new Map();
    for (const entry of entries) {
      if (entry.erased) continue;
      const { userId, target, type } = readStored(entry).entry.header;
      let { seq } = entry;
      if (type !== 'profile') {
        if (!chat.startsWith('direct:')) continue;
        if (type !== 'delete' && type !== 'restore') continue;
        const known = await current.order.profile(chat, userId);
        if (known?.opId !== target) continue;
        seq = known.seq;
      }
      const item = await openAt(current, chat, userId, seq);
      if (item !== null && note(cache, item)) changed.set(userId, viewOf(item));
    }
    if (changed.size === 0) return;
    broadcast('chat/profiles', { chat, items: [...changed.values()] });
  };

  const isWaiting = (current, chat) =>
    current.outbox
      .list(chat)
      .some((item) => item.type === 'profile' && item.state === 'pending');

  // The own picture as the list should show it: the copy of the personal
  // one has the same blob in a sealed list and its opened one otherwise
  const isCurrent = async (chat, shown, own) => {
    const picture = shown?.picture ?? null;
    if (own.file === null) return picture === null;
    if (picture === null) return false;
    const blob = await files.blobOf(chat, { ...own.file, from: own.from });
    return picture.blob === blob;
  };

  const write = async (current, chat, own) => {
    const source = own.file === null ? null : { ...own.file, from: own.from };
    const held = source === null ? [] : [await files.copy(chat, source)];
    const opId = randomId();
    const body = { picture: own.file };
    const { deviceId } = current;
    const item = { opId, chat, type: 'profile', body, files: held, deviceId };
    if (held.length > 0) await files.claim(chat, opId, held);
    try {
      await current.outbox.add({ ...item, auto: true });
    } catch (error) {
      if (held.length > 0) await files.release(chat, opId, held);
      throw error;
    }
    cacheOf(current, chat).asked.delete(current.userId);
  };

  const ensure = async (current, chat) => {
    if (current.profiling.has(chat) || isWaiting(current, chat)) return;
    current.profiling.add(chat);
    try {
      const own = await ownProfile();
      if (own === null) return;
      await askAll(current, chat, [current.userId]);
      const cache = cacheOf(current, chat);
      if (!cache.asked.has(current.userId)) return;
      const shown = cache.items.get(current.userId);
      const isSame = await isCurrent(chat, shown, own);
      if (!isSame && !isWaiting(current, chat)) await write(current, chat, own);
    } finally {
      current.profiling.delete(chat);
    }
  };

  // Right after an own message went to the outbox, never before it
  const afterOwn = (current, chat) => {
    quietly(ensure(current, chat));
  };

  const forget = (current, chat) => {
    current.profiles.delete(chat);
  };

  return { list, learn, afterOwn, forget };
};

export { createChatProfiles };
