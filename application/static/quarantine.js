import { fail, isHex } from './canonical.js';
import { isDeviceId, isRandomId, isUserId } from './ids.js';
import { digestOf, readOperation } from './protected-operation.js';
import { isScope } from './scopes.js';

const VERSION = 1;
const STATUSES = ['held', 'discarded', 'reapplied'];
const SOURCES = ['sync', 'peer', 'reconstruction', 'relay'];

const DEFAULTS = {
  maxEntries: 1024,
  maxPerDevice: 256,
  maxBytes: 8 * 1024 * 1024,
  maxClosed: 4096,
};

const PROVENANCE_NAMES = [
  'scope',
  'userId',
  'deviceId',
  'opId',
  'ctr',
  'membershipHead',
  'keyEpoch',
  'keyId',
  'source',
  'code',
  'reason',
  'seq',
];

const idOf = (header) => `${header.deviceId}/${header.opId}`;

const provenanceOf = (header, extra) => {
  const { scope, userId, deviceId, opId, ctr } = header;
  const { membershipHead, keyEpoch, keyId } = header;
  const { source, code, reason, seq } = extra;
  const value = { scope, userId, deviceId, opId, ctr };
  Object.assign(value, { membershipHead, keyEpoch, keyId });
  Object.assign(value, { source, code, reason, seq });
  return Object.freeze(value);
};

const isShape = (header) =>
  header !== null &&
  typeof header === 'object' &&
  isScope(header.scope) &&
  isUserId(header.userId) &&
  isDeviceId(header.deviceId) &&
  isRandomId(header.opId);

const metaOf = (entry) => ({
  id: entry.id,
  digest: entry.digest,
  size: entry.size,
  status: entry.status,
  provenance: entry.provenance,
  reapply:
    entry.reapply === null
      ? null
      : { opId: entry.reapply.opId, stage: entry.reapply.stage },
});

