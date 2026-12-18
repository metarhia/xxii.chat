import { fail, hasExactKeys, isB64u, utf8 } from './canonical.js';
import {
  draftKey,
  binaryNamespace,
  readBlocks,
  readBytes,
  readChunks,
  readRange,
  stopStream,
  writeBytes,
} from './binary-io.js';
import { isChat } from './chat-entry.js';
import { createCatalog } from './file-catalog.js';
import { openChunk, sealChunk } from './file-chunks.js';
import { createDetails, sealDetails } from './file-details.js';
import { TOKEN_BYTES } from './file-links.js';
import {
  MAX_CHUNK,
  MAX_LENGTH,
  TAG_BYTES,
  chunkLength,
  chunkSizeOf,
  createManifest,
  entryOf,
  fileKeyText,
  isSealedScope,
  newFileKey,
  readFileKey,
  sealManifest,
} from './file-manifest.js';
import { PINNED, cacheLimit, planEviction } from './file-retention.js';
import { DEFAULTS, isWanted, normalizeSettings } from './file-settings.js';
import { PEER_WAIT_MS, createSources } from './file-sources.js';
import { readFile } from './file-stream.js';
import { readWatchBlob } from './file-watch.js';
import { serveMedia } from './globalstorage.js';
import { sha256Hex } from './hash.js';
import { isHex64, isRandomId, isUserId, randomId } from './ids.js';
import { queueLock } from './queue-lock.js';
import { isScope, parseScope } from './scopes.js';
import {
  findProductRecord,
  productData,
  productId,
  productRecord,
} from './storage-schema.js';

const CACHE = 'file-cache';
const USE = 'file-use';
const HOLD = 'file-hold';
const STATE = 'file-state';
const STATE_ID = 'state';
const HOUR = 60 * 60 * 1000;
const HOLD_MS = 24 * HOUR;
const TOUCH_MS = 60_000;
const PROGRESS_MS = 250;
const PAGE = 32;
const COPY_PAGE = 512;
const MAX_WAITING = 256;
const MAX_OPENED = 64;
const MAX_BLOB = MAX_CHUNK + TAG_BYTES;
const META = [
  'name',
  'mime',
  'size',
  'width',
  'height',
  'duration',
  'presentation',
  'waveform',
];

const decoder = new TextDecoder();

const isDetailsRequest = (page) => {
  if (!isHex64(page?.blob) || !isHex64(page.details)) return false;
  if (hasExactKeys(page, ['blob', 'details', 'token'])) {
    return isB64u(page.token, TOKEN_BYTES);
  }
  return (
    hasExactKeys(page, ['blob', 'details', 'chat', 'operation']) &&
    isChat(page.chat) &&
    isRandomId(page.operation)
  );
};

const isPersonalOf = (scope, userId) => {
  if (!isScope(scope)) return false;
  const parsed = parseScope(scope);
  return parsed.class === 'personal' && parsed.userId === userId;
};

const isFileScope = (lease, scope) =>
  isChat(scope) || isPersonalOf(scope, lease.userId);

const checkScope = (lease, scope) => {
  if (!isFileScope(lease, scope)) fail('files/scope');
};

const checkRoute = (lease, { chat, blob, operation }) => {
  checkScope(lease, chat);
  if (!isHex64(blob)) fail('files/blob');
  if (!isRandomId(operation)) fail('files/operation');
};

const isLength = (size) =>
  Number.isSafeInteger(size) && size > 0 && size <= MAX_LENGTH;

const metaOf = (file) => {
  const meta = {};
  for (const name of META) {
    if (file[name] !== undefined) meta[name] = file[name];
  }
  return meta;
};

const settingsOf = (value) => {
  try {
    return normalizeSettings(value ?? {});
  } catch {
    return DEFAULTS;
  }
};

const outcomeOf = (error, signal, report) => {
  if (signal.aborted) return { state: 'cancelled', code: 'file/cancelled' };
  if (error?.name === 'QuotaExceededError') {
    return { state: 'quota', code: 'file/quota' };
  }
  const code = typeof error?.code === 'string' ? error.code : 'file/failed';
  const isAway = [
    'file/unavailable',
    'file/no-key',
    'file/too-large',
    'sync/offline',
  ];
  if (isAway.includes(code)) return { state: 'unavailable', code };
  report(error);
  return { state: 'failed', code };
};

