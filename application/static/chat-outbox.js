import { codeOf, fail } from './canonical.js';
import { chatOf, isSealed, openEntry, readEntry } from './chat-entry.js';
import { createListEntry, sealListEntry } from './chat-entry.js';
import { BATCH_BYTES, wireBytes } from './chat-entry.js';
import { bounded } from './chat-peers.js';
import { randomId } from './ids.js';
import { queueLock } from './queue-lock.js';
import { rerunner } from './rerunner.js';
import { storageProducts } from './storage-products.js';
import { isDirectScope } from './scopes.js';

const ENTITY = 'chat-outbox';
const BATCH = 64;
const SENDERS = 4;
const UPLOADS = 2;
const MAX_REKEY = 3;
const MAX_IDLE = 16;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
const RESEALED = ['entry/key', 'entry/prior'];
const CONFLICT = 'chats/conflict';
const DELETED = 'entry/deleted';
const MAX_DELAY = 60 * 1000;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 5 * 60 * 1000;
const TIMERS = {
  set: (task, delay) => setTimeout(task, delay),
  clear: (id) => clearTimeout(id),
};
const WAITING = ['chats/rate', 'chats/disk', 'blob/busy'];
const SHOWN = ['pending', 'failed', 'stored'];
const QUIET = ['sync/offline', 'auth/required', 'chat/locked'];
const TEMPORARY = QUIET.concat(WAITING, [
  'files/transfers',
  'keys/none',
  'ETIMEOUT',
  'ECONNRESET',
  'account/offline',
  'account/head',
  'account/missing',
  'chat/blocked',
]);

// What an item waits for, told to the person: no room on the node, no
// connection, a key that is not available yet, or a blocked contact
const WAITS = new Map([
  ['chats/disk', 'chats/disk'],
  ['sync/offline', 'sync/offline'],
  ['account/offline', 'sync/offline'],
  ['keys/none', 'keys/none'],
  ['account/head', 'keys/none'],
  ['account/missing', 'keys/none'],
  ['chat/blocked', 'chat/blocked'],
]);

const ROSTER_WAITS = ['sync/offline', 'keys/none'];

const waitOf = (code) => WAITS.get(code) ?? '';

const isRefusal = (code) =>
  code.startsWith('entry/') ||
  (code.startsWith('chats/') && !WAITING.includes(code));

const isUnsendable = (code) =>
  code.startsWith('entry/') || code.startsWith('files/');

const isTemporary = (code) => code === '' || TEMPORARY.includes(code);

// Own keys only: a received item has no body
const keyIdOf = (item) =>
  item.type === 'keys' && item.body !== null ? item.body.commit : '';

const isOwnKey = (item) => keyIdOf(item) !== '';

// The own entry that makes a chat: until the node stores it the chat is
// only on the device, and nothing else of it goes there
const isFounding = (item) =>
  item.state !== 'recovering' &&
  item.type === 'members' &&
  item.body?.founding !== undefined;

const FOUNDING = 'chat/founding';
const UNFOUNDED = 'chat/unfounded';

// The node takes one `members` entry in an append
const isSecondMembers = (item, batch) =>
  item.type === 'members' && batch.some((other) => other.type === 'members');

// A wall clock set back must not keep an item for hours
const isLater = (notBefore, now) =>
  notBefore > now && notBefore - now <= MAX_DELAY;

const backoff = (wait) => {
  if (wait === undefined) return RETRY_MS;
  return Math.min(wait.delay * 2, MAX_RETRY_MS);
};

const attemptedRank = (item) => (item.attempted ? 0 : 1);

const keysRank = (item) => (item.type === 'keys' ? 0 : 1);

const bySending = (a, b) =>
  attemptedRank(a) - attemptedRank(b) ||
  a.order - b.order ||
  keysRank(a) - keysRank(b);

const isAdding = (change) => (change?.add ?? []).length > 0;

const byOrder = (a, b) => a.order - b.order;

const UNOFFERED = ['keys', 'members'];
const PICTURED = ['about', 'profile'];

const blobsOf = (files, staged) => {
  const blobs = new Set(staged);
  for (const file of files) {
    blobs.add(file.blob);
    if (file.details !== '') blobs.add(file.details);
  }
  return [...blobs].sort();
};

const isSameList = (a, b) =>
  a.length === b.length && a.every((value, at) => value === b[at]);

const nameOf = (key) => key?.commit ?? '';

const entryOf = (signing, key) => {
  const listed = { ...signing, userId: signing.state.userId };
  if (key === null) return createListEntry(listed);
  const named = { commit: key.commit, material: key.material };
  return sealListEntry({ ...listed, key: named });
};

