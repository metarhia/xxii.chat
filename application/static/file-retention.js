import { fail } from './canonical.js';

const DAY = 24 * 60 * 60 * 1000;
const MIN_RETENTION = 30 * DAY;
const MAX_OFFLINE = 90 * DAY;
const GRACE = 7 * DAY;
const STAGED_GRACE = DAY;

const describe = (manifest, manifestId) => ({
  manifestId,
  fileId: manifest.fileId,
  rev: manifest.rev,
  state: manifest.state,
  parent: manifest.parent,
  at: manifest.at,
  chunks: manifest.chunks.map((entry) => entry.slice(0, 64)),
});

const outranks = (a, b) => {
  if (a.rev !== b.rev) return a.rev > b.rev;
  const isDeletedA = a.state === 'deleted';
  const isDeletedB = b.state === 'deleted';
  if (isDeletedA !== isDeletedB) return isDeletedA;
  return a.manifestId < b.manifestId;
};

const activeOf = (entries, expired = new Set()) => {
  const active = new Map();
  for (const entry of entries) {
    if (expired.has(entry.manifestId)) continue;
    const known = active.get(entry.fileId);
    if (known === undefined || outranks(entry, known)) {
      active.set(entry.fileId, entry);
    }
  }
  return active;
};

const isHeld = (hold, now) => {
  const { until } = hold;
  return until === null || until === undefined || until > now;
};

const liveOf = ({ entries, holds = [], expired, now }) => {
  const live = new Set();
  const keep = (entry) => {
    live.add(entry.manifestId);
    for (const id of entry.chunks) live.add(id);
  };
  for (const entry of activeOf(entries, expired).values()) keep(entry);
  const byManifest = new Map(entries.map((e) => [e.manifestId, e]));
  for (const hold of holds) {
    if (!isHeld(hold, now)) continue;
    for (const id of hold.blobs ?? []) live.add(id);
    for (const id of hold.manifests ?? []) {
      const entry = byManifest.get(id);
      if (entry === undefined) live.add(id);
      else keep(entry);
    }
  }
  return live;
};

const hasOf = (holder, id) =>
  typeof holder.has === 'function' ? holder.has(id) : holder.blobs.has(id);

const copiesOf = (id, holders, self) =>
  holders.filter(
    (holder) =>
      holder.id !== self &&
      holder.persistent === true &&
      holder.authorized === true &&
      hasOf(holder, id),
  );

const byValue = (a, b) => {
  if (a.live !== b.live) return a.live ? 1 : -1;
  if (a.used !== b.used) return a.used - b.used;
  if (a.size !== b.size) return b.size - a.size;
  return a.id < b.id ? -1 : 1;
};

const planEviction = (options) => {
  const { local, entries, holds = [], holders = [], self } = options;
  const { need, now, expired, explicit = false } = options;
  if (!Number.isSafeInteger(need) || need < 0) fail('retention/need');
  const live = liveOf({ entries, holds, expired, now });
  const candidates = [];
  const refused = [];
  for (const [id, info] of local) {
    if (info.pinned === true) {
      refused.push({ id, reason: 'pinned' });
      continue;
    }
    const isLive = live.has(id);
    const used = info.used ?? 0;
    candidates.push({ id, live: isLive, used, size: info.size });
  }
  candidates.sort(byValue);
  const evict = [];
  const warnings = [];
  let freed = 0;
  for (const item of candidates) {
    if (freed >= need) break;
    const isOnly = item.live && copiesOf(item.id, holders, self).length === 0;
    if (isOnly && !explicit) {
      refused.push({ id: item.id, reason: 'only-copy' });
      continue;
    }
    if (isOnly) warnings.push(item.id);
    evict.push(item.id);
    freed += item.size;
  }
  return { evict, freed, refused, warnings, enough: freed >= need };
};

const planDelete = (entries, fileId, options = {}) => {
  const active = activeOf(entries, options.expired).get(fileId);
  if (active === undefined) fail('retention/unknown-file');
  if (active.state === 'deleted') fail('retention/already-deleted');
  return {
    fileId,
    rev: active.rev + 1,
    parent: active.manifestId,
    state: 'deleted',
  };
};

const tombstoneStatus = (options) => {
  const { entry, devices, now, since = entry.at } = options;
  const { minRetention = MIN_RETENTION, maxOffline = MAX_OFFLINE } = options;
  if (entry.state !== 'deleted') fail('retention/not-tombstone');
  const waiting = [];
  const stale = [];
  for (const device of devices) {
    const isAcked =
      typeof device.acked === 'function'
        ? device.acked(entry.manifestId)
        : device.acked.has(entry.manifestId);
    if (isAcked) continue;
    const isStale = now - device.lastSeen > maxOffline;
    (isStale ? stale : waiting).push(device.id);
  }
  const isOld = now - since >= minRetention;
  const ready = isOld && waiting.length === 0;
  return { ready, waiting, stale, isOld };
};

const planCollect = (options) => {
  const { stored, entries, holds = [], expired, now } = options;
  const { grace = GRACE, stagedGrace = STAGED_GRACE } = options;
  const live = liveOf({ entries, holds, expired, now });
  const remove = [];
  const kept = { live: 0, young: 0 };
  for (const [id, info] of stored) {
    if (live.has(id)) {
      kept.live++;
      continue;
    }
    const age = now - info.at;
    const limit = info.staged === true ? stagedGrace : grace;
    if (age < limit || info.pinned === true) {
      kept.young++;
      continue;
    }
    remove.push(id);
  }
  return { remove, kept };
};

const completeness = (entries, has, expired) => {
  let files = 0;
  let complete = 0;
  let chunks = 0;
  let present = 0;
  const incomplete = [];
  for (const entry of activeOf(entries, expired).values()) {
    if (entry.state !== 'final') continue;
    files++;
    const here = entry.chunks.filter((id) => has(id)).length;
    chunks += entry.chunks.length;
    present += here;
    if (here === entry.chunks.length) complete++;
    else incomplete.push(entry.fileId);
  }
  return { files, complete, chunks, present, incomplete };
};

export {
  MIN_RETENTION,
  MAX_OFFLINE,
  GRACE,
  STAGED_GRACE,
  describe,
  activeOf,
  liveOf,
  copiesOf,
  planEviction,
  planDelete,
  tombstoneStatus,
  planCollect,
  completeness,
};
