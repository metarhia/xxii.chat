import { isCount, isPlainObject } from './canonical.js';
import { isRostered, readEntry } from './chat-entry.js';
import { conversationIdOf, isDeviceId, isRandomId, isUserId } from './ids.js';
import { LINK_LIMIT, SYNC_TEXT_MAX, mayRead, meshScope } from './mesh-rules.js';

const OFFER_MS = 2000;
const MAX_PEERS = LINK_LIMIT;
const FRAME_BYTES = 393216;
const ACK_MAX = 2048;
const PER_CHAT = 64;
const PER_DEVICE = 256;
const DEVICE_BYTES = 4194304;
const RATE = 120;
const WINDOW = 60000;
const REACH_MS = 60000;
const REACH_CHATS = 8;
const REACHED = ['group', 'direct'];
const LEADERS = ['owner', 'admin'];
const TIMERS = {
  set: (task, delay) => setTimeout(task, delay),
  clear: (id) => clearTimeout(id),
};

const sizeOf = (text) => JSON.stringify(text).length;

const isText = (value) => typeof value === 'string';

const isPair = (item) =>
  isPlainObject(item) &&
  isText(item.entry) &&
  (item.keys === null || isText(item.keys));

const isOffer = (frame) =>
  isCount(frame.round) &&
  Array.isArray(frame.items) &&
  frame.items.every(isPair);

const pairSize = (item) => sizeOf(item.entry) + sizeOf(item.keys ?? '');

const isAck = (ops) =>
  Array.isArray(ops) &&
  ops.length > 0 &&
  ops.length <= PER_CHAT &&
  ops.every(isRandomId);

const isDirect = (item) => item.chat.startsWith('direct:');

// Readers only leave a group, its owners and admins name it
const mayWrite = (chat, type, member) => {
  if (!isRostered(chat) || type === 'members') return true;
  const role = member?.role ?? 'reader';
  if (role === 'reader') return false;
  return type !== 'about' || LEADERS.includes(role);
};

// The oldest first, within the bounds per chat and per device
const bounded = () => {
  const counts = new Map();
  let total = 0;
  let bytes = 0;
  return (chat, size) => {
    const count = counts.get(chat) ?? 0;
    const isFull =
      total >= PER_DEVICE || count >= PER_CHAT || bytes + size > DEVICE_BYTES;
    if (isFull) return false;
    counts.set(chat, count + 1);
    total++;
    bytes += size;
    return true;
  };
};

