import { fail } from './canonical.js';
import { MIN_RETENTION, MAX_OFFLINE, GRACE } from './file-retention.js';

const VERSION = 1;
const PROFILES = ['full', 'lightweight', 'local'];
const MODES = ['on-demand', 'selected', 'full'];
const KINDS = ['file', 'image', 'video', 'audio', 'recording'];
const MAX_SELECTED = 1024;
const MAX_WINDOW = 16;

const DEFAULTS = {
  v: VERSION,
  profile: 'full',
  mode: 'on-demand',
  selected: { kinds: [], fileIds: [] },
  limits: {
    total: 0,
    kinds: { file: 0, image: 0, video: 0, audio: 0, recording: 0 },
  },
  transfers: { window: 4, perSource: 2, uploads: 2 },
  publish: { recordings: false, media: false },
  retention: {
    minRetention: MIN_RETENTION,
    maxOffline: MAX_OFFLINE,
    grace: GRACE,
  },
};

const isCount = (value, max = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(value) && value >= 0 && value <= max;

const isRecord = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const merge = (base, patch) => {
  if (!isRecord(patch)) return base;
  const result = { ...base };
  for (const name of Object.keys(base)) {
    if (!(name in patch)) continue;
    const isNested = isRecord(base[name]);
    result[name] = isNested ? merge(base[name], patch[name]) : patch[name];
  }
  return result;
};

const normalizeSettings = (patch = {}, base = DEFAULTS) => {
  const next = merge(base, patch);
  if (!PROFILES.includes(next.profile)) fail('files/profile');
  if (!MODES.includes(next.mode)) fail('files/mode');
  const { kinds, fileIds } = next.selected;
  const isKinds = Array.isArray(kinds) && kinds.every((k) => KINDS.includes(k));
  const isIds = Array.isArray(fileIds) && fileIds.length <= MAX_SELECTED;
  if (!isKinds || !isIds || !fileIds.every((id) => typeof id === 'string')) {
    fail('files/selected');
  }
  const { total, kinds: byKind } = next.limits;
  const isLimits = isCount(total) && KINDS.every((k) => isCount(byKind[k]));
  if (!isLimits) fail('files/limits');
  const { window, perSource, uploads } = next.transfers;
  const isWindow = [window, perSource, uploads].every((n) => isCount(n, 16));
  if (!isWindow || window < 1 || perSource < 1 || uploads < 1) {
    fail('files/transfers');
  }
  if (window > MAX_WINDOW) fail('files/transfers');
  const { recordings, media } = next.publish;
  if (typeof recordings !== 'boolean' || typeof media !== 'boolean') {
    fail('files/publish');
  }
  const { minRetention, maxOffline, grace } = next.retention;
  const isRetention = [minRetention, maxOffline, grace].every((n) =>
    isCount(n),
  );
  if (!isRetention) fail('files/retention');
  return {
    ...next,
    selected: { kinds: [...new Set(kinds)], fileIds: [...new Set(fileIds)] },
  };
};

const isWanted = (item, settings) => {
  if (settings.profile !== 'full') return false;
  if (settings.mode === 'full') return true;
  if (settings.mode === 'on-demand') return false;
  const { kinds, fileIds } = settings.selected;
  return fileIds.includes(item.fileId) || kinds.includes(item.kind);
};

const planWanted = (items, settings) => {
  const { total, kinds: byKind } = settings.limits;
  const used = { total: 0 };
  const ordered = items
    .filter((item) => item.state === 'final')
    .sort((a, b) => b.at - a.at || (a.fileId < b.fileId ? -1 : 1));
  const wanted = [];
  for (const item of ordered) {
    if (!isWanted(item, settings)) continue;
    const kindLimit = byKind[item.kind] ?? 0;
    const kindUsed = used[item.kind] ?? 0;
    const isOverKind = kindLimit > 0 && kindUsed + item.length > kindLimit;
    const isOverTotal = total > 0 && used.total + item.length > total;
    if (isOverKind || isOverTotal) continue;
    used[item.kind] = kindUsed + item.length;
    used.total += item.length;
    if (!item.complete) wanted.push(item.manifestId);
  }
  return wanted;
};

export { VERSION, PROFILES, MODES, KINDS, MAX_SELECTED, DEFAULTS };
export { normalizeSettings, isWanted, planWanted };
