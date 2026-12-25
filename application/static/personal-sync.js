import { coded, fail, unb64u } from './canonical.js';
import { checkRelay, createRelayUnit } from './relay-unit.js';
import { randomId } from './ids.js';
import { personalScope } from './scopes.js';
import { productId, productRecord } from './storage-schema.js';
import { storageProducts } from './storage-products.js';
import { protectedNamespace } from './protected-records.js';
import { nameKey, nameOf, personalKey } from './account-keys.js';
import { trustedOf } from './chat-heads.js';
import { createChatOutbox } from './chat-outbox.js';
import { categoryOf, checkValue, isOutgoingFile } from './personal-registry.js';
import { filesOf, isFileField, isFileItem } from './personal-registry.js';
import { isPaged, newestOf } from './personal-registry.js';
import { isBlockedValue, targetOf } from './personal-merge.js';
import { queueLock } from './queue-lock.js';
import { latestTime, merge } from './globalstorage.js';
import {
  isRecordId,
  createPersonalEntry,
  createCheckpoint,
  readPersonalEntry,
  verifyPersonalEntry,
  openPersonalEntry,
  liveOf,
  isPlaced,
  checkIndex,
  isCheckpointDue,
  stampOf,
  changeOf,
  writtenOf,
  restOf,
  isEmpty,
  valueOf,
} from './personal-list.js';

const LOG = 'chat-entry';
const RECORD = 'personal-record';
const META = '.list';
const NEWEST = 'newest';
const INDEX_PAGE = 256;
const READ_NAMES = 64;
const READ_PAGE = 128;
const QUEUED_PAGE = 128;
const MAX_BATCH = 256;
const MAX_ITEMS = 512;
const MAX_TARGETS = 256;
const MAX_MOVES = 3;
const FILE_KEY_BYTES = 32;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 60 * 1000;
const BLOCKS = 'blocked-contacts';
const DRAFTS = 'drafts';
const QUIET = ['sync/offline', 'auth/required', 'personal/off'];
const NO_FILES = { release: async () => {} };
const AGAIN = ['personal/broken', 'personal/erased'];
const TEMPORARY = ['', 'ETIMEOUT', 'chats/rate', 'personal/moved'];

const codeOf = (error) => (typeof error?.code === 'string' ? error.code : '');

const isObject = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isPortable = (entity) => categoryOf(entity)?.scope === 'portable';

const collectionOf = (id) => id.slice(0, id.indexOf(':'));

const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const stored = (entity, id, value) =>
  isPaged(entity) ? { ...value, [NEWEST]: newestOf(entity, id, value) } : value;

const shown = (data) => {
  if (data === null || !Object.hasOwn(data, NEWEST)) return data;
  const value = { ...data };
  delete value[NEWEST];
  return value;
};

// `seq`, `live` and `state` are the living `set` of the node, `pending`
// the own change not stored yet; `removed` waits to remove the living
// one, and the change goes alone after it
const blankRecord = (id, name) => ({
  id,
  name,
  seq: 0,
  live: '',
  state: {},
  pending: {},
  removed: false,
  rev: 0,
});

const writtenState = (record) =>
  record.removed ? record.pending : writtenOf(record.state, record.pending);

const recordValue = (record) => valueOf(writtenState(record));

const isRemoving = (record) => record.removed && record.seq > 0;

// A removal before the node holds the record waits for the seq of the
// first `set`, which may be on its way
const isUnplaced = (record) => record.removed && record.seq === 0;

const isWaiting = (record) => record.removed || !isEmpty(record.pending);

// An item that went out carries the state it was sealed with
const isUnsent = (item) => item.state === 'pending' && !item.attempted;

const isSendable = (record) =>
  isRemoving(record) || (!record.removed && !isEmpty(record.pending));

// The fields that differ from the value now; `null` clears one
const changedFields = (value, fields) => {
  const now = value ?? {};
  const result = {};
  for (const name of Object.keys(fields)) {
    const isNew = fields[name] === null ? name in now : true;
    if (isNew && !isSame(now[name], fields[name])) result[name] = fields[name];
  }
  return Object.keys(result).length === 0 ? null : result;
};

const checkFields = (entity, fields) => {
  for (const name of Object.keys(fields)) {
    const value = fields[name];
    if (value !== null && !checkValue(entity, name, value)) {
      fail('personal/invalid');
    }
  }
};

// The files a record names: a new one by its hold, a sent one by its blob
const wantedOf = (record) => {
  const value = isRemoving(record) ? null : recordValue(record);
  const entity = collectionOf(record.id);
  const wanted = [];
  for (const field of Object.keys(value ?? {})) {
    const file = value[field];
    const isFile = isOutgoingFile(file) || isFileItem(file);
    if (isFile && isFileField(entity, field)) wanted.push({ field, file });
  }
  return wanted;
};

const isGiven = (given, { field, file }) =>
  given.field === field &&
  (isOutgoingFile(file)
    ? given.local === file.local
    : given.blob === file.blob);

const isSameFiles = (given, wanted) =>
  given.length === wanted.length &&
  wanted.every((item) => given.some((one) => isGiven(one, item)));

const isFiledFor = (record, item) => isSameFiles(item.files, wantedOf(record));