const createChatPeers = (options) => {
  const { local, peerDevice, isBlocked, lists, send } = options;
  const { reach = () => {}, online = () => false } = options;
  const { report = () => {}, now = Date.now, timers = TIMERS } = options;
  const sessions = new Map();
  const asked = new Map();
  let rounds = 0;
  let timer = null;
  let asking = null;
  let isClosed = false;

  const isLive = (session) =>
    !isClosed &&
    sessions.get(session.id) === session &&
    session.owner === local()?.deviceId;

  // The linked device as its account lists it now, with its kind;
  // `null` when refused
  const peerOf = async (session) => {
    if (!isLive(session)) return null;
    const isOwn = session.userId === local().userId;
    const peer = await peerDevice(session.userId, session.id);
    const blocked = isOwn ? false : await isBlocked(session.userId);
    if (blocked) return null;
    return isLive(session) ? peer : null;
  };

  // Roster records of one round, each read once
  const rosterOf = () => {
    const known = new Map();
    return async (chat, userId) => {
      const key = `${chat} ${userId}`;
      if (known.has(key)) return known.get(key);
      const isGroup = isRostered(chat);
      const member = isGroup ? await lists.member(chat, userId) : null;
      known.set(key, member);
      return member;
    };
  };

  // The own account, both accounts of a direct chat, members of a group
  const mayReach = async (peer, chat, roster) => {
    if (chat.startsWith('direct:') && peer.kind !== 'full') return false;
    const member = await roster(chat, peer.userId);
    return mayRead({ local: local(), peer, chat, member });
  };

  const transmit = (session, frame) => {
    if (!isLive(session)) return false;
    const me = local();
    const isOwn = me === null || session.userId === me.userId;
    const pair = isOwn ? '' : conversationIdOf(me.userId, session.userId);
    const tagged = isOwn ? frame : { s: `direct:${pair}`, ...frame };
    const text = JSON.stringify(tagged);
    if (text.length > SYNC_TEXT_MAX) return false;
    return send(session.id, text) !== false;
  };

  const failed = (error) => {
    if (typeof error?.code !== 'string') report(error);
  };

  const enqueue = (session, task) => {
    const done = session.queue.then(() => (isLive(session) ? task() : null));
    session.queue = done.catch(failed);
    return session.queue;
  };

  // A refused device and what it offered go; the mesh keeps the link
  const deny = (session) => {
    if (!isLive(session)) return;
    sessions.delete(session.id);
    const clear = () => {
      if (local()?.deviceId === session.owner) {
        return lists.keep(session.id, [], 'deny');
      }
      return null;
    };
    session.queue.then(clear).catch(failed);
  };

  const linked = async (session) => {
    const peer = await peerOf(session);
    if (peer === null) deny(session);
    return peer;
  };

  const remember = (session, item) => {
    if (!isDirect(item) || session.userId === local().userId) return;
    const { sentOps } = session;
    if (item.keys !== null) sentOps.add(JSON.parse(item.keys).opId);
    sentOps.add(item.opId);
    while (sentOps.size > PER_DEVICE) {
      sentOps.delete(sentOps.keys().next().value);
    }
  };

  const give = async (session, item) => {
    const peer = await linked(session);
    const { chat, text: entry, keys } = item;
    if (peer?.kind !== 'full') return;
    if (!mayRead({ local: local(), peer, chat })) return;
    if (item.cancel) {
      session.sentOps.delete(item.cancel);
      transmit(session, { t: 'direct', cancel: item.cancel });
      return;
    }
    const frame = { t: 'direct', entry, keys };
    if (pairSize(frame) > FRAME_BYTES) return;
    if (transmit(session, frame)) remember(session, item);
  };

  const direct = (item) => {
    if (!isDirect(item)) return;
    for (const peer of sessions.values()) {
      if (!mayRead({ local: local(), peer, chat: item.chat })) continue;
      enqueue(peer, () => give(peer, item));
    }
  };

  // A chat stops at its first entry that does not fit: the order holds
  const offersFor = async (peer) => {
    const roster = rosterOf();
    const fits = bounded();
    const stopped = new Set();
    const found = [];
    for (const item of await lists.offers()) {
      const pair = { entry: item.text, keys: item.keys };
      const size = pairSize(pair);
      if (stopped.has(item.chat)) continue;
      const isReached = await mayReach(peer, item.chat, roster);
      if (!isReached) continue;
      const isFit = size <= FRAME_BYTES && fits(item.chat, size);
      if (isFit) found.push({ ...item, pair, size });
      else stopped.add(item.chat);
    }
    return found;
  };

  // The frames of one round; the last one says the offer is whole
  const offer = async (session) => {
    if (local() === null) return;
    const peer = await linked(session);
    if (peer === null) return;
    const found = await offersFor(peer);
    const mark = found.map((item) => `${item.opId}.${item.shared}`).join();
    if (mark === session.sent) return;
    const allowed = await linked(session);
    if (!allowed) return;
    const round = ++rounds;
    let items = [];
    let bytes = 0;
    for (const item of found) {
      if (bytes + item.size > FRAME_BYTES) {
        if (!transmit(session, { t: 'offer', round, items })) return;
        items = [];
        bytes = 0;
      }
      items.push(item.pair);
      bytes += item.size;
    }
    const isSent = transmit(session, { t: 'offer', round, items, last: true });
    if (!isSent) return;
    session.sent = mark;
    for (const item of found) remember(session, item);
  };

  // Only from its author's device, checked like an entry of the node: the
  // signature of a present full device, the author and this account in the
  // chat, the author's role. A text verified in the last round is not
  // verified again
  const checkedText = async (session, peer, roster, text) => {
    const parsed = readEntry(text);
    const { scope: chat, opId, type, target, key } = parsed.header;
    const { userId, deviceId } = parsed.header;
    const isAuthor = deviceId === session.id && userId === session.userId;
    const isReached = isAuthor ? await mayReach(peer, chat, roster) : false;
    if (!isReached || type === 'members') return null;
    const own = await roster(chat, local().userId);
    if (isRostered(chat) && own === null) return null;
    if (!mayWrite(chat, type, await roster(chat, userId))) return null;
    if (session.kept.get(opId) !== text) await lists.verify(parsed);
    const item = { chat, opId, type, target, userId, text };
    return { item, key, given: parsed.body?.commit ?? '' };
  };

  // An entry, after the waiting `keys` entry that gives its key, if any
  const checked = async (session, peer, roster, pair) => {
    const entry = await checkedText(session, peer, roster, pair.entry);
    if (entry === null || entry.item.type === 'keys') return [];
    if (pair.keys === null) return [entry.item];
    const keys = await checkedText(session, peer, roster, pair.keys);
    const isNamed =
      keys?.item.type === 'keys' &&
      keys.item.chat === entry.item.chat &&
      keys.given === entry.key;
    return isNamed ? [keys.item, entry.item] : [];
  };

  const checkAll = async (session, peer, pairs) => {
    const roster = rosterOf();
    const fits = bounded();
    const kept = new Map();
    for (const pair of pairs) {
      const found = checked(session, peer, roster, pair);
      for (const item of await found.catch(() => [])) {
        const isNew = !kept.has(item.opId);
        if (isNew && fits(item.chat, sizeOf(item.text))) {
          kept.set(item.opId, item);
        }
      }
    }
    const items = [...kept.values()];
    session.kept = new Map(items.map((item) => [item.opId, item.text]));
    return items;
  };

  const receive = async (session, pairs, mode) => {
    const peer = await linked(session);
    if (peer === null) return;
    const items = await checkAll(session, peer, pairs);
    if (mode === 'direct' && !items.some(isDirect)) return;
    const allowed = await linked(session);
    if (!allowed) return;
    const kept = await lists.keep(session.id, items, mode);
    const ids = new Set(items.filter(isDirect).map((item) => item.opId));
    const ops = kept.filter((id) => ids.has(id));
    if (ops.length === 0) return;
    const present = await linked(session);
    if (!present) return;
    for (let i = 0; i < ops.length; i += PER_CHAT) {
      transmit(session, { t: 'ack', ops: ops.slice(i, i + PER_CHAT) });
    }
  };

  const acknowledge = async (session, ops) => {
    const known = ops.filter((id) => session.sentOps.delete(id));
    if (known.length === 0) return;
    const peer = await linked(session);
    if (peer?.kind !== 'full') return;
    const pair = conversationIdOf(local().userId, peer.userId);
    await lists.delivered(`direct:${pair}`, known);
  };

  const take = async (session, frame) => {
    const isSame = session.taking?.round === frame.round;
    const fresh = { round: frame.round, items: [], bytes: 0 };
    const taking = isSame ? session.taking : fresh;
    session.taking = taking;
    for (const pair of frame.items) {
      const bytes = taking.bytes + pairSize(pair);
      if (taking.items.length >= PER_DEVICE || bytes > DEVICE_BYTES) break;
      taking.items.push(pair);
      taking.bytes = bytes;
    }
    if (frame.last !== true || local() === null) return;
    session.taking = null;
    await receive(session, taking.items, 'offer');
  };

  const othersOf = async (me) => {
    const found = [];
    for (const session of [...sessions.values()]) {
      if (session.userId === me.userId) continue;
      const peer = await peerOf(session).catch(() => null);
      if (peer !== null) found.push(peer);
    }
    return found;
  };

  const isReached = async (peers, chat, roster) => {
    for (const peer of peers) {
      if (await mayReach(peer, chat, roster)) return true;
    }
    return false;
  };

  // Chats with own entries waiting that the mesh may link: a direct chat
  // or a rostered one; those asked longest ago first
  const waitingChats = async () => {
    const chats = new Set();
    for (const item of await lists.offers()) {
      if (REACHED.includes(meshScope(item.chat)?.kind)) chats.add(item.chat);
    }
    for (const chat of [...asked.keys()]) {
      if (!chats.has(chat)) asked.delete(chat);
    }
    const byAsked = (left, right) =>
      (asked.get(left) ?? 0) - (asked.get(right) ?? 0);
    return [...chats].toSorted(byAsked);
  };

  // A chat whose own entries wait while the node is away, and that no
  // linked device of another account may read, asks the mesh for links:
  // once a minute each, for at most 8 chats at a time
  const askAll = async () => {
    const me = local();
    const time = now();
    if (me === null || online()) return;
    const chats = await waitingChats();
    const isRecent = (chat) => {
      const at = asked.get(chat);
      return at !== undefined && time - at < REACH_MS;
    };
    let count = chats.filter(isRecent).length;
    const due = chats.filter((chat) => !isRecent(chat));
    if (count >= REACH_CHATS || due.length === 0) return;
    const peers = await othersOf(me);
    const roster = rosterOf();
    for (const chat of due) {
      if (isClosed || count >= REACH_CHATS) return;
      if (await isReached(peers, chat, roster)) continue;
      asked.set(chat, time);
      count++;
      reach(chat);
    }
  };

  const ask = () => {
    asking ??= askAll()
      .catch(failed)
      .finally(() => {
        asking = null;
      });
  };

  const hello = (session) =>
    enqueue(session, async () => {
      if (await linked(session)) transmit(session, { t: 'hello' });
    });

  // A side offers once it heard the other: then both sessions exist
  const offerAll = () => {
    timer = null;
    for (const session of sessions.values()) {
      if (session.known) enqueue(session, () => offer(session));
      else hello(session);
    }
    ask();
  };

  const isRated = (session) => {
    const time = now();
    if (time - session.start >= WINDOW) {
      session.start = time;
      session.frames = 0;
    }
    session.frames++;
    return session.frames <= RATE;
  };

  const parse = (text) => {
    if (typeof text !== 'string' || text.length > SYNC_TEXT_MAX) return null;
    try {
      const found = JSON.parse(text);
      return isPlainObject(found) ? found : null;
    } catch {
      return null;
    }
  };

  // `hello`: the other side started and gets the whole offer again
  const frame = async ({ from, text }) => {
    const session = sessions.get(from);
    if (session === undefined || !isRated(session)) return false;
    const found = parse(text);
    if (found?.t === 'ack') {
      if (text.length > ACK_MAX || !isAck(found.ops)) return false;
      await enqueue(session, () => acknowledge(session, found.ops));
      return true;
    }
    if (found?.t === 'direct') {
      if (isRandomId(found.cancel) && text.length <= ACK_MAX) {
        await enqueue(session, async () => {
          if (await linked(session)) await lists.withdrawn(from, found.cancel);
        });
        return true;
      }
      if (!isPair(found) || pairSize(found) > FRAME_BYTES) return false;
      await enqueue(session, () => receive(session, [found], 'direct'));
      return true;
    }
    const isHello = found?.t === 'hello';
    if (!isHello && (found?.t !== 'offer' || !isOffer(found))) return false;
    if (isHello) {
      session.sent = null;
      session.taking = null;
    }
    if (isHello || !session.known) enqueue(session, () => offer(session));
    session.known = true;
    if (!isHello) await enqueue(session, () => take(session, found));
    return true;
  };

  const attach = (deviceId, userId) => {
    const session = {
      id: deviceId,
      userId,
      owner: local()?.deviceId,
      known: false,
      sent: null,
      sentOps: new Set(),
      taking: null,
      kept: new Map(),
      queue: Promise.resolve(),
      start: now(),
      frames: 0,
    };
    sessions.set(deviceId, session);
    hello(session);
  };

  const devices = async ({ devices: list }) => {
    if (!Array.isArray(list) || isClosed || !local()) return 0;
    const wanted = new Map();
    for (const item of list.slice(0, MAX_PEERS)) {
      const isItem = isDeviceId(item?.deviceId) && isUserId(item?.userId);
      if (isItem) wanted.set(item.deviceId, item.userId);
    }
    for (const session of [...sessions.values()]) {
      const isGone = wanted.get(session.id) !== session.userId;
      if (isGone || !isLive(session)) sessions.delete(session.id);
    }
    for (const deviceId of wanted.keys()) {
      if (!sessions.has(deviceId)) attach(deviceId, wanted.get(deviceId));
    }
    ask();
    return sessions.size;
  };

  // Own items, a roster or blocks changed: one offer round a little later
  const changed = () => {
    if (timer === null && !isClosed) timer = timers.set(offerAll, OFFER_MS);
  };

  // Memberships or blocks changed: refused devices go, the texts of the
  // others are verified again
  const recheck = async () => {
    if (local() === null) return;
    for (const session of [...sessions.values()]) {
      const peer = await peerOf(session).catch(() => undefined);
      if (peer === null) deny(session);
      session.kept.clear();
    }
    changed();
  };

  const close = () => {
    isClosed = true;
    if (timer !== null) timers.clear(timer);
    timer = null;
    sessions.clear();
    asked.clear();
  };

  return { devices, frame, direct, changed, recheck, close };
};

export { PER_CHAT, bounded, createChatPeers };
