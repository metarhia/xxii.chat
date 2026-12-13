import { fail } from './canonical.js';
import { collectCandidates } from './binary-io.js';
import {
  createTombstone,
  chunkLength,
  entryOf,
  MAX_LENGTH,
  TAG_BYTES,
} from './file-manifest.js';
import {
  planDelete,
  planEviction,
  planCollect,
  tombstoneStatus,
} from './file-retention.js';
import { readFile } from './file-stream.js';
import { createProtectedFileBodies } from './protected-file-bodies.js';
import { createProtectedFileManifests } from './protected-file-manifests.js';
import { openChunk, sealChunk } from './file-chunks.js';
import { createCatalog, chunkEntries } from './file-catalog.js';
import { createFetcher } from './file-fetch.js';
import { createUploader } from './file-upload.js';
import { serverSource, meshSource } from './file-sources.js';
import { ingest, publish } from './file-ingest.js';
import { DEFAULTS, normalizeSettings, planWanted } from './file-settings.js';
import { sha256Hex } from './hash.js';
import { findProductRecord, productData, productId } from './storage-schema.js';

const STATE = 'file-state';
const PROGRESS_MS = 250;
const MAX_UPLOADS = 4096;
const CHUNK_INDEX_LIMIT = 65_536;
const NATIVE_WRITE_BYTES = 4 * 1024 * 1024;

const encoder = new TextEncoder();

const stateIdOf = async (scope, userId) => {
  const digest = await sha256Hex(
    encoder.encode(JSON.stringify([scope, userId])),
  );
  return `${STATE}:${digest}`;
};

const readFileSettings = async (storage, scope, userId) => {
  const id = await stateIdOf(scope, userId);
  const record = await findProductRecord(storage, id, {
    entity: STATE,
    scope: `local:${id}`,
  });
  return record?.scope === `local:${id}` && record.data.settings
    ? normalizeSettings(record.data.settings)
    : DEFAULTS;
};
const cipherView = (manifests, bodies, keyring, signal) => {
  const indexes = new Map();

  const indexManifest = (id, manifest) => {
    if (!bodies.has(id)) return;
    for (let index = 0; index < manifest.chunks.length; index++) {
      const { id: chunk } = entryOf(manifest, index);
      indexes.delete(chunk);
      indexes.set(chunk, { id, manifest, index });
    }
    while (indexes.size > CHUNK_INDEX_LIMIT) {
      indexes.delete(indexes.keys().next().value);
    }
  };

  const read = async (id) => {
    signal?.throwIfAborted();
    if (manifests.has(id)) return manifests.read(id);
    const found = indexes.get(id);
    if (!found || !bodies.has(found.id)) return null;
    const { manifest, index } = found;
    const length = chunkLength(manifest, index);
    const offset = index * manifest.chunkSize;
    const plain = new Uint8Array(length);
    let at = 0;
    for await (const bytes of bodies.read(found.id, offset, length, signal)) {
      plain.set(bytes, at);
      at += bytes.length;
    }
    if (at !== length) return null;
    const sealed = await sealChunk({
      keyring,
      file: manifest,
      index,
      plaintext: plain,
    });
    signal?.throwIfAborted();
    return sealed.id === id ? sealed.bytes : null;
  };

  const has = (id) => {
    const cached = indexes.get(id);
    return manifests.has(id) || Boolean(cached && bodies.has(cached.id));
  };
  return {
    ...manifests,
    has,
    read,
    indexManifest,
    count: () => manifests.stored().size,
  };
};