const createQuarantine = (options = {}) => {
  const limits = { ...DEFAULTS, ...options.limits };
  const entries = new Map();
  const closed = [];
  let bytes = 0;
  let seq = 0;
  let conflicts = 0;

  const perDevice = (deviceId) => {
    let count = 0;
    for (const entry of entries.values()) {
      const isMine = entry.provenance.deviceId === deviceId;
      if (isMine && entry.status === 'held') count++;
    }
    return count;
  };

  const heldCount = () => {
    let count = 0;
    for (const entry of entries.values()) {
      if (entry.status === 'held') count++;
    }
    return count;
  };

  const close = (entry) => {
    bytes -= entry.text === null ? 0 : entry.size;
    entry.text = null;
    closed.push(entry.id);
    while (closed.length > limits.maxClosed) {
      const old = closed.shift();
      entries.delete(old);
    }
  };

  const add = (item) => {
    const { text, header, digest, code, source = 'sync' } = item;
    const { reason = null } = item;
    const isValid = isShape(header) && isHex(digest, 32);
    const isText = typeof text === 'string' && SOURCES.includes(source);
    if (!isValid || !isText) fail('quarantine/item');
    const id = idOf(header);
    const known = entries.get(id);
    if (known !== undefined) {
      if (known.digest !== digest) {
        conflicts++;
        return { status: 'conflict', id };
      }
      const status = known.status === 'held' ? 'duplicate' : known.status;
      return { status, id };
    }
    const isFull = heldCount() >= limits.maxEntries;
    const isCrowded = perDevice(header.deviceId) >= limits.maxPerDevice;
    const isHeavy = bytes + text.length > limits.maxBytes;
    if (isFull || isCrowded || isHeavy) return { status: 'full', id };
    seq++;
    const provenance = provenanceOf(header, { source, code, reason, seq });
    const entry = { id, digest, text, size: text.length, status: 'held' };
    entry.provenance = provenance;
    entry.reapply = null;
    entries.set(id, entry);
    bytes += entry.size;
    return { status: 'added', id };
  };

  const addText = async (item) => {
    let parsed = null;
    try {
      parsed = readOperation(item.text);
    } catch {
      return { status: 'invalid', id: null };
    }
    const digest = await digestOf(item.text);
    return add({ ...item, header: parsed.header, digest });
  };

  const get = (id) => {
    const entry = entries.get(id);
    return entry === undefined ? null : metaOf(entry);
  };

  const list = (filter = {}) => {
    const { status = 'held', deviceId, scope } = filter;
    const found = [];
    for (const entry of entries.values()) {
      const { provenance } = entry;
      if (entry.status !== status) continue;
      if (deviceId !== undefined && provenance.deviceId !== deviceId) continue;
      if (scope !== undefined && provenance.scope !== scope) continue;
      found.push(metaOf(entry));
    }
    return found.sort((a, b) => a.provenance.seq - b.provenance.seq);
  };

  const heldEntry = (id) => {
    const entry = entries.get(id);
    if (entry === undefined) return fail('quarantine/unknown');
    if (entry.status !== 'held') return fail('quarantine/closed');
    return entry;
  };

  const take = (id) => heldEntry(id).text;

  const discard = (id) => {
    const entry = heldEntry(id);
    entry.status = 'discarded';
    close(entry);
    return metaOf(entry);
  };

  const release = (id) => {
    const entry = heldEntry(id);
    const { text } = entry;
    bytes -= entry.size;
    entries.delete(id);
    return { text, digest: entry.digest };
  };

  const prepare = (id, reapply) => {
    const entry = heldEntry(id);
    const { opId, digest, text } = reapply;
    if (entry.reapply !== null) return { ...entry.reapply };
    entry.reapply = { opId, digest, text, stage: 'prepared' };
    return { ...entry.reapply };
  };

  const complete = (id) => {
    const entry = entries.get(id);
    if (entry === undefined) return fail('quarantine/unknown');
    if (entry.reapply === null) return fail('quarantine/not-prepared');
    if (entry.status === 'reapplied') return metaOf(entry);
    if (entry.status !== 'held') return fail('quarantine/closed');
    entry.reapply.stage = 'done';
    entry.status = 'reapplied';
    close(entry);
    return metaOf(entry);
  };

  const reapplyOf = (id) => {
    const entry = entries.get(id);
    if (entry === undefined || entry.reapply === null) return null;
    return { ...entry.reapply };
  };

  const counts = () => {
    const result = { held: 0, discarded: 0, reapplied: 0 };
    for (const entry of entries.values()) result[entry.status]++;
    return { ...result, bytes, conflicts };
  };

  const exportState = () => ({
    v: VERSION,
    seq,
    conflicts,
    closed: closed.slice(),
    entries: [...entries.values()].map((entry) => ({
      id: entry.id,
      digest: entry.digest,
      size: entry.size,
      text: entry.text,
      status: entry.status,
      provenance: { ...entry.provenance },
      reapply: entry.reapply === null ? null : { ...entry.reapply },
    })),
  });

  const restore = (snapshot) => {
    if (snapshot.v !== VERSION) fail('quarantine/version');
    for (const item of snapshot.entries) {
      const { provenance } = item;
      const names = Object.keys(provenance).sort().join();
      const isNames = names === [...PROVENANCE_NAMES].sort().join();
      const isOk =
        isNames && isShape(provenance) && STATUSES.includes(item.status);
      if (!isOk || item.id !== idOf(provenance)) fail('quarantine/snapshot');
      const entry = { ...item, provenance: Object.freeze({ ...provenance }) };
      entries.set(entry.id, entry);
      if (entry.text !== null) bytes += entry.size;
    }
    closed.push(...snapshot.closed);
    seq = snapshot.seq;
    conflicts = snapshot.conflicts;
  };

  if (options.snapshot !== undefined) restore(options.snapshot);

  return {
    add,
    addText,
    get,
    list,
    take,
    discard,
    release,
    prepare,
    complete,
    reapplyOf,
    counts,
    has: (id) => entries.has(id),
    export: exportState,
  };
};

const candidatesOf = (snapshot, source = 'sync') =>
  snapshot.entries
    .filter((e) => e.status === 'quarantined' && typeof e.text === 'string')
    .map((e) => ({ text: e.text, code: e.code ?? 'op/revoked', source }));

export { DEFAULTS, SOURCES, idOf, candidatesOf, createQuarantine };