// A new file of the own change is shown with its hold until the node
// holds the record; only a sent file comes from the node
const checkNew = (changed, hasFiles) => {
  for (const name of Object.keys(changed)) {
    const value = changed[name];
    if (isFileItem(value) || (isOutgoingFile(value) && !hasFiles)) {
      fail('personal/files');
    }
  }
};

// The fields of the own change a `set` holds under their own stamp: a
// file there is the sealed form of the one sent
const unheldOf = (state, pending) => {
  const rest = {};
  for (const name of Object.keys(pending)) {
    const own = pending[name]?.$lww;
    const held = state[name]?.$lww;
    const isHeld =
      own !== undefined &&
      held !== undefined &&
      own.time === held.time &&
      own.replica === held.replica;
    if (!isHeld) rest[name] = pending[name];
  }
  return rest;
};

// What is left of the own change once the node holds the own `set`
const restAfter = (state, pending) => restOf(state, unheldOf(state, pending));

// The files a `set` names and every digest stored for them
const filedOf = (record, item) => {
  const filed = isRemoving(record) ? null : item.filed;
  return { blobs: filed?.blobs ?? [], parts: filed?.parts ?? 0 };
};

// The written state with each file of the item in its sealed form
const sealedState = (record, item) => {
  const state = { ...writtenState(record) };
  for (let at = 0; at < item.files.length; at++) {
    const { field } = item.files[at];
    const { $lww } = state[field];
    state[field] = { $lww: { ...$lww, value: item.filed.files[at] } };
  }
  return state;
};

const shapeOf = (mutation) => {
  if (!isObject(mutation)) fail('personal/shape');
  const { entity, target, fields, gone } = mutation;
  if (!isPortable(entity)) fail('personal/entity');
  const isTarget = isRecordId(target) && collectionOf(target) === entity;
  if (!isTarget) fail('personal/target');
  if (gone === true && fields === undefined) return { entity, target, gone };
  const isFields = isObject(fields) && Object.keys(fields).length > 0;
  if (!isFields) fail('personal/shape');
  checkFields(entity, fields);
  return { entity, target, fields };
};

const brief = ({ entry, parsed }) => ({
  seq: entry.seq,
  type: parsed.header.type,
  name: parsed.header.name,
  prev: parsed.header.prev,
});

const checkpointOf = ({ entry, parsed }) => ({
  seq: entry.seq,
  period: entry.period,
  prev: parsed.header.prev,
  live: parsed.live,
});