const createChatOutbox = (options) => {
  const { storage, userId, signer, seenOf, keysOf, files, node } = options;

  const { changed, stored, refreshChat, report = () => {} } = options;

  const { priorOf = async () => 0 } = options;

  const { heldOf = async () => '' } = options;

  const { direct = null, remote = () => '', offer } = options;
  const receiving = queueLock();
  const sealing = queueLock();

  const { sealer = null } = options;

  const { recordOf = async () => null } = options;

  const { timers = TIMERS } = options;

  const scope = options.scope ?? `local:${ENTITY}:${userId}`;

  const products = storageProducts(storage);

  const chats = new Map();
  const replays = new Map();

  const generations = new Map();

  const waits = new Map();

  const holds = new Map();
  const placing = new Set();
  const unplaced = [];
  let placers = 0;

  const uploads = new Map();

  let lastOrder = 0;

  let timer = null;

  // When the last pass over the chats started
  let passed = 0;

  let closed = false;

  const queuedIn = (chat) => {
    const found = chats.get(chat);
    return found === undefined ? [] : [...found.values()];
  };

  const isOpen = () => !closed;

  const passes = rerunner(pass, isOpen);

  const itemsOf = (chat) => {
    let found = chats.get(chat);
    if (found === undefined) {
      found = new Map();
      chats.set(chat, found);
    }
    return found;
  };

  const isKept = (item) => chats.get(item.chat)?.get(item.opId) === item;

  // '' when the chat is on the node as far as the device knows; while its
  // own founding waits `chat/founding`, after the node refused it
  // `chat/unfounded`. A comment list answers as its chat
  const foundingOf = (chat) => {
    const [list] = chat.split('/');
    for (const item of queuedIn(list)) {
      if (!isFounding(item) || item.state === 'stored') continue;
      return item.state === 'failed' ? UNFOUNDED : FOUNDING;
    }
    return '';
  };

  // A chat without a bump, as after a start or `forget`, is at 0
  const generationOf = (chat) => generations.get(chat) ?? 0;
  const bump = (chat) => {
    generations.set(chat, generationOf(chat) + 1);
  };

  const persist = (item) => products.set(ENTITY, scope, item.opId, item);

  const drop = async (item) => {
    const found = chats.get(item.chat);
    if (found?.get(item.opId) !== item) return false;
    found.delete(item.opId);
    holds.delete(item.opId);
    if (found.size === 0) chats.delete(item.chat);
    await products.delete(ENTITY, scope, item.opId);
    if (item.files.length > 0 && item.state !== 'stored') {
      await files.release(item.chat, item.opId, item.files).catch(report);
    }
    return true;
  };

  const open = async () => {
    for await (const row of products.scan(ENTITY, scope)) {
      if (row === null) continue;
      const item = row.data;
      if (item.first) {
        replays.set(item.chat, item);
        continue;
      }
      itemsOf(item.chat).set(item.opId, item);
      lastOrder = Math.max(lastOrder, item.order, item.shared);
    }
    for (const chat of chats.keys()) options.resume?.(chat);
  };

  const nextOrder = () => {
    lastOrder = Math.max(Date.now(), lastOrder + 1);
    return lastOrder;
  };

  const itemOf = (input) => ({
    opId: input.opId,
    chat: input.chat,
    type: input.type,
    target: input.target ?? '',
    userId: input.userId ?? userId,
    deviceId: input.deviceId,
    body: input.body ?? null,
    files: input.files ?? [],
    order: nextOrder(),
    state: input.state ?? 'pending',
    text: input.text ?? '',
    keyId: input.keyId ?? '',
    attempted: input.attempted ?? false,
    seq: 0,
    code: '',
    waits: '',
    received: input.received ?? false,
    shared: input.text === undefined ? 0 : nextOrder(),
    filed: null,
    staged: (input.files ?? []).length === 0,
    notBefore: input.notBefore ?? 0,
    rekeyed: 0,
    auto: input.auto ?? false,
  });

  // An own `about` that goes without being stored: one that named it and
  // was not sent yet names what it named, sealed anew
  const passOn = async (item) => {
    if (item.type !== 'about') return;
    for (const other of queuedIn(item.chat)) {
      const isNaming = other.type === 'about' && other.target === item.opId;
      if (!isNaming || other.attempted || other.received) continue;
      other.target = item.target;
      other.text = '';
      await persist(other);
    }
  };

  const withdraw = ({ chat, opId, text, type }) => {
    if (remote(chat)) return;
    if (!direct || !isDirectScope(chat) || text === '') return;
    if (!UNOFFERED.includes(type)) direct({ chat, cancel: opId });
  };

  // A founding stays: a chat that is not wanted is forgotten instead
  const cancel = async (chat, opId) => {
    const item = chats.get(chat)?.get(opId);
    if (item === undefined || isFounding(item)) return false;
    const isOpen = item.state === 'failed' || !item.attempted;
    if (!isOpen || item.received) return false;
    await passOn(item);
    await drop(item);
    withdraw(item);
    bump(chat);
    changed(chat);
    return true;
  };

  // Items whose id holds another text in the copy now
  const conflict = async (chat, opIds) => {
    let refused = 0;
    for (const opId of opIds) {
      const item = chats.get(chat)?.get(opId);
      if (!item || item.state === 'failed' || item.state === 'recovering') {
        continue;
      }
      await refuseItem(item, CONFLICT);
      refused++;
    }
    if (refused > 0) changed(chat);
    return refused;
  };

  const confirm = async (chat, opIds, seqs) => {
    let removed = 0;
    for (const opId of opIds) {
      const item = chats.get(chat)?.get(opId);
      if (!item || item.state === 'failed' || item.state === 'recovering') {
        continue;
      }
      if (await drop(item)) removed++;
    }
    if (removed > 0) {
      changed(chat, seqs);
      if (replays.has(chat)) kick();
    }
    return removed;
  };

  const replayScope = (chat) => `${scope}:replay:${chat}`;

  const saveReplay = async (chat, first, paused) => {
    const id = `replay:${chat}`;
    if (!first) {
      await products.delete(ENTITY, scope, id);
      replays.delete(chat);
      return;
    }
    const record = { chat, first, paused };
    await products.set(ENTITY, scope, id, record);
    replays.set(chat, record);
  };

  const replayPage = async (chat) => {
    const replay = replays.get(chat);
    if (!replay || replay.paused || closed) return;
    const live = (item) => item.replay && item.state !== 'failed';
    if (queuedIn(chat).some(live)) return;
    const source = { entity: ENTITY, scope: replayScope(chat) };
    let id = replay.first;
    const loaded = [];
    while (id && loaded.length < BATCH) {
      const { item, next } = (await products.read(id, source)).data;
      if (closed || replay !== replays.get(chat)) return;
      item.state = 'pending';
      await persist(item);
      if (closed) return;
      itemsOf(chat).set(id, item);
      loaded.push(id);
      id = next;
    }
    await saveReplay(chat, id, false);
    for (const op of loaded) {
      await products.delete(ENTITY, source.scope, op);
    }
  };

  const putBack = async (chat, entry, parsed) => {
    const { header, body } = parsed;
    const { opId, type, target, deviceId, key } = header;
    const known = chats.get(chat)?.get(opId);
    if (known && known.state !== 'stored') return;
    const input = { chat, opId, type, target, body, deviceId, keyId: key };
    const text = entry.content.op;
    const item = itemOf({ ...input, text, attempted: true });
    item.order = entry.seq;
    item.state = 'recovering';
    item.replay = true;
    if (remote(chat)) {
      const from = replayScope(chat);
      const next = replays.get(chat)?.first ?? '';
      const saved = await products.read(opId, { entity: ENTITY, scope: from });
      if (saved && saved.data.next !== next) return;
      if (closed) fail('auth/required');
      if (!saved) await products.set(ENTITY, from, opId, { item, next });
      if (closed) fail('auth/required');
      await saveReplay(chat, opId, true);
      return;
    }
    await persist(item);
    if (!closed) itemsOf(chat).set(opId, item);
  };

  const resume = async (chat) => {
    const replay = replays.get(chat);
    if (replay?.paused) await saveReplay(chat, replay.first, false);
    for (const item of queuedIn(chat).sort(byOrder)) {
      if (closed) return;
      if (item.state !== 'recovering') continue;
      item.state = 'pending';
      await persist(item);
    }
    waits.delete(chat);
    kick();
  };

  const recoverStored = async ({ chat, deviceId, find, check }) => {
    for (const item of queuedIn(chat)) {
      if (item.state !== 'stored') continue;
      if (!remote(chat) && item.deviceId !== deviceId) continue;
      if (item.received || !item.text) continue;
      const entries = await find([item.opId]);
      check();
      if (!isKept(item)) continue;
      const known = entries.find((entry) => entry.operation === item.opId);
      const isTaken = known?.content && known.content.op !== item.text;
      if (isTaken) {
        await refuseItem(item, CONFLICT);
        changed(chat);
        continue;
      }
      if (known?.seq === item.seq) continue;
      if (!known) {
        item.state = 'recovering';
        item.replay = true;
      }
      item.seq = known?.seq ?? 0;
      await persist(item);
    }
  };

  const recover = async (options) => {
    const { chat, copy, deviceId, parse, find, check, save } = options;
    let { before } = options;
    if (before === undefined) {
      await recoverStored(options);
      const head = await copy.head();
      const known = head.seq === 0 && options.head ? options.head : head;
      if (known.seq === 0) {
        await resume(chat);
        return false;
      }
      const page = await options.read(known.seq);
      check();
      const at = page.entries.find((entry) => entry.seq === known.seq);
      const same = page.head.seq === known.seq;
      const hash = same ? page.head.hash : at?.hash;
      if (hash === known.hash && !(options.head?.seq > page.head.seq)) {
        await resume(chat);
        return false;
      }
    }
    while (before !== 0) {
      const { entries, next } = await copy.scan({ before, limit: BATCH });
      const own = new Map();
      for (const entry of entries) {
        if (entry.erased) continue;
        const parsed = await parse(entry);
        const header = parsed?.header;
        if (header?.userId !== userId) continue;
        if (!remote(chat) && header.deviceId !== deviceId) continue;
        if (header.scope !== chat || header.opId !== entry.operation) continue;
        own.set(entry.operation, parsed);
      }
      check();
      const found = own.size ? await find([...own.keys()]) : [];
      check();
      const kept = new Map(found.map((item) => [item.operation, item]));
      let shared = false;
      for (const entry of entries) {
        const other = kept.get(entry.operation);
        if (other?.hash === entry.hash) {
          shared = true;
          break;
        }
        const parsed = own.get(entry.operation);
        if (!parsed || other) continue;
        check();
        if (closed) fail('auth/required');
        await putBack(chat, entry, parsed);
      }
      const rest = next ?? 0;
      before = shared ? 0 : rest;
      await save(before);
    }
    return true;
  };

  const forget = async (chat) => {
    if (replays.has(chat)) {
      await saveReplay(chat, '', false);
      await options.dropScope(ENTITY, replayScope(chat));
    }
    for (const item of queuedIn(chat)) {
      await drop(item);
    }
    waits.delete(chat);
    generations.delete(chat);
  };

  const hold = (item) => {
    const delay = backoff(holds.get(item.opId));
    holds.set(item.opId, { delay, at: Date.now() + delay });
  };

  const isHeld = (item, now) => {
    const isWaiting = (holds.get(item.opId)?.at ?? 0) > now;
    const isPlacing = placing.has(item.opId);
    return isLater(item.notBefore, now) || isWaiting || isPlacing;
  };

  const list = (chat) => {
    const found = queuedIn(chat);
    return found.filter((item) => SHOWN.includes(item.state)).sort(byOrder);
  };

  const allItems = function* () {
    for (const items of chats.values()) yield* items.values();
  };

  const waiting = () =>
    [...allItems()].filter((item) => item.state === 'stored');

  // Own `keys` entries not stored yet by the key they give; a key in parts
  // is not given along
  const keyTexts = (lists) => {
    const byKey = new Map();
    for (const items of lists) {
      for (const item of items.values()) {
        const keyId = keyIdOf(item);
        const isWaiting = item.state === 'pending' && item.text !== '';
        if (keyId === '' || !isWaiting) continue;
        byKey.set(keyId, byKey.has(keyId) ? null : item.text);
      }
    }
    return byKey;
  };

  const offerOf = ({ chat, opId, text, keyId, shared }, byKey) => {
    const keys = byKey.get(keyId) ?? null;
    return { chat, opId, text, keys, shared };
  };

  // Own items sealed and not taken by the node yet, for linked devices,
  // each with the waiting `keys` entry it names; never `members`
  const offers = () => {
    const now = Date.now();
    const found = [];
    for (const item of allItems()) {
      const isOwn = item.state === 'pending' && !item.received;
      const isDue = item.text !== '' && !isLater(item.notBefore, now);
      if (isOwn && isDue && !UNOFFERED.includes(item.type)) found.push(item);
    }
    const byKey = keyTexts(chats.values());
    return found.sort(byOrder).map((item) => offerOf(item, byKey));
  };

  const pending = (chat, opId) => {
    const item = chats.get(chat)?.get(opId);
    return item?.attempted && !item.received ? item.text : '';
  };

  const pendingKey = (chat, commit) => {
    const items = chats.get(chat);
    if (!items) return '';
    for (const item of items.values()) {
      if (item.attempted && keyIdOf(item) === commit) return item.text;
    }
    return '';
  };

  const pictureIn = (item) => {
    const picture = item.body.picture ?? null;
    if (item.files.length === 0) {
      const given = picture === null ? [] : [picture];
      return { body: item.body, blobs: blobsOf(given, []) };
    }
    const sealed = item.filed;
    const body = { ...item.body, picture: sealed.files[0] };
    const blobs = blobsOf(sealed.files, sealed.blobs);
    return { body, blobs, parts: sealed.parts };
  };

  const filesIn = (item) => {
    if (PICTURED.includes(item.type)) return pictureIn(item);
    const given = item.body.files ?? [];
    if (item.files.length === 0) {
      return { body: item.body, blobs: blobsOf(given, []) };
    }
    const sealed = item.filed;
    const body = { ...item.body, files: given.concat(sealed.files) };
    const blobs = blobsOf(body.files, sealed.blobs);
    return { body, blobs, parts: sealed.parts };
  };

  // Each file has a key of its own, so a file is sealed once, in the file
  // lane, whatever key its entry takes
  const isFiled = (item) => item.files.length === 0 || item.filed !== null;

  // `prior` of a `members` entry is the newest roster when it is sealed
  const bodyOf = async (item, body) => {
    if (item.type !== 'members') return body;
    return { ...body, prior: await priorOf(item.chat, body) };
  };

  const sealList = async (signing, key) => {
    const record = await recordOf();
    return entryOf({ ...signing, record }, key);
  };

  const sendDirect = async (item) => {
    const { chat, type } = item;
    if (!direct || !isDirectScope(chat) || UNOFFERED.includes(type)) {
      return;
    }
    if (!isKept(item)) return;
    const offered = offerOf(item, keyTexts([chats.get(chat)]));
    if (!offered.keys && options.waitingKey) {
      const { keyId, deviceId } = item;
      offered.keys = await options.waitingKey(chat, keyId, deviceId);
    }
    const held = await heldOf(chat);
    if (held !== '' || !isKept(item)) return;
    direct(offered);
  };

  const share = async (item) => {
    if (!offer || item.offered || item.received || !remote(item.chat)) return;
    const sent = await offer(item);
    if (sent === false) fail('chat/blocked');
    if (!isKept(item)) return;
    item.offered = true;
    await persist(item);
  };

  const seal = async (item, key) => {
    const filled = filesIn(item);
    const { blobs, parts } = filled;
    const body = await bodyOf(item, filled.body);
    const { state, deviceId, signPrivate } = await signer();
    const { opId, type, target } = item;
    const seen = await seenOf(item.chat);
    const common = { scope: item.chat, type, target, seen, blobs, parts };
    const signing = { ...common, body, state, deviceId, signPrivate, opId };
    const created = await sealList(signing, key);
    item.text = created.text;
    if (!isOwnKey(item)) item.keyId = nameOf(key);
    item.deviceId = deviceId;
    item.shared = nextOrder();
    if (!isKept(item)) return;
    if (remote(item.chat)) item.attempted = true;
    await persist(item);
    await sendDirect(item);
    await share(item);
  };

  // Told to the tabs only when it changes; cleared when the item goes on
  const noteWait = async (item, code) => {
    const waits = waitOf(code);
    if (item.waits === waits || !isKept(item)) return false;
    item.waits = waits;
    await persist(item);
    return true;
  };

  const noteWaits = async (chat, items, code) => {
    let isNoted = false;
    for (const item of items) {
      if (await noteWait(item, code)) isNoted = true;
    }
    if (isNoted) changed(chat);
  };

  // An own `about` waiting after this one replaces it: of two refused
  // ones only the newest is shown
  const isReplaced = (item) =>
    item.type === 'about' &&
    queuedIn(item.chat).some(
      (other) =>
        other.type === 'about' && !other.received && other.order > item.order,
    );

  // Another text took the id: the own item stays under a new id, sealed
  // anew only when the person sends it again
  const moveAside = async (item) => {
    const from = item.opId;
    const opId = randomId();
    if (item.files.length > 0) {
      await files.rebind(item.chat, from, opId, item.files);
    }
    const found = itemsOf(item.chat);
    found.delete(from);
    holds.delete(from);
    await products.delete(ENTITY, scope, from);
    Object.assign(item, { opId, text: '', keyId: '', attempted: false });
    Object.assign(item, { filed: null, staged: item.files.length === 0 });
    item.replay = false;
    found.set(opId, item);
  };

  // A replayed text keeps only its sealed body: it is opened to be sealed
  // anew under the new id
  const openReplay = async (item) => {
    const parsed = readEntry(item.text);
    const keys = await keysOf(item.chat);
    const material = await keys.material(parsed.header.key);
    if (material !== null) item.body = await openEntry(parsed, material);
  };

  // What the device wrote by itself, or carried for another, goes without
  // a trace when refused, so does an own change of a deleted target; an
  // own text another took the id of stays
  async function refuseItem(item, code) {
    withdraw(item);
    if (code !== 'entry/prior') await passOn(item);
    const isTaken = code === CONFLICT;
    const isGone = item.auto === true || (isTaken && item.received);
    const isQuiet = !item.replay && !remote(item.chat);
    if (code === DELETED || (isQuiet && (isGone || isReplaced(item)))) {
      await drop(item);
      return;
    }
    const isOwn = isTaken && !item.received;
    const isMoved = isOwn && (!item.replay || sealer === null);
    if (isMoved && item.replay && item.body === null) {
      await openReplay(item).catch(report);
    }
    if (isMoved && item.body !== null) await moveAside(item);
    item.state = 'failed';
    item.code = code;
    item.waits = '';
    await persist(item);
    if (item.replay && !closed) options.refused?.(code);
  }

  const failOrHold = async (item, error) => {
    const code = codeOf(error);
    if (code === '') report(error);
    if (isTemporary(code)) {
      hold(item);
      if (await noteWait(item, code)) changed(item.chat);
      return;
    }
    await refuseItem(item, code);
    changed(item.chat);
  };

  const sealOnce = async (item, key) => {
    try {
      await seal(item, key);
      return true;
    } catch (error) {
      if (isKept(item)) await failOrHold(item, error);
      return false;
    }
  };

  const addKeys = async (chat, key) => {
    const { deviceId } = await signer();
    const opId = randomId();
    const keyId = key.commit;
    const input = { opId, chat, type: 'keys', body: key.keys, deviceId, keyId };
    const item = itemOf(input);
    await persist(item);
    itemsOf(chat).set(opId, item);
    return item;
  };

  // A new key goes as a `keys` item before the first entry sealed with it;
  // after a `members` item the key is for the roster it makes
  const listSealing = async (chat, change) => {
    try {
      const keys = await keysOf(chat);
      const key = await keys.sealing(change);
      const made = key.keys === null ? null : await addKeys(chat, key);
      return { ...key, made };
    } catch (error) {
      return { error };
    }
  };

  const keyFor = async (item, change, batch) => {
    const key = await listSealing(item.chat, change);
    if (key.error !== undefined || key.made === null) return key;
    key.made.order = item.order;
    const isReady = await sealOnce(key.made, null);
    if (isReady) batch.push(key.made);
    return key;
  };

  const keysRefused = async (chat, keyId) => {
    if (sealer !== null || keyId === '') return;
    const keys = await keysOf(chat);
    keys.refused(keyId);
  };

  const sealFiles = async (item) => {
    const sealed = await files.seal(item.chat, item.opId, item.files);
    if (!isKept(item)) return;
    const { files: named, blobs, parts } = sealed;
    item.filed = { files: named, blobs, parts };
    holds.delete(item.opId);
    await persist(item);
    prepareDirect(item);
    changed(item.chat);
  };

  // An upload of a seal that was replaced meanwhile stages nothing
  const stageFiles = async (item) => {
    const { filed } = item;
    const staged = await files.stage(item.chat, item.opId);
    if (!isKept(item) || item.filed !== filed) return;
    const isSame = isSameList(staged.blobs, filed.blobs);
    if (!isSame || staged.parts !== filed.parts) {
      hold(item);
      return;
    }
    item.staged = true;
    item.waits = '';
    holds.delete(item.opId);
    await persist(item);
  };

  // Files of a held chat are sealed but wait to go to the node
  const mayStage = async (item) => {
    const held = await heldOf(item.chat);
    if (held === '') return true;
    hold(item);
    if (await noteWait(item, held)) changed(item.chat);
    return false;
  };

  // Files are sealed on the device, also without the node, and put to the
  // node before their entry goes there
  const fileStep = async (item) => {
    try {
      if (item.filed === null) await sealFiles(item);
      else if (await mayStage(item)) await stageFiles(item);
    } catch (error) {
      if (isKept(item)) await failOrHold(item, error);
    } finally {
      uploads.delete(item.opId);
      kick();
    }
  };

  const startUploads = () => {
    const now = Date.now();
    const isOnline = node.online();
    for (const [chat, items] of chats) {
      const isFounded = foundingOf(chat) === '';
      for (const item of items.values()) {
        if (uploads.size >= UPLOADS) return;
        const isStaging = isOnline && isFounded && !item.staged;
        const isFiling = item.filed === null || isStaging;
        const isOwn = item.state === 'pending' && item.files.length > 0;
        const isFree = !uploads.has(item.opId);
        const isDue = (holds.get(item.opId)?.at ?? 0) <= now;
        if (isOwn && isFiling && isFree && isDue) {
          uploads.set(item.opId, fileStep(item));
        }
      }
    }
  };

  // With `sealer` the list makes its own entries; `keyId` holds the basis
  // an item was sealed on, and it is sealed again while that moves before
  // its first attempt
  const sealWith = async (item) => {
    try {
      const basis = await sealer.basisOf(item);
      if (item.text !== '' && item.keyId === basis) return true;
      const text = await sealer.seal(item);
      if (!isKept(item)) return false;
      item.text = text;
      item.keyId = basis;
      item.shared = nextOrder();
      await persist(item);
      return true;
    } catch (error) {
      if (isKept(item)) await failOrHold(item, error);
      return false;
    }
  };

  // One item of a target in a batch: the next one is sealed on the first
  // Items added meanwhile go in a later batch, so a burst of them does not
  // start the batch again; a cancelled one is left out, and one whose
  // files are not on the node yet waits for them
  const prepareWith = async (queue) => {
    const now = Date.now();
    const batch = [];
    let bytes = 0;
    const unstaged = [];
    const targets = new Set();
    for (const item of queue) {
      if (batch.length >= BATCH || targets.has(item.target)) break;
      targets.add(item.target);
      if (isHeld(item, now)) continue;
      if (!item.staged) {
        unstaged.push(item);
        continue;
      }
      const isMade = item.attempted ? true : await sealWith(item);
      if (!isMade || !isKept(item)) continue;
      bytes += wireBytes(item.text);
      if (batch.length > 0 && bytes > BATCH_BYTES) break;
      batch.push(item);
    }
    return { batch, item: null, unstaged };
  };

  // A chat held as a whole, such as a direct chat with a blocked contact:
  // nothing of it goes, also what was sent before
  const holdAll = async (chat, queue, code) => {
    for (const item of queue) hold(item);
    await noteWaits(chat, queue, code);
    return { batch: [], item: null, unstaged: [] };
  };

  // What waits behind a founding the node refused fails with it
  const failAll = async (chat, queue) => {
    for (const item of queue) {
      if (isKept(item)) await refuseItem(item, UNFOUNDED);
    }
    changed(chat);
    return { batch: [], item: null, unstaged: [] };
  };

  const prepare = async (chat, queue, generation) => {
    if (sealer !== null) return prepareWith(queue);
    const held = await heldOf(chat);
    if (held !== '') return holdAll(chat, queue, held);
    const founding = foundingOf(chat);
    if (founding === UNFOUNDED) return failAll(chat, queue);
    const isUnfounded = founding === FOUNDING;
    const target = chatOf(chat);
    const now = Date.now();
    const batch = [];
    const unstaged = [];
    const waiting = new Set();
    const room = BATCH - 1;
    let bytes = 0;
    let key = null;
    let change = null;
    for (const item of queue) {
      if (batch.length >= room) break;
      if (isSecondMembers(item, batch)) break;
      if (isHeld(item, now) || waiting.has(item.target)) {
        waiting.add(item.opId);
        continue;
      }
      if (!item.attempted) {
        if (item.type === 'members') {
          change = item.body;
          key = null;
        }
        const isClosed = isSealed(target, item.type);
        const isKeys = isOwnKey(item);
        const isKeyed = isClosed || isKeys;
        if (isKeyed && key === null && isAdding(change)) break;
        if (isKeyed && key === null) {
          key = await keyFor(item, change, batch);
          if (key.made) bytes += wireBytes(key.made.text);
        }
        if (isKeyed && key.error !== undefined) {
          await failOrHold(item, key.error);
          waiting.add(item.opId);
          continue;
        }
        if (isKeys && item.keyId !== key.commit) {
          await drop(item);
          continue;
        }
        const using = isClosed ? key : null;
        const isFiledNow = isFiled(item);
        const isStale = isClosed && item.keyId !== nameOf(key);
        const isNeeded = item.text === '' || isStale;
        const isSealing = isFiledNow && isNeeded;
        const isReady = isSealing ? await sealOnce(item, using) : isFiledNow;
        if (generationOf(chat) !== generation) {
          return { batch: null, item, unstaged };
        }
        if (!isReady) {
          waiting.add(item.opId);
          continue;
        }
      }
      if (item.attempted && !item.replay) await share(item);
      if (isUnfounded && !isFounding(item)) {
        waiting.add(item.opId);
        continue;
      }
      if (!item.staged) {
        waiting.add(item.opId);
        unstaged.push(item);
        continue;
      }
      if (!isKept(item)) continue;
      bytes += wireBytes(item.text);
      if (batch.length > 0 && bytes > BATCH_BYTES) break;
      batch.push(item);
    }
    return { batch, item: null, unstaged };
  };

  const rekey = async (item) => {
    if (item.rekeyed >= MAX_REKEY) return false;
    item.rekeyed++;
    item.text = '';
    item.keyId = '';
    item.attempted = false;
    item.waits = '';
    await persist(item);
    return true;
  };

  // A group's key refused in any part never completes: its other parts
  // go, and what was sealed with it and not sent yet is sealed again
  const abandon = async (item) => {
    const keyId = keyIdOf(item);
    const items = queuedIn(item.chat);
    for (const other of items) {
      const isOpen = other.state === 'pending' && !other.attempted;
      if (other === item || !isOpen || other.received) continue;
      if (keyIdOf(other) === keyId) {
        await drop(other);
      } else if (other.keyId === keyId) {
        other.text = '';
        other.keyId = '';
        await persist(other);
      }
    }
    await drop(item);
  };

  const placeOne = async (item) => {
    const { opId } = item;
    try {
      if (isKept(item)) await options.place(item);
    } catch {
      const delay = holds.get(opId)?.delay ?? RETRY_MS;
      if (isKept(item)) holds.set(opId, { delay, at: Date.now() + delay });
    }
    placing.delete(opId);
    placers--;
    placeNext();
    kick();
  };

  function placeNext() {
    if (closed) return;
    while (placers < UPLOADS && unplaced.length > 0) {
      placers++;
      placeOne(unplaced.shift());
    }
  }

  // The entry makes no attempt until its files are placed
  const placeFiles = (item) => {
    if (!options.place || placing.has(item.opId)) return;
    placing.add(item.opId);
    unplaced.push(item);
    placeNext();
  };

  const settle = async (batch, reply) => {
    const seqs = [];
    let isWaiting = false;
    const rekeyed = new Set();
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      const result = reply.results[i];
      if (result === undefined || WAITING.includes(result.code)) {
        await noteWait(item, result?.code ?? '');
        isWaiting = true;
        continue;
      }
      if (!isKept(item)) continue;
      const foreign = remote(item.chat);
      const frozen = item.replay || foreign;
      if (foreign && result.status === 'refused') {
        const { code } = result;
        const missing = code === 'entry/key' && (item.received || isWaiting);
        if (missing || code === 'entry/target' || code === 'entry/blobs') {
          hold(item);
          if (code === 'entry/blobs' && item.received) placeFiles(item);
          continue;
        }
      }
      const isNamed = item.type === 'about' && result.code === 'entry/prior';
      const isResealed = !frozen && !isNamed && RESEALED.includes(result.code);
      if (!frozen && result.status === 'refused' && isOwnKey(item)) {
        await keysRefused(item.chat, item.keyId);
        await abandon(item);
        rekeyed.add(result.code);
        continue;
      }
      if (isResealed) await keysRefused(item.chat, item.keyId);
      const isRekeyed = isResealed ? await rekey(item) : false;
      if (isRekeyed) {
        rekeyed.add(result.code);
        continue;
      }
      if (result.status === 'refused') {
        await refuseItem(item, result.code);
        continue;
      }
      item.state = 'stored';
      item.seq = result.seq;
      item.waits = '';
      await persist(item);
      if (item.files.length > 0) {
        await files.release(item.chat, item.opId, item.files).catch(report);
      }
      seqs.push(result.seq);
    }
    return { seqs, isWaiting, rekeyed };
  };

  const attempt = async (batch) => {
    for (const item of batch) {
      if (item.attempted || !isKept(item)) continue;
      item.attempted = true;
      await persist(item);
    }
  };

  const refuse = async (batch, code) => {
    for (const item of batch) {
      if (isKept(item)) await refuseItem(item, code);
    }
  };

  // The node's reply, null when it refused the whole batch
  const appendBatch = async (chat, batch) => {
    try {
      return await node.append(
        chat,
        batch.map((item) => item.text),
      );
    } catch (error) {
      const code = codeOf(error);
      if (!isRefusal(code)) {
        await noteWaits(chat, batch, code);
        throw error;
      }
      await refuse(batch, code);
      changed(chat);
      return null;
    }
  };

  // An item that goes round without being sent fails with `chat/stuck`
  // after some rounds: the person sees it and `retry` puts it back
  const giveUp = async (item) => {
    if (!isKept(item)) return;
    await refuseItem(item, 'chat/stuck');
    changed(item.chat);
  };

  const isDue = (chat) => (waits.get(chat)?.at ?? 0) <= Date.now();

  function prepareDirect(item) {
    const { chat } = item;
    if (!isDirectScope(chat) || !isFiled(item)) return;
    if (!direct && !remote(chat)) return;
    if (passes.isIdle() && isDue(chat) && !remote(chat)) return;
    sealing(async () => {
      if (!isKept(item) || item.text !== '' || item.state !== 'pending') return;
      await prepare(chat, [item], generationOf(chat));
    }).catch(report);
  }

  const nextBatch = async (chat) => {
    if (replays.has(chat)) await replayPage(chat);
    const foreign = remote(chat);
    const byDirect = (a, b) => keysRank(a) - keysRank(b) || bySending(a, b);
    const ready = (item) =>
      item.state === 'pending' && (!item.received || item.bring);
    const queue = queuedIn(chat)
      .filter(ready)
      .sort(foreign ? byDirect : bySending);
    if (queue.length === 0 || closed) return null;
    return prepare(chat, queue, generationOf(chat));
  };

  const sendChat = async (chat) => {
    let idle = 0;
    for (;;) {
      const prepared = isDirectScope(chat)
        ? await sealing(() => nextBatch(chat))
        : await nextBatch(chat);
      if (prepared === null) return true;
      const { batch } = prepared;
      idle++;
      const isStuck = idle >= MAX_IDLE;
      if (isStuck) idle = 0;
      if (batch === null && isStuck) await giveUp(prepared.item);
      if (batch === null) continue;
      if (batch.length === 0) return true;
      // Without the node the batch is only sealed: linked devices show it
      if (!node.online()) {
        const next = batch.concat(prepared.unstaged);
        await noteWaits(chat, next, 'sync/offline');
        return true;
      }
      await attempt(batch);
      // An item cancelled before its attempt does not go
      const sending = batch.filter(isKept);
      if (sending.length === 0) continue;
      const held = await heldOf(chat);
      if (closed) return true;
      if (held) {
        await holdAll(chat, sending, held);
        return true;
      }
      const reply = await appendBatch(chat, sending);
      if (reply === null) continue;
      idle = 0;
      const { seqs, isWaiting, rekeyed } = await settle(sending, reply);
      changed(chat);
      if (sending.some(isFounding)) kick();
      const isRoster = sending.some((item) => item.type === 'members');
      if (seqs.length > 0 && isRoster) await stored(chat, seqs);
      else if (seqs.length > 0) stored(chat, seqs);
      for (const code of rekeyed) await refreshChat(chat, code);
      if (isWaiting) return false;
    }
  };

  const later = (chat) => {
    const delay = backoff(waits.get(chat));
    waits.set(chat, { delay, at: Date.now() + delay });
  };

  // Times after the start of the last pass arm the timer, also those that
  // fell due while it ran; what was due before it went or waits for a kick
  const wakeAt = () => {
    const now = passed;
    let at = Infinity;
    const note = (time) => {
      if (time > now && time < at) at = time;
    };
    for (const wait of waits.values()) note(wait.at);
    for (const [opId, wait] of holds) {
      if (!placing.has(opId)) note(wait.at);
    }
    for (const item of allItems()) {
      const isWaiting = item.state === 'pending';
      if (isWaiting && isLater(item.notBefore, now)) note(item.notBefore);
    }
    return at;
  };

  const schedule = () => {
    if (timer !== null) timers.clear(timer);
    timer = null;
    const at = wakeAt();
    if (at === Infinity || closed) return;
    const delay = Math.max(0, at - Date.now());
    timer = timers.set(() => {
      timer = null;
      kick();
    }, delay);
  };

  const sendOne = async (chat) => {
    try {
      const isDone = await sendChat(chat);
      if (isDone) waits.delete(chat);
      else later(chat);
    } catch (error) {
      if (!QUIET.includes(codeOf(error))) report(error);
      later(chat);
    }
  };

  const sendAll = async () => {
    const all = new Set([...chats.keys(), ...replays.keys()]);
    const due = [...all].filter(isDue);
    let next = 0;
    const sender = async () => {
      while (next < due.length && isOpen()) {
        const chat = due[next];
        next++;
        await sendOne(chat);
      }
    };
    const senders = [];
    for (let i = 0; i < SENDERS; i++) senders.push(sender());
    await Promise.all(senders);
  };

  // A pass takes all that is due, so an armed timer has nothing to add
  async function pass() {
    if (timer !== null) timers.clear(timer);
    timer = null;
    passed = Date.now();
    try {
      startUploads();
      await sendAll();
    } catch (error) {
      report(error);
    }
    schedule();
  }

  // Uploads and timers that the sender starts call it again when they end
  function kick() {
    if (!closed) passes();
  }

  // A new `about` of the person replaces their refused ones
  const dropReplaced = async (item) => {
    if (item.type !== 'about' || item.auto) return;
    for (const other of queuedIn(item.chat)) {
      const isOwn = other.type === 'about' && !other.received;
      if (isOwn && other.state === 'failed') await drop(other);
    }
  };

  // The `about` a new one replaces: the newest own one still waiting
  const priorAbout = (chat) => {
    const isWaiting = (item) =>
      item.type === 'about' && !item.received && item.state === 'pending';
    const newest = queuedIn(chat).filter(isWaiting).sort(byOrder).at(-1);
    return newest?.opId ?? '';
  };

  // An added item has a later order and goes in a later batch: only a
  // cancel or a retry makes the pass start again
  const add = async (input) => {
    const item = itemOf(input);
    await dropReplaced(item);
    await persist(item);
    itemsOf(item.chat).set(item.opId, item);
    changed(item.chat);
    prepareDirect(item);
    kick();
    return item;
  };

  const receivedFrom = (deviceId) =>
    [...allItems()].filter(
      (item) => item.received && item.deviceId === deviceId,
    );

  const withdrawn = async (deviceId, opId) => {
    const item = receivedFrom(deviceId).find((item) => item.opId === opId);
    const isOffer = isDirectScope(item?.chat ?? '') && item.type !== 'keys';
    if (!isOffer) return;
    if (item.bring) return;
    if (await drop(item)) changed(item.chat);
  };

  const keep = async (deviceId, items, mode = 'offer') => {
    const offered = new Map();
    for (const item of items) {
      if (!offered.has(item.opId)) offered.set(item.opId, item);
    }
    const touched = new Set();
    const fits = bounded();
    const count = (item) => fits(item.chat, JSON.stringify(item.text).length);
    for (const item of receivedFrom(deviceId)) {
      const isSame = offered.get(item.opId)?.text === item.text;
      const isDirect = mode === 'direct' || isDirectScope(item.chat);
      const stays = isDirect && mode !== 'deny' && !offered.has(item.opId);
      if (isSame || stays || item.bring) {
        count(item);
        offered.delete(item.opId);
      } else if (await drop(item)) {
        touched.add(item.chat);
      }
    }
    for (const given of offered.values()) {
      if (closed || chats.get(given.chat)?.has(given.opId) || !count(given)) {
        continue;
      }
      const item = itemOf({ ...given, deviceId, received: true });
      if (remote(item.chat) && item.userId !== userId) {
        if (item.type === 'restore') continue;
        if (await heldOf(item.chat)) continue;
        if (closed) return [];
        item.attempted = true;
        item.bring = true;
      }
      await persist(item);
      if (closed) return [];
      itemsOf(item.chat).set(item.opId, item);
      touched.add(item.chat);
    }
    for (const chat of touched) changed(chat);
    if (touched.size) kick();
    const kept = ({ chat, opId, text }) =>
      chats.get(chat)?.get(opId)?.text === text;
    return items.filter(kept).map((item) => item.opId);
  };

  // A received item stays a week at most; its author's device offers it
  // again at the next link
  const expire = async () => {
    const before = Date.now() - KEEP_MS;
    for (const items of [...chats.values()]) {
      for (const item of [...items.values()]) {
        const isOld = item.received && !item.bring && item.order < before;
        const isDropped = isOld ? await drop(item) : false;
        if (isDropped) changed(item.chat);
      }
    }
  };

  const retry = async (chat, opId) => {
    const item = chats.get(chat)?.get(opId);
    if (item === undefined || item.state !== 'failed') return false;
    if (!item.replay && !remote(chat) && isUnsendable(item.code)) {
      item.text = '';
      item.keyId = '';
      item.attempted = false;
      item.filed = null;
      item.staged = item.files.length === 0;
    }
    item.state = 'pending';
    item.code = '';
    item.waits = '';
    item.rekeyed = 0;
    await persist(item);
    bump(chat);
    waits.delete(chat);
    holds.delete(opId);
    changed(chat);
    if (item.text === '') prepareDirect(item);
    else await sendDirect(item);
    kick();
    return true;
  };

  const renew = async (chat) => {
    const key = await listSealing(chat, null);
    if (key.error !== undefined) throw key.error;
    kick();
  };

  // The roster of the chat is whole or stopped with a problem: what
  // waited for it or for the key of a member is tried now
  const wake = (chat) => {
    for (const item of queuedIn(chat)) {
      if (ROSTER_WAITS.includes(item.waits)) holds.delete(item.opId);
    }
    kick();
  };

  const reconnected = () => {
    waits.clear();
    holds.clear();
    kick();
  };

  const close = () => {
    closed = true;
    if (timer !== null) timers.clear(timer);
    timer = null;
    chats.clear();
    replays.clear();
    generations.clear();
    waits.clear();
    holds.clear();
    placing.clear();
    unplaced.length = 0;
    uploads.clear();
  };

  return {
    open,
    add,
    keep: (...args) => receiving(() => keep(...args)),
    pending,
    pendingKey,
    withdrawn,
    expire,
    cancel,
    retry,
    confirm,
    conflict,
    recover,
    resume,
    forget,
    list,
    priorAbout,
    foundingOf,
    waiting,
    offers,
    kick,
    renew,
    wake,
    reconnected,
    close,
  };
};

export { createChatOutbox };