const createFileService = (options) => {
  const { storage, account, keyOf, nodeBlobs = null } = options;
  const { peers = () => [], broadcast = () => {} } = options;
  const { report = () => {}, now = Date.now } = options;
  const { binary } = storage;
  const catalog = createCatalog();
  const jobs = new Map();
  const uploads = new Set();
  const busy = new Map();
  const editCopy = queueLock();
  const waiting = { now: [], later: [] };
  let running = 0;
  let width = DEFAULTS.transfers.window;
  let current = null;
  let trimming = null;
  let swept = 0;

  const owner = async (allowGuest = false) => {
    const signal = account.signal?.();
    const own = await account();
    signal?.throwIfAborted();
    const guest = allowGuest && (own === null || own === undefined);
    if (!guest && !isUserId(own?.userId)) fail('files/no-access');
    const { userId, deviceId } = own ?? { userId: 'guest' };
    const scope = `local:files:${userId}`;
    const namespace = `protected-${await binaryNamespace(scope)}`;
    return { userId, deviceId, scope, namespace, signal };
  };

  const recordOf = (lease, entity, key) =>
    findProductRecord(storage, key, { entity, scope: lease.scope });

  const write = async (lease, entity, key, data) => {
    const id = productId(entity, lease.scope, key);
    const { scope, signal } = lease;
    const options = { entity, scope, sync: 'local', signal };
    const fields = productData(entity, key, data);
    const revision = await storage.set(id, fields, options);
    if (!revision) fail('files/changed');
    return revision;
  };

  const remove = (lease, record) =>
    storage.delete(record.recordId, {
      entity: record.entity,
      scope: lease.scope,
      revision: record.revision,
      sync: 'local',
      signal: lease.signal,
    });

  const eachRecord = async (lease, entity, where, use) => {
    let cursor;
    do {
      const query = { entity, scope: lease.scope, where, limit: PAGE };
      if (cursor) query.cursor = cursor;
      const page = await storage.query(query);
      for (const item of page.items) {
        const record = productRecord(item);
        if (record) await use(record);
      }
      cursor = page.cursor;
    } while (cursor);
  };

  const firstOf = async (lease, entity, where) => {
    const query = { entity, scope: lease.scope, where, limit: 1 };
    const { items } = await storage.query(query);
    return items.length > 0 ? productRecord(items[0]) : null;
  };

  const readState = async (lease) => {
    const record = await recordOf(lease, STATE, STATE_ID);
    const { settings, bytes } = record?.data ?? {};
    const isBytes = Number.isSafeInteger(bytes) && bytes > 0;
    return { settings: settingsOf(settings), bytes: isBytes ? bytes : 0 };
  };

  const stateOf = (lease) => {
    if (current?.userId === lease.userId) return current;
    for (const job of jobs.values()) job.controller.abort();
    const own = { userId: lease.userId, ready: null, tail: Promise.resolve() };
    own.ready = readState(lease).catch((error) => {
      if (current === own) current = null;
      throw error;
    });
    current = own;
    return own;
  };

  const serial = (lease, task) => {
    const own = stateOf(lease);
    const run = own.tail.then(task);
    own.tail = run.catch(() => {});
    return run;
  };

  const saveState = (lease, state) =>
    write(lease, STATE, STATE_ID, {
      settings: state.settings,
      bytes: state.bytes,
    });

  const changeBytes = async (lease, delta) => {
    const state = await stateOf(lease).ready;
    state.bytes = Math.max(0, state.bytes + delta);
    await saveState(lease, state);
  };

  const addBytes = (lease, delta) =>
    serial(lease, () => changeBytes(lease, delta));

  const quiet = (error) => {
    if (error?.code !== 'EBUSY') report(error);
  };

  const settingsNow = async (lease) => (await stateOf(lease).ready).settings;

  const hashOf = (lease, ...parts) =>
    sha256Hex(utf8(JSON.stringify([lease.userId, ...parts])));

  const cacheKey = (lease, blob) => hashOf(lease, 'cache', blob);

  const roomOf = (lease, chat) => hashOf(lease, chat);

  const cachedOf = async (lease, blob) =>
    recordOf(lease, CACHE, await cacheKey(lease, blob));

  const bodyKey = (lease, key) =>
    draftKey(lease.scope, key, { namespace: lease.namespace });

  const enter = (key) => busy.set(key, (busy.get(key) ?? 0) + 1);

  const leave = (key) => {
    const left = busy.get(key) - 1;
    if (left > 0) busy.set(key, left);
    else busy.delete(key);
  };

  const readAll = (ref, signal) =>
    readBytes(readRange(binary, ref, { signal }), ref.size);

  const sealBytes = async (lease, bytes, digest, published) => {
    const { namespace, signal } = lease;
    const draft = await binary.open({ namespace, size: bytes.length, signal });
    try {
      await writeBytes(draft, bytes, 0, { signal });
      const authorize = (ref) => digest === null || ref.digest === digest;
      return await draft.seal({ signal, authorize, published });
    } finally {
      await draft.close();
      await binary.discard({ namespace, id: draft.id }).catch(() => {});
    }
  };

  const sealStream = async (lease, source, size, published) => {
    const { namespace, signal } = lease;
    const draft = await binary.open({ namespace, size, signal });
    const stop = () => stopStream(source);
    signal?.addEventListener('abort', stop, { once: true });
    let writer = null;
    try {
      writer = draft.writer({ signal }).getWriter();
      for await (const bytes of readChunks(source, size)) {
        await writer.write(bytes);
      }
      await writer.close();
      return await draft.seal({ signal, published });
    } catch (error) {
      await writer?.abort(error).catch(() => {});
      throw error;
    } finally {
      writer?.releaseLock();
      signal?.removeEventListener('abort', stop);
      await draft.close();
      await binary.discard({ namespace, id: draft.id }).catch(() => {});
    }
  };

  const isReferenced = async (lease, digest) => {
    for (const entity of [CACHE, HOLD]) {
      const found = await firstOf(lease, entity, { digest });
      if (found) return true;
    }
    const file = await cachedOf(lease, digest);
    return file?.data.manifest?.digest === digest;
  };

  const dropBody = (lease, ref) =>
    serial(lease, async () => {
      if (await isReferenced(lease, ref.digest)) return;
      await binary.remove(ref).catch(quiet);
    });

  const dropCache = async (lease, record) => {
    const { body, manifest, size } = record.data;
    const removed = await remove(lease, record);
    if (!removed) return;
    catalog.forget(record.data.blob);
    await addBytes(lease, -size);
    if (manifest) await dropBody(lease, manifest);
    if (body) await dropBody(lease, body);
    else await binary.discard(await bodyKey(lease, record.id)).catch(report);
  };

  const isLost = async (lease, record) => {
    const { body, manifest } = record.data;
    for (const ref of [body, manifest].filter(Boolean)) {
      const isKept = await binary.has(ref);
      if (isKept) continue;
      await dropCache(lease, record);
      return true;
    }
    return false;
  };

  const useOf = async (lease, chat, blob) => {
    const key = await hashOf(lease, 'use', chat, blob);
    const record = await recordOf(lease, USE, key);
    if (record) return record;
    const room = await roomOf(lease, chat);
    await write(lease, USE, key, { room, blob });
    return null;
  };

  const dropUnused = async (lease, blob) => {
    const other = await firstOf(lease, USE, { blob });
    if (other) return;
    const cached = await cachedOf(lease, blob);
    const isFree = cached && cached.data.used !== PINNED;
    if (isFree && !busy.has(cached.id)) await dropCache(lease, cached);
  };

  const dropUse = async (lease, record) => {
    const removed = await remove(lease, record);
    if (removed) await dropUnused(lease, record.data.blob);
  };

  const limitOf = async (lease) => {
    const state = await stateOf(lease).ready;
    const estimate = await binary.estimate().catch(() => null);
    return cacheLimit(state.settings.limits.total, estimate);
  };

  const evict = async (lease) => {
    const state = await stateOf(lease).ready;
    const limit = await limitOf(lease);
    while (state.bytes > limit) {
      const query = { entity: CACHE, scope: lease.scope, sort: 'used' };
      const { items } = await storage.query({ ...query, limit: PAGE });
      if (items.length === 0) {
        await addBytes(lease, -state.bytes);
        return;
      }
      const records = items.map(productRecord).filter(Boolean);
      const candidates = records.map((record) => {
        const { used, size } = record.data;
        return { record, used, size };
      });
      const isBusy = ({ record }) => busy.has(record.id);
      const need = state.bytes - limit;
      const planned = planEviction(candidates, need, isBusy);
      if (planned.evict.length === 0) return;
      for (const { record } of planned.evict) await dropCache(lease, record);
    }
  };

  const trim = (lease) => {
    trimming ??= evict(lease).finally(() => {
      trimming = null;
    });
    return trimming;
  };

  const touch = async (lease, record) => {
    const { used } = record.data;
    if (used === PINNED || now() - used < TOUCH_MS) return;
    await write(lease, CACHE, record.id, { ...record.data, used: now() });
  };

  const keep = async (lease, chat, blob, fields) => {
    const key = await cacheKey(lease, blob);
    const found = await recordOf(lease, CACHE, key);
    await useOf(lease, chat, blob);
    await write(lease, CACHE, key, { blob, ...fields, used: PINNED });
    const added = fields.size - (found?.data.size ?? 0);
    if (added !== 0) await addBytes(lease, added);
    if (found && !found.data.body) {
      await binary.discard(await bodyKey(lease, key)).catch(report);
    }
  };

  const watch = async ({ blob, details, token, chat, operation }) => {
    const lease = await owner(true);
    const right = token ?? [chat, operation];
    const group = await hashOf(lease, 'watch', blob, details, right);
    const room = await roomOf(lease, group);
    const part = (id) => `watch:${id}`;
    const read = async (id) => {
      const key = await hashOf(lease, 'use', group, part(id));
      const use = await recordOf(lease, USE, key);
      if (!use) return null;
      const record = await cachedOf(lease, part(id));
      if (!record) return null;
      if (await isLost(lease, record)) return null;
      return readAll(record.data.body, lease.signal);
    };
    const saved = async () => {
      const ids = [];
      await eachRecord(lease, USE, { room }, async ({ data }) => {
        const record = await cachedOf(lease, data.blob);
        if (!record) return;
        if (await binary.has(record.data.body)) ids.push(record.data.blob);
      });
      lease.signal?.throwIfAborted();
      return ids;
    };
    const pin = (id, bytes) =>
      editCopy(async () => {
        const published = (body) =>
          keep(lease, group, part(id), {
            blob: id,
            digest: id,
            size: body.size,
            body,
          });
        await sealBytes(lease, bytes, id, published);
        trim(lease).catch(report);
      });
    const clear = () =>
      editCopy(() =>
        eachRecord(lease, USE, { room }, async (use) => {
          const { blob } = use.data;
          await remove(lease, use);
          if (await firstOf(lease, USE, { blob })) return;
          const record = await cachedOf(lease, blob);
          if (record) await dropCache(lease, record);
        }),
      );
    return { read, saved, keep: pin, remove: clear };
  };

  const unpin = async (lease, blob) => {
    const record = await cachedOf(lease, blob);
    if (record?.data.used !== PINNED) return;
    await write(lease, CACHE, record.id, { ...record.data, used: now() });
  };

  const dropHold = async (lease, record) => {
    const removed = await remove(lease, record);
    if (!removed) return;
    const { blob, body } = record.data;
    const other = blob ? await firstOf(lease, HOLD, { blob }) : null;
    if (blob && !other) await unpin(lease, blob);
    if (body) await dropBody(lease, body);
  };

  const collectDrafts = async (lease, draftsBefore) => {
    const options = { references: [], draftsBefore };
    await storage.collectBinary(lease.namespace, options).catch(report);
    await nodeBlobs?.collect(draftsBefore).catch(report);
  };

  const sweep = async (lease) => {
    if (now() - swept < HOUR) return;
    swept = now();
    const before = now() - HOLD_MS;
    await eachRecord(lease, HOLD, { opId: '' }, async (record) => {
      if (record.data.at < before) await dropHold(lease, record);
    });
    await collectDrafts(lease, before);
  };

  const holdOf = async (lease, chat, file) => {
    const { local, size } = file ?? {};
    const record = isRandomId(local)
      ? await recordOf(lease, HOLD, local)
      : null;
    const data = record?.data;
    const isOwn = data?.chat === chat && data.size === size;
    if (isOwn && data.from) return record;
    const isKept = isOwn && data.body ? await binary.has(data.body) : false;
    if (!isKept) fail('files/unknown');
    return record;
  };

  const mark = async (lease, key, patch) => {
    const record = await recordOf(lease, HOLD, key);
    if (!record) fail('files/unknown');
    const data = { ...record.data, ...patch };
    await write(lease, HOLD, key, data);
    return { ...record, data };
  };

  const holdData = (chat, size, fields) => ({
    chat,
    size,
    at: now(),
    opId: '',
    plan: null,
    blob: '',
    details: '',
    detailsText: '',
    sent: '',
    from: null,
    digest: '',
    body: null,
    ...fields,
  });

  const hold = async ({ chat, size } = {}, source) => {
    try {
      const lease = await owner();
      checkScope(lease, chat);
      if (!isLength(size)) fail('files/size');
      if (source.size !== undefined && source.size !== size) {
        fail('files/size');
      }
      const local = randomId();
      const data = holdData(chat, size, {});
      const published = (body) =>
        serial(lease, () =>
          write(lease, HOLD, local, { ...data, digest: body.digest, body }),
        );
      await sealStream(lease, source, size, published);
      sweep(lease).catch(report);
      return { local };
    } catch (error) {
      await stopStream(source);
      throw error;
    }
  };

  const claim = async (chat, opId, files = []) => {
    const lease = await owner();
    checkScope(lease, chat);
    if (!isRandomId(opId)) fail('files/operation');
    const records = [];
    for (const file of files) {
      const record = await holdOf(lease, chat, file);
      const owned = record.data.opId;
      if (owned !== '' && owned !== opId) fail('files/claimed');
      const isMarked = owned === opId;
      const marked = isMarked ? record : await mark(lease, record.id, { opId });
      records.push(marked);
    }
    return records;
  };

  // A message sent again under a new id keeps the files it holds
  const rebind = async (chat, from, to, files = []) => {
    const lease = await owner();
    checkScope(lease, chat);
    if (!isRandomId(to)) fail('files/operation');
    for (const { local } of files) {
      const record = isRandomId(local)
        ? await recordOf(lease, HOLD, local)
        : null;
      const isOwn = record?.data.chat === chat && record.data.opId === from;
      if (isOwn) await mark(lease, record.id, { opId: to });
    }
  };

  const keyText = (record) => record.data.plan?.key ?? record.data.key ?? '';

  const ownKey = async (lease, route) => {
    const { chat, operation, blob } = route;
    let found = null;
    await eachRecord(lease, HOLD, { opId: operation }, (record) => {
      if (record.data.chat === chat && record.data.blob === blob) {
        found = record;
      }
    });
    return found ? { key: readFileKey(keyText(found)) } : null;
  };

  const keyFor = async (lease, route) => {
    const own = await ownKey(lease, route);
    if (own) return own.key;
    const { chat, operation, blob } = route;
    const key = await keyOf(chat, operation, blob);
    if (!(key instanceof Uint8Array)) fail('file/no-key');
    return key.length === 0 ? null : key;
  };

  const planOf = async (lease, record) => {
    if (record.data.plan) return record;
    const isSealed = isSealedScope(record.data.chat);
    const key = isSealed ? fileKeyText(newFileKey()) : '';
    const plan = { key, at: now() };
    return mark(lease, record.id, { plan, blob: '', details: '', sent: '' });
  };

  const sealedChunks = async function* (lease, record) {
    const { body, plan } = record.data;
    const fileKey = readFileKey(plan.key);
    const source = readRange(binary, body, { signal: lease.signal });
    const blockSize = chunkSizeOf(body.size);
    const blocks = readBlocks(source, body.size, { blockSize });
    let index = 0;
    for await (const plaintext of blocks) {
      yield await sealChunk({ fileKey, index, plaintext });
      index++;
    }
  };

  const advance = (upload, bytes, status) => {
    const { progress } = upload;
    progress.done += bytes;
    const time = now();
    const isLast = progress.done >= progress.size;
    if (!isLast && status === 'duplicate' && !upload.shown) return;
    if (!isLast && time - upload.shown < PROGRESS_MS) return;
    upload.shown = time;
    broadcast('protectedfiles/sending', { chat: upload.chat, ...progress });
  };

  const detailsOf = async (record, file) => {
    if (!file.details) return { details: '', detailsText: '' };
    const fileKey = readFileKey(record.data.plan.key);
    const details = createDetails(file.details);
    const sealed = await sealDetails({ fileKey, details });
    return { details: sealed.id, detailsText: sealed.text };
  };

  const sealFile = async (lease, upload, record, file) => {
    const { chat, body, plan } = record.data;
    const chunks = [];
    for await (const sealed of sealedChunks(lease, record)) {
      chunks.push({ id: sealed.id, plain: sealed.plain });
      advance(upload, sealed.length);
    }
    const manifest = createManifest({ length: body.size, chunks });
    const fileKey = readFileKey(plan.key);
    const done = await sealManifest({ fileKey, manifest });
    const text = utf8(done.text);
    const size = body.size + text.length;
    const fields = { size, digest: body.digest, body };
    const published = (stored) =>
      keep(lease, chat, done.id, { ...fields, manifest: stored });
    await sealBytes(lease, text, done.id, published);
    catalog.forget(done.id);
    const shown = await detailsOf(record, file);
    return { blob: done.id, ...shown };
  };

  const itemOf = (file, record) => ({
    ...metaOf(file),
    blob: record.data.blob,
    key: keyText(record),
    details: record.data.details,
  });

  const sealOne = async (lease, upload, record, file) => {
    if (record.data.from || record.data.blob) {
      advance(upload, record.data.size);
      return record;
    }
    const planned = await planOf(lease, record);
    const sealed = await sealFile(lease, upload, planned, file);
    return mark(lease, record.id, sealed);
  };

  const withUpload = async (item, task) => {
    const { chat, opId, records, state } = item;
    const owned = await owner();
    const held = records.reduce((sum, record) => sum + record.data.size, 0);
    const size = item.size ?? held;
    const progress = { opId, state, size, done: 0 };
    const controller = new AbortController();
    const upload = { chat, controller, progress, shown: 0 };
    const signals = [controller.signal, owned.signal].filter(Boolean);
    const lease = { ...owned, signal: AbortSignal.any(signals) };
    uploads.add(upload);
    try {
      return await task(lease, upload);
    } catch (error) {
      const stopped = { chat, ...progress, state: 'stopped' };
      broadcast('protectedfiles/sending', stopped);
      throw error;
    } finally {
      uploads.delete(upload);
    }
  };

  const blobsOf = (items) => {
    const named = items.flatMap(({ blob, details }) => [blob, details]);
    return [...new Set(named.filter(Boolean))].sort();
  };

  const nodeOf = (route, id, options) => {
    if (!nodeBlobs?.available()) return null;
    const { chat, operation } = route;
    const { signal, onWait } = options;
    const asked = { operation, limit: MAX_BLOB, signal, onWait };
    return nodeBlobs.get(chat, id, asked);
  };

  const getBlob = createSources({ node: nodeOf, peers });

  const storedOf = async (lease, record, signal) => {
    try {
      return await readAll(record.data.manifest, signal);
    } catch (error) {
      if (signal?.aborted) throw error;
      const isGone = await isLost(lease, record);
      if (!isGone) throw error;
      return null;
    }
  };

  const manifestOf = async (lease, route, signal, wait = 0) => {
    const { blob } = route;
    const fileKey = await keyFor(lease, route);
    const known = catalog.get(blob, fileKey);
    if (known) return known;
    const record = await cachedOf(lease, blob);
    let bytes = record?.data.manifest
      ? await storedOf(lease, record, signal)
      : null;
    bytes ??= await getBlob(route, blob, { signal, wait });
    return catalog.open(blob, decoder.decode(bytes), fileKey);
  };

  const idsOf = (opened, route) => {
    const { manifest } = opened;
    const ids = manifest.chunks.map((entry) => entry.slice(0, 64));
    return [route.blob, route.details, ...ids].filter(Boolean);
  };

  const partsOf = async (lease, record) => {
    const { chat, opId, blob, details, from } = record.data;
    const route = from ? { ...from, blob } : { chat, operation: opId, blob };
    const opened = await manifestOf(lease, route, lease.signal);
    return idsOf(opened, { blob, details });
  };

  const seal = async (chat, opId, files = []) => {
    const records = await claim(chat, opId, files);
    const item = { chat, opId, records, state: 'sealing' };
    return withUpload(item, async (lease, upload) => {
      const items = [];
      const parts = new Set();
      for (let at = 0; at < files.length; at++) {
        const sealed = await sealOne(lease, upload, records[at], files[at]);
        const ids = await partsOf(lease, sealed);
        for (const id of ids) parts.add(id);
        items.push(itemOf(files[at], sealed));
      }
      return { files: items, blobs: blobsOf(items), parts: parts.size };
    });
  };

  const uploadFile = async (lease, upload, record) => {
    const { chat, opId, blob, details, detailsText } = record.data;
    const { signal } = lease;
    const route = { chat, operation: opId, blob };
    const opened = await manifestOf(lease, route, signal);
    const kept = await cachedOf(lease, blob);
    if (!kept?.data.manifest) fail('files/unsealed');
    const text = await readAll(kept.data.manifest, signal);
    let index = 0;
    for await (const sealed of sealedChunks(lease, record)) {
      const { id } = entryOf(opened.manifest, index);
      if (sealed.id !== id) fail('file/chunk-hash');
      const { bytes } = sealed;
      const status = await nodeBlobs.putBytes(chat, opId, id, bytes, {
        signal,
      });
      advance(upload, sealed.length, status);
      index++;
    }
    if (details) {
      await nodeBlobs.putBytes(chat, opId, details, utf8(detailsText), {
        signal,
      });
    }
    await nodeBlobs.putBytes(chat, opId, blob, text, { signal });
  };

  const copyFile = async (lease, upload, record) => {
    const { chat, opId, blob, details, from } = record.data;
    const { signal } = lease;
    const source = { ...from, blob };
    const opened = await manifestOf(lease, source, signal, 0);
    const ids = idsOf(opened, { blob, details });
    for (let at = 0; at < ids.length; at += COPY_PAGE) {
      const page = ids.slice(at, at + COPY_PAGE);
      await nodeBlobs
        .copy(chat, opId, from, page, { signal })
        .catch((error) => {
          if (error?.code === 'protected/missing') fail('files/unavailable');
          throw error;
        });
    }
    advance(upload, record.data.size);
  };

  const stageOne = async (lease, upload, record) => {
    const { chat, opId, blob, details, sent, from } = record.data;
    if (!blob) fail('files/unsealed');
    const route = from ? { ...from, blob } : { chat, operation: opId, blob };
    if (sent !== blob) {
      if (!nodeBlobs?.available()) fail('sync/offline');
      try {
        if (from) await copyFile(lease, upload, record);
        else await uploadFile(lease, upload, record);
      } catch (error) {
        if (error?.code !== 'blob/sent') throw error;
      }
      await mark(lease, record.id, { sent: blob });
    } else {
      advance(upload, record.data.size, 'duplicate');
    }
    const opened = await manifestOf(lease, route, lease.signal);
    return idsOf(opened, { blob, details });
  };

  const heldOf = async (lease, chat, opId) => {
    const records = [];
    await eachRecord(lease, HOLD, { opId }, (record) => {
      if (record.data.chat === chat) records.push(record);
    });
    return records;
  };

  const stage = async (chat, opId) => {
    const lease = await owner();
    checkScope(lease, chat);
    if (!isRandomId(opId)) fail('files/operation');
    const records = await heldOf(lease, chat, opId);
    const item = { chat, opId, records, state: 'uploading' };
    return withUpload(item, async (owned, upload) => {
      const parts = new Set();
      const items = [];
      for (const record of records) {
        const ids = await stageOne(owned, upload, record);
        for (const id of ids) parts.add(id);
        items.push(record.data);
      }
      return { blobs: blobsOf(items), parts: parts.size };
    });
  };

  const release = async (chat, opId, files = []) => {
    const lease = await owner();
    for (const upload of uploads) {
      const isOwn = upload.chat === chat && upload.progress.opId === opId;
      if (isOwn) upload.controller.abort();
    }
    for (const { local } of files) {
      const record = isRandomId(local)
        ? await recordOf(lease, HOLD, local)
        : null;
      const isOwn = record?.data.chat === chat && record.data.opId === opId;
      if (isOwn) await dropHold(lease, record);
    }
    sweep(lease).catch(report);
    trim(lease).catch(report);
  };

  const waitingOf = (onProgress) => () => onProgress({ state: 'waiting' });

  const reserve = async (lease, route, bytes) => {
    const { chat, blob } = route;
    const size = bytes.length;
    const published = async (manifest) => {
      const data = { blob, size, used: now(), digest: '', body: null };
      await write(lease, CACHE, await cacheKey(lease, blob), {
        ...data,
        manifest,
      });
      await useOf(lease, chat, blob);
      await addBytes(lease, size);
    };
    await sealBytes(lease, bytes, null, published);
  };

  const settle = (lease, key, body) =>
    serial(lease, async () => {
      const record = await recordOf(lease, CACHE, key);
      if (!record) return false;
      const size = record.data.size + body.size;
      const data = { ...record.data, size, digest: body.digest, body };
      await write(lease, CACHE, key, data);
      await changeBytes(lease, body.size);
      return true;
    });

  const fetchChunks = async (lease, job, key, signal, onProgress) => {
    const { blob } = job;
    const onWait = waitingOf(onProgress);
    const reserved = await recordOf(lease, CACHE, key);
    const options = { signal, onWait };
    const first = { ...options, wait: job.urgent ? 0 : PEER_WAIT_MS };
    const bytes = reserved ? null : await getBlob(job, blob, first);
    const fileKey = await keyFor(lease, job);
    const opened = bytes
      ? await catalog.open(blob, decoder.decode(bytes), fileKey)
      : await manifestOf(lease, job, signal);
    const { manifest } = opened;
    if (manifest.length !== job.size) fail('file/size');
    if (bytes) await reserve(lease, job, bytes);
    const count = manifest.chunks.length;
    const where = await bodyKey(lease, key);
    const size = manifest.length;
    const draft = await binary.open({ ...where, size, signal });
    let kept = false;
    let body;
    try {
      const { length } = await draft.progress();
      const first = Math.floor(length / manifest.chunkSize);
      for (let index = first; index < count; index++) {
        const { id } = entryOf(manifest, index);
        const asked = index === 0 ? first : options;
        const chunk = await getBlob(job, id, asked);
        const args = { fileKey: opened.fileKey, manifest, index, bytes: chunk };
        const plaintext = await openChunk(args);
        const offset = index * manifest.chunkSize;
        await writeBytes(draft, plaintext, offset, { signal, overwrite: true });
        onProgress({ state: 'running', count, stored: index + 1 });
      }
      body = await draft.seal({
        signal,
        authorize: (ref) => ref.size === manifest.length,
        published: async (ref) => {
          kept = await settle(lease, key, ref);
        },
      });
    } finally {
      await draft.close();
    }
    if (!kept) await dropBody(lease, body);
    await binary.discard(where).catch(() => {});
    onProgress({ state: 'complete', count, stored: count });
  };

  const download = async (lease, job, signal, onProgress) => {
    const key = await cacheKey(lease, job.blob);
    enter(key);
    try {
      await keyFor(lease, job);
      const found = await recordOf(lease, CACHE, key);
      const isGone = found ? await isLost(lease, found) : true;
      const body = isGone ? null : found.data.body;
      if (body) await manifestOf(lease, job, signal);
      if (body && body.size !== job.size) fail('file/size');
      if (body) {
        await useOf(lease, job.chat, job.blob);
        await touch(lease, found);
        return;
      }
      const limit = await limitOf(lease);
      if (job.size > limit) fail('file/too-large');
      await fetchChunks(lease, job, key, signal, onProgress);
      await useOf(lease, job.chat, job.blob);
    } finally {
      leave(key);
      if (signal.aborted) await dropUnused(lease, job.blob).catch(report);
      trim(lease).catch(report);
      sweep(lease).catch(report);
    }
  };

  const progressOf = (job) => {
    let last = 0;
    return (progress) => {
      const time = now();
      if (progress.state === 'running' && time - last < PROGRESS_MS) return;
      last = time;
      job.progress = progress;
      const { chat, blob } = job;
      broadcast('protectedfiles/progress', { chat, blob, ...progress });
    };
  };

  const admit = () => {
    while (running < width) {
      const job = waiting.now.shift() ?? waiting.later.shift();
      if (!job) return;
      running++;
      job.start();
    }
  };

  const unqueue = (job) => {
    for (const list of [waiting.now, waiting.later]) {
      const at = list.indexOf(job);
      if (at !== -1) list.splice(at, 1);
    }
  };

  const turn = (job, signal) =>
    new Promise((resolve, reject) => {
      const quit = () => {
        unqueue(job);
        reject(signal.reason);
      };
      if (signal.aborted) return void quit();
      job.start = () => {
        signal.removeEventListener('abort', quit);
        resolve();
      };
      signal.addEventListener('abort', quit, { once: true });
      waiting[job.urgent ? 'now' : 'later'].push(job);
      admit();
    });

  const runJob = async (lease, job, signal) => {
    await turn(job, signal);
    try {
      await download(lease, job, signal, progressOf(job));
    } finally {
      running--;
      admit();
    }
  };

  const promote = (job) => {
    if (job.urgent) return;
    job.urgent = true;
    const at = waiting.later.indexOf(job);
    if (at === -1) return;
    waiting.later.splice(at, 1);
    waiting.now.push(job);
  };

  const fetchFile = async (route = {}, urgent = true) => {
    const { chat, blob, size, operation } = route;
    const lease = await owner();
    checkRoute(lease, route);
    if (!isLength(size)) fail('files/size');
    const { transfers } = await settingsNow(lease);
    width = transfers.window;
    const id = `${chat}\n${blob}`;
    const known = jobs.get(id);
    if (known) {
      if (urgent) promote(known);
      return known.promise;
    }
    const queue = urgent ? waiting.now : waiting.later;
    if (queue.length >= MAX_WAITING) {
      return { state: 'unavailable', code: 'file/busy' };
    }
    const controller = new AbortController();
    const signals = [controller.signal, lease.signal].filter(Boolean);
    const signal = AbortSignal.any(signals);
    const job = {
      chat,
      blob,
      size,
      operation,
      urgent,
      controller,
      progress: { state: 'waiting' },
      start: null,
      promise: null,
    };
    job.promise = runJob(lease, job, signal)
      .then(
        () => ({ state: 'complete' }),
        (error) => outcomeOf(error, signal, report),
      )
      .finally(() => {
        jobs.delete(id);
        broadcast('protectedfiles/changed', { chat, blob });
      });
    jobs.set(id, job);
    return job.promise;
  };

  const cancel = ({ chat, blob } = {}) => {
    const job = jobs.get(`${chat}\n${blob}`);
    job?.controller.abort();
    return { cancelled: job !== undefined };
  };

  const want = async (chat, files = []) => {
    const lease = await owner();
    checkScope(lease, chat);
    const settings = await settingsNow(lease);
    for (const file of files) {
      if (!isHex64(file?.blob) || !isWanted(file, settings)) continue;
      const { blob, size, operation } = file;
      fetchFile({ chat, blob, size, operation }, false).catch(report);
    }
  };

  const copyOf = async (lease, chat, file, source) => {
    const route = { ...source, blob: file.blob, size: file.size };
    const result = await fetchFile(route);
    if (result.state !== 'complete') fail(result.code ?? 'file/unavailable');
    const record = await cachedOf(lease, file.blob);
    const body = record?.data.body;
    if (!body) fail('file/unavailable');
    return holdData(chat, body.size, { digest: body.digest, body });
  };

  const copy = async (chat, file = {}) => {
    const lease = await owner();
    checkScope(lease, chat);
    const source = file.from ?? { chat, operation: file.operation };
    const route = { ...source, blob: file.blob };
    checkRoute(lease, route);
    if (!isLength(file.size)) fail('files/size');
    const { fileKey: key } = await manifestOf(lease, route, lease.signal);
    const isSame = isSealedScope(chat) === (key !== null);
    const { details = '' } = file;
    const data = isSame
      ? holdData(chat, file.size, {
          from: source,
          blob: file.blob,
          key: fileKeyText(key),
          details,
        })
      : await copyOf(lease, chat, file, source);
    const local = randomId();
    await serial(lease, async () => {
      const isKept = data.body ? await binary.has(data.body) : true;
      if (!isKept) fail('file/unavailable');
      await write(lease, HOLD, local, data);
    });
    return { ...metaOf(file), local };
  };

  // The address of a sealed file's bytes opened, as an open list holds
  // them; kept by the sealed blob
  const opened = new Map();

  const openedBlobOf = async (lease, file, source) => {
    const known = opened.get(file.blob);
    if (known !== undefined) return known;
    const { body } = await copyOf(lease, source.chat, file, source);
    const record = { data: { body, plan: { key: '' } } };
    const chunks = [];
    for await (const sealed of sealedChunks(lease, record)) {
      chunks.push({ id: sealed.id, plain: sealed.plain });
    }
    const manifest = createManifest({ length: body.size, chunks });
    const { id } = await sealManifest({ manifest });
    if (opened.size >= MAX_OPENED) opened.delete(opened.keys().next().value);
    opened.set(file.blob, id);
    return id;
  };

  // The blob a file of `from` gets when copied into `chat`: the same
  // between two sealed or two open lists, the opened address from a
  // sealed into an open one, '' into a sealed one, where its key is new
  const blobOf = async (chat, file = {}) => {
    const lease = await owner();
    checkScope(lease, chat);
    const source = file.from ?? { chat, operation: file.operation };
    checkRoute(lease, { ...source, blob: file.blob });
    if (!isLength(file.size)) fail('files/size');
    const isSealed = isSealedScope(chat);
    if (isSealed === isSealedScope(source.chat)) return file.blob;
    if (isSealed) return '';
    return openedBlobOf(lease, file, source);
  };

  const unuse = async (chat, blob) => {
    const lease = await owner();
    checkScope(lease, chat);
    const key = await hashOf(lease, 'use', chat, blob);
    const record = await recordOf(lease, USE, key);
    if (record) await dropUse(lease, record);
  };

  const forget = async (chat) => {
    const lease = await owner();
    checkScope(lease, chat);
    for (const upload of uploads) {
      if (upload.chat === chat) upload.controller.abort();
    }
    for (const job of jobs.values()) {
      if (job.chat === chat) job.controller.abort();
    }
    await eachRecord(lease, HOLD, { chat }, (record) =>
      dropHold(lease, record),
    );
    const room = await roomOf(lease, chat);
    await eachRecord(lease, USE, { room }, (record) => dropUse(lease, record));
  };

  const evictOne = async ({ chat, blob } = {}) => {
    const lease = await owner();
    checkScope(lease, chat);
    if (!isHex64(blob)) fail('files/blob');
    const record = await cachedOf(lease, blob);
    const isFree = record && record.data.used !== PINNED;
    if (!isFree || busy.has(record.id)) return { evicted: false };
    await dropCache(lease, record);
    broadcast('protectedfiles/changed', { chat, blob });
    return { evicted: true };
  };

  const describe = async (route) => {
    const lease = await owner();
    checkRoute(lease, route);
    const { manifest } = await manifestOf(lease, route, lease.signal);
    const isOther = route.size > 0 && route.size !== manifest.length;
    if (isOther) fail('file/size');
    const { name, mime } = route;
    return { name, mime, length: manifest.length };
  };

  const serveCached = async (lease, key, record, request, options) => {
    enter(key);
    touch(lease, record).catch(report);
    let held = false;
    const waitUntil = (lifetime) => {
      held = true;
      options.waitUntil?.(lifetime.finally(() => leave(key)));
    };
    let response = null;
    try {
      response = await serveMedia(binary, request, record.data.body, {
        signal: lease.signal,
        contentType: options.contentType,
        waitUntil,
      });
    } catch (error) {
      if (request.signal.aborted) throw error;
      const isGone = await isLost(lease, record);
      if (!isGone) throw error;
    } finally {
      if (!held) leave(key);
    }
    if (response?.status !== 404) return response;
    const isGone = await isLost(lease, record);
    return isGone ? null : response;
  };

  const serveLocal = async (route, request, options = {}) => {
    const lease = await owner();
    checkRoute(lease, route);
    await keyFor(lease, route);
    const key = await cacheKey(lease, route.blob);
    const record = await recordOf(lease, CACHE, key);
    const isKept = Boolean(record?.data.body);
    if (isKept) await manifestOf(lease, route, lease.signal);
    const response = isKept
      ? await serveCached(lease, key, record, request, options)
      : null;
    if (response || request.method === 'HEAD') return response;
    const { profile } = await settingsNow(lease);
    const isAsked = profile === 'full' || record;
    if (isAsked && isLength(route.size)) fetchFile(route).catch(report);
    return null;
  };

  const range = async function* (route, start, end, requested) {
    const lease = await owner();
    checkRoute(lease, route);
    const signals = [lease.signal, requested].filter(Boolean);
    const signal = AbortSignal.any(signals);
    const opened = await manifestOf(lease, route, signal);
    const record = await cachedOf(lease, route.blob);
    const isGone = record?.data.body ? await isLost(lease, record) : true;
    if (!isGone) {
      const options = { offset: start, length: end - start, signal };
      yield* readRange(binary, record.data.body, options);
      return;
    }
    const { manifest, fileKey } = opened;
    const first = Math.floor(start / manifest.chunkSize);
    const waitOf = (index) => (index === first ? 0 : PEER_WAIT_MS);
    const fetch = (index, id) =>
      getBlob(route, id, { signal, wait: waitOf(index) });
    const args = { fileKey, manifest, start, end, fetch, signal };
    yield* readFile({ ...args, ahead: 0 });
  };

  const servable = async (route, id) => {
    const lease = await owner();
    const isKnown = isHex64(id) && isFileScope(lease, route.chat);
    if (!isKnown || !isHex64(route.blob)) return null;
    if (!isRandomId(route.operation)) return null;
    const record = await cachedOf(lease, route.blob);
    if (!record?.data.manifest) return null;
    const opened = await manifestOf(lease, route, lease.signal);
    if (id === route.blob) return { lease, record, opened, index: -1 };
    const found = catalog.chunk(id);
    const isOwn = found?.blob === route.blob && record.data.body;
    return isOwn ? { lease, record, opened, index: found.index } : null;
  };

  const has = async (route, id) => {
    try {
      const found = await servable(route, id);
      return found !== null;
    } catch {
      return false;
    }
  };

  const isPending = async (route) => {
    const lease = await owner();
    if (!isRandomId(route.operation)) return false;
    const own = await ownKey(lease, route).catch(() => null);
    return own !== null;
  };

  const chunkOf = async (served) => {
    const { lease, record, opened, index } = served;
    const { manifest, fileKey } = opened;
    const length = chunkLength(manifest, index);
    const offset = index * manifest.chunkSize;
    const { signal } = lease;
    const source = readRange(binary, record.data.body, {
      offset,
      length,
      signal,
    });
    const plaintext = await readBytes(source, length);
    const sealed = await sealChunk({ fileKey, index, plaintext });
    const { id } = entryOf(manifest, index);
    return sealed.id === id ? sealed.bytes : null;
  };

  const read = async (route, id) => {
    const served = await servable(route, id).catch(() => null);
    if (!served) return null;
    if (served.index !== -1) return chunkOf(served);
    return readAll(served.record.data.manifest, served.lease.signal);
  };

  // The order on a node: chunks, details, the manifest last
  const orderOf = (opened, { blob, details }) => {
    const chunks = opened.manifest.chunks.map((entry) => entry.slice(0, 64));
    return chunks.concat(details || [], blob);
  };

  const heldDetails = async (lease, route, id) => {
    const held = await heldOf(lease, route.chat, route.operation);
    const record = held.find(({ data }) => data.details === id);
    return record ? utf8(record.data.detailsText) : null;
  };

  // A part from this device, else from the own node or the contact's
  // devices; never the whole file
  const partOf = async (lease, route, id) => {
    const cached = await read(route, id);
    if (cached) return cached;
    const held = await heldDetails(lease, route, id);
    if (held) return held;
    return getBlob(route, id, { signal: lease.signal, wait: 0 });
  };

  // The files of an entry on a node that lacks them: the contact's node as
  // guest, or the own node for the contact's entry; `op` is the signed
  // entry. A part the node has from this device goes on from its ranges;
  // `blob/sent` means the entry is there
  const place = async ({ chat, op, opId, files = [] }, target) => {
    const lease = await owner();
    checkScope(lease, chat);
    if (!isRandomId(opId)) fail('files/operation');
    const size = files.reduce((sum, file) => sum + file.size, 0);
    const item = { chat, opId, records: [], size, state: 'uploading' };
    return withUpload(item, async (owned, upload) => {
      const { signal } = owned;
      const parts = new Set();
      for (const file of files) {
        const route = { chat, operation: opId, blob: file.blob };
        const opened = await manifestOf(owned, route, signal);
        const { manifest } = opened;
        for (const [index, id] of orderOf(opened, file).entries()) {
          let status = 'duplicate';
          if (!parts.has(id)) {
            const bytes = await partOf(owned, route, id);
            const options = { signal, op };
            status = await target.putBytes(chat, opId, id, bytes, options);
            parts.add(id);
          }
          if (index < manifest.chunks.length) {
            advance(upload, chunkLength(manifest, index), status);
          }
        }
      }
      return { blobs: blobsOf(files), parts: parts.size };
    });
  };

  const stateApi = async () => {
    const lease = await owner().catch(() => null);
    if (!lease) return { state: 'no-access', settings: DEFAULTS };
    const state = await stateOf(lease).ready;
    const estimate = await binary.estimate().catch(() => null);
    const limit = cacheLimit(state.settings.limits.total, estimate);
    const active = [...jobs.values()].map(({ chat, blob, progress }) => ({
      chat,
      blob,
      ...progress,
    }));
    const sending = [...uploads]
      .filter((upload) => upload.shown)
      .map(({ chat, progress }) => ({ chat, ...progress }));
    const { settings, bytes } = state;
    return { state: 'ready', settings, bytes, limit, active, sending };
  };

  const configure = async (patch = {}) => {
    const lease = await owner();
    const state = await stateOf(lease).ready;
    const settings = normalizeSettings(patch, state.settings);
    await serial(lease, () => {
      state.settings = settings;
      return saveState(lease, state);
    });
    width = settings.transfers.window;
    admit();
    broadcast('protectedfiles/state', { settings });
    trim(lease).catch(report);
    return settings;
  };

  const api = {
    hold: ({ stream, chat, size } = {}, context) =>
      hold({ chat, size }, context.getStream(stream)),
    fetch: (args) => fetchFile(args),
    details: async (page, { signal } = {}) => {
      if (!isDetailsRequest(page)) fail('files/invalid');
      const cache = await watch(page);
      const id = page.details;
      const bytes = await readWatchBlob(page, id, nodeBlobs, cache, signal);
      return bytes ? decoder.decode(bytes) : null;
    },
    cancel: (args) => cancel(args),
    evict: (args) => evictOne(args),
    state: () => stateApi(),
    configure: (patch) => configure(patch),
    settings: async () => settingsNow(await owner()),
  };

  return {
    api,
    watch,
    blobs: { has, read, isPending },
    hold,
    copy,
    blobOf,
    claim: async (chat, opId, files) => {
      await claim(chat, opId, files);
    },
    seal,
    stage,
    place,
    release,
    rebind,
    unuse,
    forget,
    want,
    fetch: fetchFile,
    describe,
    serveLocal,
    range,
  };
};

export { createFileService };