const createFileService = (options) => {
  const { scope: scopeOf, storage, remote = null, mesh = null } = options;
  const { broadcast = () => {}, report = () => {}, now = Date.now } = options;
  const { devices = () => [] } = options;
  const jobs = new Map();
  const outcomes = new Map();
  let settings = DEFAULTS;
  const { profile: profileOf = () => settings.profile } = options;
  let uploads = new Set();
  let expired = new Set();
  let session = null;
  let building = null;
  let running = null;
  let isAgain = false;
  let cache = null;

  const writeState = async (s, fields) => {
    s.signal.throwIfAborted();
    const id = productId(STATE, s.stateScope, s.stateId);
    const options = {
      entity: STATE,
      scope: s.stateScope,
      sync: 'local',
      signal: s.signal,
    };
    if (await storage.has(id)) return storage.update(id, fields, options);
    return storage.insert(productData(STATE, s.stateId, fields), {
      ...options,
      id,
    });
  };

  const saveUploads = (s) =>
    writeState(s, { uploads: [...uploads].slice(0, MAX_UPLOADS) });

  const build = async (info) => {
    const { scope, store, keyring, userId } = info;
    const lifetime = new AbortController();
    const signal = AbortSignal.any(
      [info.signal, lifetime.signal].filter(Boolean),
    );
    const stateId = await stateIdOf(scope, userId);
    const stateScope = `local:${stateId}`;
    const record = await findProductRecord(storage, stateId, {
      entity: STATE,
      scope: stateScope,
    });
    const saved = record?.scope === stateScope ? record.data : null;
    const physical = { storage, scope, userId, signal };
    const bodies = createProtectedFileBodies(physical);
    const manifests = createProtectedFileManifests(physical);
    await Promise.all([bodies.open(), manifests.open()]);
    const blobs = cipherView(manifests, bodies, keyring, signal);
    const catalog = createCatalog({
      scope,
      blobs,
      keyring,
      query: (args) => store.query(args),
      skip: () => expired,
      onManifest: blobs.indexManifest,
      hasBody: bodies.has,
    });
    const server = remote === null ? null : serverSource({ remote, scope });
    const peers = new Map();
    const sources = () => {
      if (settings.profile === 'local') return [];
      const list = server === null ? [] : [server];
      for (const device of mesh?.devices() ?? []) {
        if (!peers.has(device)) {
          const peer = mesh.peer;
          peers.set(device, meshSource({ peer, device, scope }));
        }
        list.push(peers.get(device));
      }
      return list;
    };
    const fetcher = createFetcher({
      blobs,
      sources,
      limits: () => settings.transfers,
      report,
    });
    const uploader =
      remote === null
        ? null
        : createUploader({
            blobs,
            remote,
            report,
            concurrency: settings.transfers.uploads,
          });
    return {
      ...info,
      signal,
      lifetime,
      stateId,
      stateScope,
      saved,
      bodies,
      blobs,
      indexManifest: blobs.indexManifest,
      catalog,
      fetcher,
      uploader,
      server,
      sources,
    };
  };

  const current = async () => {
    const info = scopeOf();
    if (info === null) {
      session?.lifetime.abort();
      session = null;
      settings = DEFAULTS;
      return null;
    }
    if (session?.store === info.store) return session;
    if (building?.store === info.store) return building.ready;
    session?.lifetime.abort();
    session = null;
    const pending = { store: info.store, ready: null };
    building = pending;
    pending.ready = build(info)
      .then((made) => {
        if (building !== pending || scopeOf()?.store !== info.store) {
          made.lifetime.abort();
          return null;
        }
        const saved = made.saved;
        settings = saved?.settings
          ? normalizeSettings(saved.settings)
          : DEFAULTS;
        uploads = new Set(Array.isArray(saved?.uploads) ? saved.uploads : []);
        expired = new Set(Array.isArray(saved?.expired) ? saved.expired : []);
        cache = null;
        session = made;
        return made;
      })
      .finally(() => {
        if (building === pending) building = null;
      });
    return pending.ready;
  };

  const need = async () => {
    const found = await current();
    if (found === null) fail('files/no-access');
    return found;
  };

  const index = async (s) => {
    s.signal?.throwIfAborted();
    if (cache !== null) return cache;
    const loaded = await s.catalog.files();
    s.signal?.throwIfAborted();
    cache ??= loaded;
    return cache;
  };

  const settle = async (s, manifest) => {
    const text = await s.fetcher.manifestBytes(manifest, s.signal);
    return text !== null;
  };

  const lookup = async (s, fileId) => {
    let loaded = await index(s);
    let view = loaded.files.find((item) => item.fileId === fileId);
    if (view === undefined) {
      const pending = loaded.pending.filter((item) => item.fileId === fileId);
      for (const { manifest } of pending) await settle(s, manifest);
      if (pending.length > 0) {
        loaded = await s.catalog.files();
        s.signal?.throwIfAborted();
        cache = loaded;
        view = loaded.files.find((item) => item.fileId === fileId);
      }
    }
    if (view === undefined) fail('files/unknown');
    const found = loaded.items.find((item) => item.id === view.manifestId);
    return { ...found, view };
  };

  const statusOf = (view) => {
    if (jobs.has(view.manifestId)) return 'fetching';
    if (view.complete) return 'complete';
    const status = outcomes.get(view.manifestId)?.state;
    if (status === 'quota' || status === 'unavailable') return status;
    return view.present > 0 ? 'partial' : 'remote';
  };

  const list = async (args = {}) => {
    const s = await current();
    if (s === null) return { items: [], pending: 0 };
    const loaded = await s.catalog.files();
    s.signal?.throwIfAborted();
    cache = loaded;
    const { kind, limit = 256 } = args;
    const wanted = loaded.files.filter((v) => !kind || v.kind === kind);
    const items = wanted.slice(0, limit).map((view) => {
      const job = jobs.get(view.manifestId);
      const progress = job?.progress ?? null;
      return { ...view, status: statusOf(view), progress };
    });
    return { items, pending: loaded.pending.length };
  };

  const throttle = (task) => {
    let last = 0;
    return (progress) => {
      if (task.signal?.aborted) return;
      const time = now();
      if (time - last < PROGRESS_MS && progress.state === 'running') return;
      last = time;
      task.progress = progress;
      broadcast('files/progress', { manifest: task.id, ...progress });
    };
  };

  const downloadBody = async (s, id, manifest, signal, onProgress) => {
    if (s.bodies.has(id)) return { state: 'complete' };
    let offset = await s.bodies.begin(id);
    const count = manifest.chunks.length;
    const first = Math.floor(offset / manifest.chunkSize);
    for (let index = first; index < count; index++) {
      const start = index * manifest.chunkSize;
      if (offset >= start + chunkLength(manifest, index)) continue;
      signal.throwIfAborted();
      const sealed = await s.fetcher.chunk(manifest, index, signal);
      const plain = await openChunk({
        keyring: s.keyring,
        manifest,
        index,
        bytes: sealed,
      });
      for (
        let at = offset - start;
        at < plain.length;
        at += NATIVE_WRITE_BYTES
      ) {
        signal.throwIfAborted();
        const part = plain.subarray(at, at + NATIVE_WRITE_BYTES);
        offset = await s.bodies.append(id, part, { offset });
      }
      onProgress({
        state: 'running',
        count,
        stored: index + 1,
        storedBytes: offset,
      });
    }
    signal.throwIfAborted();
    await s.bodies.complete(id, manifest);
    s.indexManifest(id, manifest);
    onProgress({
      state: 'complete',
      count,
      stored: count,
      storedBytes: offset,
    });
    return { state: 'complete' };
  };

  const download = async (s, found, requested) => {
    const { manifest, id } = found;
    const known = jobs.get(id);
    if (known && !known.signal?.aborted) return known.promise;
    if (jobs.size >= settings.transfers.window) {
      return { state: 'unavailable', code: 'file/busy' };
    }
    const controller = new AbortController();
    const task = {
      id,
      controller,
      signal: s.signal,
      progress: null,
      promise: null,
    };
    const onProgress = throttle(task);
    const signal = AbortSignal.any(
      [controller.signal, s.signal, requested].filter(Boolean),
    );
    task.promise = downloadBody(s, id, manifest, signal, onProgress)
      .then(
        (result) => {
          if (!s.signal?.aborted) outcomes.set(id, result);
          return result;
        },
        (error) => {
          const code = error.code;
          let state = 'failed';
          if (signal.aborted) {
            state = 'cancelled';
          } else if (
            code === 'file/quota' ||
            error.name === 'QuotaExceededError'
          ) {
            state = 'quota';
          } else if (code === 'file/unavailable' || code === 'file/busy') {
            state = 'unavailable';
          } else {
            report(error);
          }
          const result = { state, code };
          if (!s.signal?.aborted) outcomes.set(id, result);
          return result;
        },
      )
      .finally(() => {
        if (jobs.get(id) === task) jobs.delete(id);
        if (!s.signal?.aborted) {
          cache = null;
          broadcast('files/changed', { manifest: id });
        }
      });
    jobs.set(id, task);
    return task.promise;
  };

  const uploadPass = async (s, { items }) => {
    if (settings.profile === 'local' || !s.uploader || !uploads.size) return;
    const byId = new Map(items.map((item) => [item.id, item]));
    for (const id of [...uploads]) {
      if (settings.profile === 'local') break;
      s.signal?.throwIfAborted();
      const found = byId.get(id);
      if (found === undefined) {
        const isKnown = s.blobs.has(id);
        if (!isKnown) uploads.delete(id);
        continue;
      }
      const { manifest } = found;
      const task = {
        scope: s.scope,
        manifest,
        manifestId: id,
        signal: s.signal,
      };
      const result = await s.uploader.push(task).catch((error) => {
        if (!s.signal?.aborted) report(error);
        return { state: 'failed' };
      });
      if (result.state === 'complete') uploads.delete(id);
      if (result.state === 'quota' || result.state === 'busy') break;
    }
    await saveUploads(s);
  };

  const downloadPass = async (s, loaded) => {
    const items = loaded.files.map((view) => ({ ...view }));
    const profile = await profileOf();
    const wanted = planWanted(items, { ...settings, profile });
    const byId = new Map(loaded.items.map((item) => [item.id, item]));
    for (const id of wanted) {
      s.signal?.throwIfAborted();
      const state = outcomes.get(id)?.state;
      const paused = ['unavailable', 'quota', 'cancelled'].includes(state);
      const job = jobs.get(id);
      if (paused || (job && !job.signal?.aborted)) continue;
      await download(s, byId.get(id));
    }
  };

  const pass = async () => {
    const s = await current();
    if (s === null) return;
    let loaded = await s.catalog.files();
    let learned = 0;
    for (const ref of loaded.pending) {
      if (await settle(s, ref.manifest).catch(() => false)) learned++;
    }
    if (learned > 0) loaded = await s.catalog.files();
    s.signal?.throwIfAborted();
    cache = loaded;
    await uploadPass(s, loaded);
    await downloadPass(s, loaded);
    if (!s.signal?.aborted) broadcast('files/changed', {});
  };

  const reconcile = () => {
    if (running !== null) {
      isAgain = true;
      return running;
    }
    running = (async () => {
      do {
        isAgain = false;
        await pass().catch((error) => {
          if (error.name !== 'AbortError') report(error);
        });
      } while (isAgain);
    })().finally(() => {
      running = null;
    });
    return running;
  };

  const kick = () => {
    outcomes.clear();
    session?.fetcher.unban();
    cache = null;
    return reconcile();
  };

  const add = async (args) => {
    const s = await need();
    const {
      source,
      signal: requested,
      replaces,
      expected,
      link,
      publication,
      ...input
    } = args;
    if (
      expected &&
      (expected.userId !== s.userId || expected.deviceId !== s.deviceId)
    ) {
      fail('files/account-changed');
    }
    const signal = AbortSignal.any([s.signal, requested].filter(Boolean));
    if (!source) fail('files/source');
    if (publication) {
      const { entries, pending } = await s.catalog.files();
      const known = entries.find(({ fileId }) => fileId === publication);
      const waiting = pending.find(({ fileId }) => fileId === publication);
      if (known || waiting) {
        signal.throwIfAborted();
        return {
          fileId: publication,
          rev: (known ?? waiting).rev,
          length: known?.length ?? input.size,
          manifestId: known?.manifestId ?? waiting.manifest,
        };
      }
    }
    let base = null;
    if (replaces !== undefined) base = await lookup(s, replaces);
    const task = { progress: null, id: '', signal: s.signal };
    const onProgress = throttle(task);
    const done = await ingest({
      session: s,
      blobs: s.blobs,
      source,
      input,
      signal,
      base,
      link,
      publication,
      chunkSize: args.chunkSize,
      onProgress: ({ count, bytes }) =>
        onProgress({
          state: 'running',
          count,
          stored: count,
          storedBytes: bytes,
        }),
    });
    uploads.add(done.manifestId);
    await saveUploads(s);
    cache = null;
    broadcast('files/changed', { manifest: done.manifestId });
    reconcile();
    const { fileId, rev } = done.manifest;
    const { length } = done.manifest;
    return { fileId, rev, length, manifestId: done.manifestId };
  };

  const fetchFile = async ({ fileId, signal } = {}) => {
    const s = await need();
    const found = await lookup(s, fileId);
    outcomes.delete(found.id);
    return download(s, found, signal);
  };

  const cancel = async ({ fileId } = {}) => {
    const s = await need();
    const found = await lookup(s, fileId);
    const job = jobs.get(found.id);
    job?.controller.abort();
    return { cancelled: job !== undefined };
  };

  const rangeOf = async function* (fileId, start, end, requested) {
    const s = await need();
    const { manifest, id } = await lookup(s, fileId);
    const signal = AbortSignal.any([s.signal, requested].filter(Boolean));
    if (s.bodies.has(id)) {
      const length = (end ?? manifest.length) - start;
      for await (const bytes of s.bodies.read(id, start, length, signal)) {
        if (scopeOf()?.store !== s.store) fail('files/no-access');
        yield bytes;
      }
      return;
    }
    const fetch = (position) => s.fetcher.chunk(manifest, position, signal);
    const keyring = s.keyring;
    for await (const bytes of readFile({
      keyring,
      manifest,
      start,
      end,
      fetch,
      signal,
      ahead: 0,
    })) {
      signal.throwIfAborted();
      if (scopeOf()?.store !== s.store) fail('files/no-access');
      yield bytes;
    }
  };

  const describe = async (fileId) => {
    const s = await need();
    const { manifest, view } = await lookup(s, fileId);
    return { manifest, view };
  };

  const serveLocal = async (fileId, request, options = {}) => {
    const s = await need();
    const { view } = await lookup(s, fileId);
    return s.bodies.serve(view.manifestId, request, {
      ...options,
      authorize: () => scopeOf()?.store === s.store,
    });
  };

  const remove = async ({ fileId } = {}) => {
    const s = await need();
    const { entries, items } = await s.catalog.files();
    const plan = planDelete(entries, fileId);
    const prior = items.find((item) => item.id === plan.parent);
    const options = { parent: plan.parent, rev: plan.rev };
    const tombstone = await createTombstone(prior.manifest, options);
    const manifestId = await publish(s, s.blobs, tombstone);
    await s.blobs.flush();
    uploads.add(manifestId);
    await saveUploads(s);
    cache = null;
    broadcast('files/changed', { fileId });
    reconcile();
    return { fileId, rev: plan.rev, manifestId };
  };

  const holdersOf = async (s, ids) => {
    const holders = [];
    if (s.server !== null) {
      await s.server.refresh(ids, true).catch((error) => {
        for (const id of ids) s.server.forget(id);
        report(error);
      });
      holders.push({
        id: 'server',
        persistent: true,
        authorized: true,
        has: (id) => s.server.has(id) === true,
      });
    }
    return holders;
  };

  const evict = async ({ fileId, explicit = false } = {}) => {
    const s = await need();
    const { manifest, view } = await lookup(s, fileId);
    const { entries } = await index(s);
    const holders = await holdersOf(s, chunkEntries(manifest));
    const pinned = settings.selected.fileIds.includes(fileId);
    const local = new Map();
    let bytes = 0;
    manifest.chunks.forEach((entry, index) => {
      const id = entry.slice(0, 64);
      if (!s.bodies.has(view.manifestId) || local.has(id)) return;
      const size = chunkLength(manifest, index) + TAG_BYTES;
      local.set(id, { size, pinned });
      bytes += size;
    });
    const plan = planEviction({
      local,
      entries,
      holders,
      self: 'local',
      need: bytes,
      explicit,
      now: now(),
    });
    const refused = plan.refused;
    const needsConfirmation = refused.some(
      (item) => item.reason === 'only-copy',
    );
    if (needsConfirmation && !explicit) {
      return { evicted: 0, refused, needsConfirmation: true, warnings: [] };
    }
    if (plan.evict.length !== local.size || plan.evict.length === 0) {
      return {
        evicted: 0,
        refused,
        needsConfirmation,
        warnings: plan.warnings,
      };
    }
    if (scopeOf()?.store !== s.store) fail('files/no-access');
    const removed = await s.bodies.evict(view.manifestId);

    outcomes.delete(view.manifestId);
    cache = null;
    broadcast('files/changed', { fileId });
    const { warnings } = plan;
    return {
      evicted: removed ? plan.evict.length : 0,
      refused,
      needsConfirmation: false,
      warnings,
    };
  };

  const BATCH = 256;

  const removeRemote = async (s, ids) => {
    if (remote === null) return 0;
    let removed = 0;
    for (let at = 0; at < ids.length; at += BATCH) {
      const batch = ids.slice(at, at + BATCH);
      try {
        if (scopeOf()?.store !== s.store) break;
        const done = await remote.remove(s.scope, batch);
        removed += done?.removed ?? 0;
      } catch (error) {
        report(error);
        break;
      }
    }
    return removed;
  };

  const collect = async () => {
    const s = await need();
    const loaded = await s.catalog.load();
    const { minRetention, maxOffline, grace } = settings.retention;
    const known = devices();
    const time = now();
    const filesToExpire = new Set();
    let ready = 0;
    let waiting = 0;
    let { entries } = loaded;
    for (const entry of entries) {
      if (entry.state !== 'deleted') continue;
      const status = tombstoneStatus({
        entry,
        devices: known,
        now: time,
        minRetention,
        maxOffline,
      });
      if (status.ready && known.length > 0) {
        filesToExpire.add(entry.fileId);
        ready++;
      } else {
        waiting++;
      }
    }
    if (scopeOf()?.store !== s.store) fail('files/no-access');
    if (ready > 0) {
      for (const { fileId, manifestId } of entries) {
        if (filesToExpire.has(fileId)) expired.add(manifestId);
      }
      await writeState(s, { expired: [...expired] });
      entries = (await s.catalog.load()).entries;
    }
    const staged = new Set();
    for (const job of jobs.values()) staged.add(job.id);
    const stored = new Map();
    for (const [id, { at }] of s.blobs.stored()) {
      stored.set(id, { at, staged: staged.has(id) });
    }
    const plan = planCollect({ stored, entries, now: time, grace });
    const candidates = new Map();
    for (const id of plan.remove) {
      if (scopeOf()?.store !== s.store) fail('files/no-access');
      await s.bodies.evict(id, candidates);
      await s.blobs.remove(id, candidates);
    }
    await s.blobs.flush();
    await collectCandidates(storage, candidates, s.signal);
    const remoteRemoved = await removeRemote(s, plan.remove);
    cache = null;
    return {
      removed: plan.remove.length,
      remoteRemoved,
      kept: plan.kept,
      tombstones: { ready, waiting },
    };
  };

  const configure = async (patch = {}) => {
    const s = await need();
    const next = normalizeSettings(patch, settings);
    await writeState(s, { settings: next });
    settings = next;
    broadcast('files/state', { settings });
    kick();
    return settings;
  };

  const state = async () => {
    const s = await current();
    const profile = await profileOf();
    const base = {
      settings: { ...settings, profile },
      blobs: s?.blobs.count() ?? 0,
      pending: uploads.size,
    };
    const active = [...jobs.values()]
      .filter((job) => !job.signal?.aborted)
      .map((job) => ({ manifest: job.id, ...job.progress }));
    if (s === null) return { ...base, state: 'no-access', active };
    const loaded = await index(s);
    const done = loaded.files.filter((file) => file.complete).length;
    const total = loaded.files.length;
    const files = { total, complete: done, pending: loaded.pending.length };
    return { ...base, state: 'ready', files, active };
  };

  const referenced = async () => {
    const s = await current();
    if (s === null) return null;
    const { items } = await index(s);
    const ids = new Set();
    for (const { manifest, id } of items) {
      ids.add(id);
      for (const chunk of chunkEntries(manifest)) ids.add(chunk);
    }
    return { scope: s.scope, ids };
  };

  const notify = (reset = false) => {
    if (reset) {
      session?.lifetime.abort();
      session = null;
      settings = DEFAULTS;
      uploads = new Set();
      expired = new Set();
      outcomes.clear();
    }
    cache = null;
    return reconcile();
  };

  return {
    get blobs() {
      return session?.blobs ?? { has: () => false, read: async () => null };
    },
    open: current,
    state,
    list,
    add,
    fetch: fetchFile,
    cancel,
    range: rangeOf,
    describe,
    serveLocal,
    remove,
    evict,
    collect,
    configure,
    settings: () => settings,
    referenced,
    notify,
    kick,
    reconcile,
    current,
    pass,
    maxLength: MAX_LENGTH,
  };
};

export { createFileService, readFileSettings };