// The worker's copy of the personal list `personal:<userId>`: records
// opened from the node's entries, the own changes as CRDT deltas until
// the node holds them, and the values the tabs read. A new copy reads
// the index once (PD3), later only the entries after its head
const createPersonalSync = (options) => {
  const { storage, node, account, files = null } = options;
  const { recordOf = async () => null } = options;
  const { nodeName = async () => '' } = options;
  const { broadcast = () => {}, report = () => {} } = options;
  const { now = Date.now, timers } = options;
  const products = storageProducts(storage);
  let active = null;
  let status = { state: 'off', code: '' };
  let stream = randomId();
  let seq = 0;
  const blocks = new Map();

  const announce = (entities, ids) => {
    seq++;
    broadcast('personal/changed', { entities, ids, stream, seq });
  };

  // Applied records are told to the tabs a page at a time, and what was
  // applied before a sync broke off is told as well
  const tellerOf = () => {
    const ids = new Set();
    const flush = () => {
      if (ids.size === 0) return;
      const changed = [...ids];
      ids.clear();
      announce([...new Set(changed.map(collectionOf))], changed);
    };
    const add = (id) => {
      if (id === null) return;
      ids.add(id);
      if (ids.size >= READ_PAGE) flush();
    };
    return { add, flush };
  };

  const view = () => {
    const base = { ...status, stream, seq };
    if (active === null) return base;
    const { scope, userId, deviceId } = active;
    return { ...base, scope, userId, deviceId };
  };

  const publish = (next) => {
    status = next;
    broadcast('personal/state', view());
  };

  const ready = (expected) => {
    const current = active;
    if (current === null || status.state === 'off') fail('personal/off');
    const isOther =
      expected !== undefined &&
      (expected.scope !== current.scope ||
        expected.deviceId !== current.deviceId);
    if (isOther) fail('personal/changed');
    return current;
  };

  const call = (method, args) => node.call(method, args);

  const rowScope = (current) => `local:${RECORD}:${current.userId}`;

  const readRow = async (current, name) => {
    const where = { entity: RECORD, scope: rowScope(current) };
    const found = await products.read(name, where);
    return found?.data ?? null;
  };

  const dropProduct = async (entity, scope, id) => {
    const key = productId(entity, scope, id);
    if (await storage.has(key)) await storage.delete(key, { entity, scope });
  };

  const readValue = async (current, entity, id) => {
    const where = { entity, scope: current.namespace };
    const found = await products.read(id, where);
    return shown(found?.data ?? null);
  };

  const writeValue = async (current, id, value) => {
    const entity = collectionOf(id);
    if (blocks.has(id)) blocks.set(id, isBlockedValue(value));
    if (value === null) {
      await dropProduct(entity, current.namespace, id);
      return;
    }
    const data = stored(entity, id, value);
    const scope = current.namespace;
    await products.set(entity, scope, id, data, { sync: 'local' });
  };

  // A record and its value change together, under the lock
  const keepRecord = async (current, record) => {
    const scope = rowScope(current);
    if (record.seq === 0 && !isWaiting(record)) {
      await dropProduct(RECORD, scope, record.name);
    } else {
      const queued = isWaiting(record) ? record.rev : 0;
      const data = { ...record, queued };
      await products.set(RECORD, scope, record.name, data, { sync: 'local' });
    }
    await writeValue(current, record.id, recordValue(record));
  };

  const readMeta = (current) => readRow(current, META);

  const writeMeta = (current, meta) =>
    products.set(RECORD, rowScope(current), META, meta, { sync: 'local' });

  const signer = async (current) => {
    const own = await account();
    const isSameDevice =
      own !== null &&
      own.userId === current.userId &&
      own.deviceId === current.deviceId;
    if (!isSameDevice) fail('personal/changed');
    return own;
  };

  // Keys of each number and the key of names, derived once
  const materialOf = async (current, number) => {
    let found = current.materials.get(number);
    if (found === undefined) {
      const own = await signer(current);
      const seed = await own.seed(number);
      found = personalKey(seed, current.userId, number);
      current.materials.set(number, found);
      found.catch(() => current.materials.delete(number));
    }
    return found;
  };

  const namesOf = async (current) => {
    if (current.names === null) {
      const own = await signer(current);
      current.names = nameKey(await own.seed(0), current.userId);
    }
    return current.names;
  };

  const nameFor = async (current, id) => nameOf(await namesOf(current), id);

  const recordOfId = async (current, id) => {
    const name = await nameFor(current, id);
    const found = await readRow(current, name);
    return found ?? blankRecord(id, name);
  };

  const parsedOf = async (entry, state) => {
    const parsed = readPersonalEntry(entry.content.op);
    if (parsed.header.opId !== entry.operation) fail('personal/index');
    await verifyPersonalEntry(parsed, state, entry.period);
    return parsed;
  };

  const openOf = async (current, parsed) => {
    const material = await materialOf(current, parsed.header.number);
    const names = await namesOf(current);
    return openPersonalEntry(parsed, material, names);
  };

  // Links are checked by the copy against the head the node gives
  const storePage = async (current, page) => {
    try {
      const head = trustedOf(page.head);
      const { entries } = page;
      await current.copy.store({ entries, head }, { erasures: true });
      return page.entries.filter((entry) => 'content' in entry);
    } catch (error) {
      const code = codeOf(error);
      if (code === 'EREWRITTEN' || code === 'EUNTRUSTED') {
        fail('personal/index');
      }
      throw error;
    }
  };

  // The items of a record not sent yet are cancelled; a removal ends here
  // when none went out, else the record waits for its first `set` to come
  // back with its seq
  const settleRemoval = async (current, record) => {
    let isOut = false;
    for (const item of current.outbox.list(current.scope)) {
      if (item.target !== record.id) continue;
      const isCancelled = await current.outbox.cancel(item.chat, item.opId);
      if (!isCancelled) isOut = true;
    }
    if (!isOut) await keepRecord(current, { ...record, removed: false });
    return isOut;
  };

  // The files of a new item: a new one as it is held, a sent one copied
  // from the living `set` by its address, without bytes or a new key
  const givenOf = async (current, record) => {
    const given = [];
    for (const { field, file } of wantedOf(record)) {
      if (isOutgoingFile(file)) {
        given.push({ ...file, field });
        continue;
      }
      if (files === null || record.live === '') fail('personal/files');
      const from = { chat: current.scope, operation: record.live };
      const copied = await files.copy(current.scope, { ...file, from });
      given.push({ ...copied, field, blob: file.blob });
    }
    return given;
  };

  const isFiledOut = (item) =>
    item.state === 'pending' && item.attempted && item.files.length > 0;

  // One waiting item for a record, sealed on what the record holds when
  // it goes; one with other files or a failed one gives way, and the
  // next change waits while a `set` with files is out
  const enqueue = async (current, record) => {
    if (!isWaiting(record)) return;
    if (isUnplaced(record)) {
      const isOut = await settleRemoval(current, record);
      if (isOut) current.outbox.kick();
      return;
    }
    const items = current.outbox
      .list(current.scope)
      .filter((item) => item.target === record.id);
    const unsent = items.find(isUnsent);
    const isKept = unsent !== undefined && isFiledFor(record, unsent);
    if (isKept || items.some(isFiledOut)) {
      current.outbox.kick();
      return;
    }
    for (const item of items) {
      const isGone = item === unsent || item.state === 'failed';
      if (isGone) await current.outbox.cancel(current.scope, item.opId);
    }
    const given = await givenOf(current, record).catch((error) => {
      if (!QUIET.includes(codeOf(error))) report(error);
      return null;
    });
    if (given === null) {
      current.deferred.add(record.id);
      return;
    }
    current.deferred.delete(record.id);
    await current.outbox.add({
      opId: randomId(),
      chat: current.scope,
      type: 'set',
      target: record.id,
      deviceId: current.deviceId,
      files: given,
    });
  };

  // Records whose item could not be made, or gave way to other files,
  // are queued again when the outbox changes and on a connection
  const enqueueOf = async (current, id) => {
    if (active !== current) return;
    await enqueue(current, await recordOfId(current, id));
  };

  const retry = async (current) => {
    for (const id of [...current.deferred]) {
      if (active !== current) return;
      current.deferred.delete(id);
      await current.lock(() => enqueueOf(current, id));
    }
  };

  // A `set` is the living state; the own pending change stays on top,
  // less what the own `set` already holds
  const applySet = async (current, parsed, entrySeq, content) => {
    const { header } = parsed;
    const known = await readRow(current, header.name);
    const record = known ?? blankRecord(content.name, header.name);
    const isOwn = header.deviceId === current.deviceId;
    const { state } = content;
    const pending = isOwn ? restAfter(state, record.pending) : record.pending;
    const live = header.opId;
    const next = { ...record, seq: entrySeq, live, state, pending };
    await keepRecord(current, next);
    if (isOwn) await enqueue(current, next);
  };

  const applyRemove = async (current, parsed) => {
    const known = await readRow(current, parsed.header.name);
    if (known === null) return;
    const next = { ...known, seq: 0, live: '', state: {}, removed: false };
    await keepRecord(current, next);
    await enqueue(current, next);
  };

  const applyEntry = async (current, parsed, entrySeq) => {
    const { type } = parsed.header;
    if (type === 'checkpoint') return null;
    const content = await openOf(current, parsed);
    if (type === 'set') await applySet(current, parsed, entrySeq, content);
    else await applyRemove(current, parsed);
    return content.name;
  };

  const readIndex = async () => {
    const index = new Map();
    let after = '';
    let head = null;
    for (;;) {
      const page = await call('personal/index', { after, limit: INDEX_PAGE });
      if (head !== null && page.head.seq !== head.seq) fail('personal/moved');
      head = page.head;
      for (const item of page.names) index.set(item[0], item[1]);
      if (!page.next) {
        return { index, head, checkpoint: page.checkpoint };
      }
      after = page.next;
    }
  };

  // The entries from `from` to the head in order, stored in the copy and
  // verified; skip paths that come along are only stored
  const eachLater = async (current, from, head, state, task) => {
    let after = from - 1;
    const known = (await current.copy.head()).seq;
    while (after < head.seq) {
      const args = { chat: current.scope, after, limit: READ_PAGE, known };
      const page = await call('chats/read', args);
      if (page.head.seq !== head.seq) fail('personal/moved');
      const entries = await storePage(current, page);
      const start = after;
      for (const entry of entries) {
        if (entry.seq !== after + 1) continue;
        if (entry.erased) fail('personal/erased');
        await task({ entry, parsed: await parsedOf(entry, state) });
        after = entry.seq;
      }
      if (after === start) fail('personal/index');
    }
  };

  const eachRecord = async function* (current) {
    for await (const row of products.scan(RECORD, rowScope(current))) {
      if (row !== null && row.id !== META) yield row.data;
    }
  };

  const heldSeqs = async (current) => {
    const held = new Map();
    for await (const record of eachRecord(current)) {
      if (record.seq > 0) held.set(record.name, record.seq);
    }
    return held;
  };

  const dropMissing = async (current, index, told) => {
    for await (const record of eachRecord(current)) {
      if (record.seq === 0 || index.has(record.name)) continue;
      const next = { ...record, seq: 0, live: '', state: {}, removed: false };
      await keepRecord(current, next);
      told.add(record.id);
    }
  };

  // Living entries the device lacks, 64 names a call, applied as they come
  const readLiving = async (current, wanted, head, state, told) => {
    for (let at = 0; at < wanted.length; at += READ_NAMES) {
      const missing = new Map(wanted.slice(at, at + READ_NAMES));
      while (missing.size > 0) {
        const names = [...missing.keys()];
        const page = await call('personal/read', { names });
        if (page.head.seq !== head.seq) fail('personal/moved');
        const entries = await storePage(current, page);
        for (const entry of entries) {
          if (entry.erased) continue;
          const parsed = await parsedOf(entry, state);
          const { name, type } = parsed.header;
          if (missing.get(name) !== entry.seq) continue;
          if (type !== 'set') fail('personal/index');
          const task = () => applyEntry(current, parsed, entry.seq);
          told.add(await current.lock(task));
          missing.delete(name);
        }
        if (missing.size === names.length) fail('personal/index');
      }
    }
  };

  // PD3: the whole index, checked at the newest checkpoint; only living
  // entries are read, and only those the device does not hold
  const fullSync = async (current, told) => {
    const { state } = await signer(current);
    const { index, head, checkpoint } = await readIndex();
    const later = [];
    let point = null;
    const from = Math.max(checkpoint, 1);
    await eachLater(current, from, head, state, async (item) => {
      if (item.entry.seq === checkpoint) point = checkpointOf(item);
      else later.push(brief(item));
    });
    const isPoint = point !== null && point.live !== null;
    if (checkpoint > 0 && !isPoint) fail('personal/index');
    await checkIndex({ index, checkpoint: point, later });
    const held = (await readMeta(current))?.reset
      ? new Map()
      : await heldSeqs(current);
    const wanted = [];
    for (const [name, at] of index) {
      if (held.get(name) !== at) wanted.push([name, at]);
    }
    await readLiving(current, wanted, head, state, told);
    await current.lock(async () => {
      await dropMissing(current, index, told);
      await writeMeta(current, { seq: head.seq, checkpoint: point });
    });
  };

  // The entries after the own head, each following the held record; a
  // gap or an erased entry reads the whole index again
  const laterSync = async (current, meta, told) => {
    const { state } = await signer(current);
    const first = await call('personal/index', { after: '', limit: 1 });
    const { head, checkpoint } = first;
    if (head.seq < meta.seq) fail('personal/index');
    const isBehind = meta.seq < checkpoint;
    if (isBehind) {
      await fullSync(current, told);
      return;
    }
    let point = meta.checkpoint;
    const apply = async (item) => {
      const { entry, parsed } = item;
      const { type, name, prev } = parsed.header;
      if (type === 'checkpoint') {
        point = checkpointOf(item);
        if (!isPlaced(point)) fail('personal/index');
      } else {
        const record = await readRow(current, name);
        if ((record?.seq ?? 0) !== prev) fail('personal/broken');
        told.add(await applyEntry(current, parsed, entry.seq));
      }
      await writeMeta(current, { seq: entry.seq, checkpoint: point });
    };
    try {
      await eachLater(current, meta.seq + 1, head, state, (item) =>
        current.lock(() => apply(item)),
      );
    } catch (error) {
      if (!AGAIN.includes(codeOf(error))) throw error;
      await fullSync(current, told);
    }
  };

  // A full read applies living entries only: an own write that another one
  // replaced before this device read it is taken off the own change here
  const settleStored = async (current, item) => {
    const record = await recordOfId(current, item.target);
    const isPassed = isWaiting(record);
    if (isPassed) {
      const parsed = readPersonalEntry(item.text);
      if (parsed.header.type === 'set') {
        const { state } = await openOf(current, parsed);
        record.pending = restAfter(state, record.pending);
      } else if (record.seq > item.seq) {
        record.removed = false;
      }
      await keepRecord(current, record);
    }
    await current.outbox.confirm(current.scope, [item.opId]);
    if (isPassed) await enqueue(current, record);
    return isPassed ? record.id : null;
  };

  const confirmStored = async (current, told) => {
    const meta = await readMeta(current);
    const held = meta?.seq ?? 0;
    for (const item of current.outbox.waiting()) {
      if (item.seq > held) continue;
      told.add(await current.lock(() => settleStored(current, item)));
    }
  };

  const sync = async (current) => {
    for (let moves = 0; ; moves++) {
      const told = tellerOf();
      try {
        const meta = await readMeta(current);
        if (meta === null || meta.reset) await fullSync(current, told);
        else await laterSync(current, meta, told);
        await confirmStored(current, told);
        return;
      } catch (error) {
        const isMoved = codeOf(error) === 'personal/moved';
        if (!isMoved || moves >= MAX_MOVES) throw error;
      } finally {
        told.flush();
      }
    }
  };

  // Work of a session that nobody awaits; `stop` waits for it, and each
  // step ends once the session is closed
  const aside = (current, task) => {
    const work = task().catch((error) => {
      if (!QUIET.includes(codeOf(error))) report(error);
    });
    current.work.add(work);
    work.finally(() => current.work.delete(work));
  };

  const stopRetry = (current) => {
    clearTimeout(current.retry?.timer);
    current.retry = null;
  };

  // A read that breaks off while connected is made again, up to a minute
  // apart; a refusal waits for the next connection
  const retryLater = (current, code) => {
    const longer = Math.min((current.retry?.delay ?? 0) * 2, MAX_RETRY_MS);
    stopRetry(current);
    const isTemporary = TEMPORARY.includes(code);
    if (!isTemporary || active !== current || !node.online()) return;
    const delay = Math.max(longer, RETRY_MS);
    const again = () => aside(current, reconnected);
    current.retry = { delay, timer: setTimeout(again, delay) };
  };

  const syncing = (current) => {
    if (active !== current || !node.online()) return Promise.resolve();
    if (current.syncing !== null) {
      current.again = true;
      return current.syncing;
    }
    const run = async () => {
      try {
        let isAgain = true;
        while (isAgain) {
          current.again = false;
          await sync(current);
          isAgain = current.again && active === current;
        }
        stopRetry(current);
      } catch (error) {
        retryLater(current, codeOf(error));
        throw error;
      }
    };
    current.syncing = run().finally(() => {
      current.syncing = null;
    });
    return current.syncing;
  };

  // PD2 after own writes: `live` of the held index at the head it was
  // taken at; on `entry/prior` taken again, then left to the next write
  const takeCheckpoint = (current, own) =>
    current.lock(async () => {
      if (active !== current) return null;
      const meta = await readMeta(current);
      if (meta === null) return null;
      const isDue = isCheckpointDue(meta.checkpoint, own.state, now());
      if (!isDue) return null;
      const live = await liveOf(await heldSeqs(current));
      return { prev: meta.seq, live };
    });

  const placeCheckpoint = async (current) => {
    for (let tries = 0; tries < MAX_MOVES; tries++) {
      if (active !== current) return;
      const own = await signer(current);
      const taken = await takeCheckpoint(current, own);
      if (taken === null) return;
      const created = await createCheckpoint({
        userId: current.userId,
        deviceId: current.deviceId,
        signPrivate: own.signPrivate,
        number: own.state.number,
        record: await recordOf(),
        ...taken,
      });
      const ops = [created.text];
      const reply = await call('chats/append', { chat: current.scope, ops });
      const result = reply.results[0];
      await syncing(current);
      if (result?.code !== 'entry/prior') return;
    }
  };

  const afterStored = (current) => {
    aside(current, async () => {
      await syncing(current);
      await placeCheckpoint(current);
    });
  };

  // The basis of an item: the key number, the living `set` and the change
  const basisOf = async (current, item) => {
    const own = await signer(current);
    const record = await recordOfId(current, item.target);
    return `${own.state.number}:${record.seq}:${record.rev}`;
  };

  // An item sealed anew was not taken by the node
  const unplaced = async (current, item) => {
    const record = await recordOfId(current, item.target);
    if (isUnplaced(record)) await settleRemoval(current, record);
  };

  // The whole state the record holds now, on its living `set`; a removal
  // goes first and the change after it
  const sealOf = async (current, item) => {
    const own = await signer(current);
    const record = await recordOfId(current, item.target);
    if (isUnplaced(record)) await current.lock(() => unplaced(current, item));
    if (!isSendable(record)) fail('chats/conflict');
    const isFiled = isRemoving(record) || isFiledFor(record, item);
    if (!isFiled) {
      current.deferred.add(record.id);
      fail('chats/conflict');
    }
    const { number } = own.state;
    const created = await createPersonalEntry({
      userId: current.userId,
      deviceId: current.deviceId,
      signPrivate: own.signPrivate,
      opId: item.opId,
      type: isRemoving(record) ? 'remove' : 'set',
      clear: record.id,
      state: isRemoving(record)
        ? writtenState(record)
        : sealedState(record, item),
      prev: record.seq,
      number,
      ...filedOf(record, item),
      material: await materialOf(current, number),
      nameKey: await namesOf(current),
      record: await recordOf(),
    });
    return created.text;
  };

  const outboxOf = (current) =>
    createChatOutbox({
      storage,
      userId: current.userId,
      scope: `local:chat-outbox:${current.scope}`,
      signer: () => fail('personal/sealer'),
      seenOf: async () => 0,
      keysOf: () => fail('personal/sealer'),
      files: files ?? NO_FILES,
      node: {
        online: () => node.online(),
        append: (chat, ops) => call('chats/append', { chat, ops }),
      },
      sealer: {
        basisOf: (item) => basisOf(current, item),
        seal: (item) => sealOf(current, item),
      },
      changed: () => {
        if (current.deferred.size > 0) aside(current, () => retry(current));
      },
      refused: (code) => broadcast('personal/refused', { code }),
      stored: () => afterStored(current),
      refreshChat: () => syncing(current),
      report,
      timers,
    });

  const nextTime = (current, record) => {
    const latest = latestTime(writtenState(record));
    current.time = Math.max(now(), current.time + 1, latest + 1);
    return current.time;
  };

  // A change goes to the record at once and to the node by the outbox
  const apply = async (current, shape) => {
    const record = await recordOfId(current, shape.target);
    const before = recordValue(record);
    let next;
    if (shape.gone) {
      if (before === null) return 'unchanged';
      next = { ...record, removed: true, pending: {} };
    } else {
      const changed = changedFields(before, shape.fields);
      if (changed === null) return 'unchanged';
      checkNew(changed, files !== null);
      const stamp = stampOf(nextTime(current, record), current.deviceId);
      const pending = merge(record.pending, changeOf(changed, stamp));
      next = { ...record, pending };
    }
    next.rev = record.rev + 1;
    await keepRecord(current, next);
    await enqueue(current, next);
    return 'committed';
  };

  const queryPaged = async (current, entity, after, count) => {
    if (after !== undefined && typeof after !== 'string') {
      fail('personal/shape');
    }
    const scope = current.namespace;
    const paged = { entity, scope, sort: NEWEST, limit: count };
    if (after !== undefined) paged.where = { [NEWEST]: { gt: after } };
    const found = await storage.query(paged);
    const records = found.items.map(productRecord).filter(Boolean);
    const items = records.map(({ id, data }) => ({ id, value: shown(data) }));
    const isFull = records.length === count;
    return { items, next: isFull ? records.at(-1).data[NEWEST] : null };
  };

  const pageOf = async (current, args) => {
    const { entity, target, targets, limit = 256, after } = args;
    if (!isPortable(entity)) fail('personal/entity');
    if (targets !== undefined) {
      const isList = Array.isArray(targets) && targets.length <= MAX_TARGETS;
      if (!isList || !targets.every(isRecordId)) fail('personal/shape');
      const items = [];
      for (const id of targets) {
        items.push({ id, value: await readValue(current, entity, id) });
      }
      return { items, next: null };
    }
    if (isRecordId(target)) {
      const value = await readValue(current, entity, target);
      return { items: [{ id: target, value }], next: null };
    }
    const count = Math.min(Math.max(1, limit), MAX_ITEMS);
    if (isPaged(entity)) return queryPaged(current, entity, after, count);
    const scope = current.namespace;
    const request = { entity, scope, cursor: after, limit: count };
    const found = await storage.query(request);
    const records = found.items.map(productRecord).filter(Boolean);
    const items = records.map(({ id, data }) => ({ id, value: data }));
    return { items, next: found.cursor };
  };

  const query = async (args = {}) => {
    const current = ready(args.expected);
    const page = await pageOf(current, args);
    const { entity } = args;
    if (entity !== 'recordings' && entity !== 'profile') return page;
    for (const item of page.items) {
      if (filesOf(entity, item.value).length === 0) continue;
      const record = await recordOfId(current, item.id);
      if (active !== current) fail('personal/changed');
      const value = recordValue(record);
      item.value = filesOf(entity, value).length
        ? { ...value, operation: record.live }
        : value;
    }
    return page;
  };

  const mutate = async (args) => {
    const current = ready(args?.expected);
    const isBatch = isObject(args) && Array.isArray(args.batch);
    const mutations = isBatch ? args.batch : [args];
    const isSized = mutations.length > 0 && mutations.length <= MAX_BATCH;
    if (!isSized) fail('personal/shape');
    const shapes = mutations.map(shapeOf);
    const done = [];
    for (const shape of shapes) {
      if (active !== current) fail('personal/changed');
      const state = await current.lock(() => apply(current, shape));
      done.push({ id: shape.target, state });
    }
    const ids = done
      .filter((item) => item.state === 'committed')
      .map((item) => item.id);
    if (ids.length > 0) announce([...new Set(ids.map(collectionOf))], ids);
    return isBatch ? done : done[0];
  };

  // Fields the record does not have yet; with `wholeRecord` only into a
  // record that has no value
  const fillMissing = async (mutation, expected, options = {}) => {
    const current = ready(expected);
    const shape = shapeOf(mutation);
    if (shape.gone) fail('personal/shape');
    const fill = async () => {
      const record = await recordOfId(current, shape.target);
      const before = recordValue(record);
      const isWhole = options.wholeRecord === true;
      if (isWhole && before !== null) return 'unchanged';
      const fields = {};
      for (const name of Object.keys(shape.fields)) {
        const isAbsent = before?.[name] === undefined;
        if (isAbsent) fields[name] = shape.fields[name];
      }
      if (Object.keys(fields).length === 0) return 'unchanged';
      return apply(current, { ...shape, fields });
    };
    const state = await current.lock(fill);
    if (state === 'committed') announce([shape.entity], [shape.target]);
    return state;
  };

  // A send in a chat removes the draft the chat left behind
  const sent = async (chat) => {
    const current = active;
    if (current === null || status.state === 'off') return;
    const target = targetOf(DRAFTS, chat);
    const shape = { entity: DRAFTS, target, gone: true };
    const state = await current.lock(() => apply(current, shape));
    if (state === 'committed') announce([DRAFTS], [target]);
  };

  // The files the node holds for a record with the `set` that holds them,
  // as the source of a copy or a link; null before the node holds one
  const sourceOf = async (entity, target) => {
    const current = active;
    const isTarget = isRecordId(target) && collectionOf(target) === entity;
    if (current === null || !isTarget) return null;
    const record = await recordOfId(current, target);
    if (record.live === '') return null;
    const found = {};
    const value = valueOf(record.state) ?? {};
    for (const field of Object.keys(value)) {
      const isFile = isFileField(entity, field) && isFileItem(value[field]);
      if (isFile) found[field] = value[field];
    }
    if (Object.keys(found).length === 0) return null;
    const from = { chat: current.scope, operation: record.live };
    return { from, files: found };
  };

  // The key of a file the entry `operation` names by its manifest, from
  // the stored copy of the list
  const keyOf = async (chat, operation, blob) => {
    const current = active;
    if (current === null || chat !== current.scope) return null;
    const found = await current.copy.find(operation);
    if (found === null || found.erased) return null;
    const { state } = await signer(current);
    const parsed = await parsedOf(found, state);
    if (parsed.header.type !== 'set') return null;
    const content = await openOf(current, parsed);
    const value = valueOf(content.state);
    const files = filesOf(collectionOf(content.name), value);
    const file = files.find((item) => item.blob === blob);
    return file?.key ? unb64u(file.key, FILE_KEY_BYTES) : null;
  };

  const loadBlock = async (current, id) => {
    if (active !== current) return;
    const value = await readValue(current, BLOCKS, id);
    if (active !== current || blocks.get(id) !== null) return;
    const blocked = isBlockedValue(value);
    blocks.set(id, blocked);
    if (!blocked) announce([BLOCKS], []);
  };

  // While its record is read a contact counts as blocked
  const isBlocked = (peer, userId) => {
    const current = active;
    if (current?.userId !== userId) return false;
    const id = targetOf(BLOCKS, peer);
    const known = blocks.get(id);
    if (known !== undefined) return known !== false;
    blocks.set(id, null);
    aside(current, () => loadBlock(current, id));
    return true;
  };

  // Whether the record of the contact is read; asking starts the read
  const isBlockKnown = (peer, userId) => {
    if (active?.userId !== userId) return false;
    isBlocked(peer, userId);
    return blocks.get(targetOf(BLOCKS, peer)) !== null;
  };

  const readBlock = async (peer, userId) => {
    const current = active;
    if (current?.userId !== userId) return;
    const id = targetOf(BLOCKS, peer);
    if (!blocks.has(id)) blocks.set(id, null);
    if (blocks.get(id) === null) await loadBlock(current, id);
  };

  // Records whose change waits, after a restart: the outbox may have
  // lost the item between the two writes
  const enqueueQueued = async (current) => {
    const where = { queued: { gt: 0 } };
    const scope = rowScope(current);
    let cursor;
    do {
      const request = { entity: RECORD, scope, where, cursor };
      const page = await storage.query({ ...request, limit: QUEUED_PAGE });
      for (const item of page.items) {
        const row = productRecord(item);
        if (row !== null) {
          await current.lock(() => enqueue(current, row.data));
        }
      }
      cursor = page.cursor;
    } while (cursor !== null && cursor !== undefined);
  };

  const recover = async (name, progress = {}, save = async () => {}) => {
    const current = ready();
    const { scope: chat, copy, deviceId, outbox } = current;
    const check = () => {
      if (active !== current || name !== current.node || !node.online()) {
        fail('sync/offline');
      }
    };
    check();
    await current.syncing?.catch(() => {});
    const { state } = await signer(current);
    const parse = async (entry) => {
      const parsed = await parsedOf(entry, state);
      return parsed.header.type === 'checkpoint' ? null : parsed;
    };
    const read = (known) => call('chats/read', { chat, known, limit: 1 });
    const find = async (ops) =>
      (await call('chats/find', { chat, ops })).entries;
    const replacing = await outbox.recover({
      chat,
      copy,
      deviceId,
      parse,
      read,
      find,
      check,
      before: progress.before,
      save: (before) => save({ before }),
    });
    check();
    if (!replacing) return;
    await current.lock(async () => {
      check();
      await copy.remove();
      await writeMeta(current, { reset: true });
    });
    publish({ state: 'reading', code: '' });
    await syncing(current);
    check();
    publish({ state: 'ready', code: '' });
    await outbox.resume(chat);
  };

  // On a connection and on `chats/head` of the own personal scope
  // Another storage of the node keeps another copy
  async function reconnected() {
    const current = active;
    if (current === null) return;
    const node = await nodeName();
    if (active !== current) return;
    if (node !== current.node) {
      current.node = node;
      current.copy = storage.entryCopy(LOG, current.scope, node);
    }
    try {
      await syncing(current);
      if (active !== current) return;
      if (status.state !== 'ready') publish({ state: 'ready', code: '' });
      await retry(current);
      current.outbox.reconnected();
    } catch (error) {
      const code = codeOf(error);
      if (code === 'personal/index' && active === current) {
        publish({ state: 'failed', code });
      } else if (!QUIET.includes(code)) {
        report(error);
      }
    }
  }

  const start = async () => {
    const own = await account();
    if (own === null) {
      publish({ state: 'off', code: '' });
      return;
    }
    const scope = personalScope(own.userId);
    const node = await nodeName();
    const current = {
      userId: own.userId,
      deviceId: own.deviceId,
      scope,
      namespace: await protectedNamespace(own.userId, scope),
      node,
      copy: storage.entryCopy(LOG, scope, node),
      materials: new Map(),
      names: null,
      time: 0,
      lock: queueLock(),
      syncing: null,
      again: false,
      retry: null,
      outbox: null,
      deferred: new Set(),
      work: new Set(),
    };
    current.outbox = outboxOf(current);
    await current.outbox.open();
    active = current;
    stream = randomId();
    blocks.clear();
    await enqueueQueued(current);
    // A copy is `ready` once it has read the list
    const meta = await readMeta(current);
    publish({ state: meta === null ? 'reading' : 'ready', code: '' });
    await reconnected();
  };

  const stop = async () => {
    const current = active;
    active = null;
    if (current === null) return;
    stopRetry(current);
    current.outbox.close();
    while (current.work.size > 0) await Promise.all(current.work);
    await current.lock.flush();
    await current.syncing?.catch(() => {});
    publish({ state: 'off', code: '' });
  };

  const isPending = async (id) => {
    const current = active;
    if (current === null) return false;
    return isWaiting(await recordOfId(current, id));
  };

  const restart = async () => {
    await stop();
    await start();
  };

  const kick = () => active?.outbox.kick();

  const api = { state: async () => view(), query, mutate };

  return {
    api,
    start,
    stop,
    restart,
    recover,
    reconnected,
    membershipChanged: reconnected,
    fillMissing,
    kick,
    keyOf,
    sourceOf,
    sent,
    isBlocked,
    isBlockKnown,
    readBlock,
    isPending,
    state: view,
  };
};

// The node calls of the personal list over the connection of the worker
const personalNode = (connection) => {
  const units = {
    chats: createRelayUnit('chats', 'sync/offline'),
    personal: createRelayUnit('personal', 'sync/offline'),
  };
  const call = async (method, args) => {
    const server = connection();
    if (!server?.active) throw coded('sync/offline');
    const at = method.indexOf('/');
    const unit = units[method.slice(0, at)];
    const name = method.slice(at + 1);
    const api = await unit(server);
    checkRelay(connection, server);
    const result = await api[name](args);
    checkRelay(connection, server);
    return result;
  };
  const online = () => connection()?.active === true;
  return { online, call };
};

export { createPersonalSync, personalNode };
