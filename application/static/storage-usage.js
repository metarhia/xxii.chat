import { sizeText } from './recording-files.js';

const STORAGE_NAME = 'xxii-storage-v2';
const STORAGE_ROOT = 'globalstorage-' + STORAGE_NAME;

const bytesOf = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

const FILE_GROUPS = {
  blobs: 'Saved files and media',
  pending: 'Temporary files',
  replica: 'Local messages and records',
  account: 'Account and device data',
  other: 'Other local files',
};
const readEstimate = async (storage) => {
  try {
    const reported = await storage?.estimate?.();
    return reported ?? null;
  } catch {
    return null;
  }
};

const estimateOf = (found) => {
  if (found === null) return null;
  return { usage: bytesOf(found.usage), quota: bytesOf(found.quota) };
};

const estimate = async (storage = globalThis.navigator?.storage) =>
  estimateOf(await readEstimate(storage));

const AREA_GROUPS = {
  binaries: 'blobs',
  drafts: 'pending',
  temporary: 'pending',
  records: 'replica',
  revisions: 'replica',
  indexes: 'replica',
  journals: 'replica',
  metadata: 'replica',
  audit: 'replica',
  checkpoints: 'replica',
  keys: 'account',
  unrecognized: 'other',
};

const areaBytes = ({ observable, logical }) => observable ?? logical;

const usageRows = ({ areas }) => {
  const groups = new Map();
  for (const [area, figures] of Object.entries(areas)) {
    const key = AREA_GROUPS[area] ?? 'other';
    const row = groups.get(key) ?? {
      known: 0,
      missing: 0,
      bytes: 0,
      estimated: false,
    };
    const bytes = areaBytes(figures);
    if (bytes === null) row.missing++;
    else row.known++;
    row.bytes += bytes ?? 0;
    row.estimated ||= figures.estimated;
    groups.set(key, row);
  }
  const rows = [];
  for (const [key, row] of groups) {
    const label = FILE_GROUPS[key];
    if (row.known === 0) {
      rows.push({ key, label, bytes: null, estimated: false });
    } else if (row.bytes > 0) {
      const estimated = row.estimated || row.missing > 0;
      rows.push({ key, label, bytes: row.bytes, estimated });
    }
  }
  return rows;
};

const storageDetails = async (storage, signal) => {
  if (typeof storage?.usage !== 'function') return null;
  const usage = await storage.usage({ signal }).catch(() => null);
  signal?.throwIfAborted();
  if (!usage) return null;
  return usageRows(usage).sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0));
};

const usageSize = ({ bytes, estimated }) => {
  if (bytes === null) return 'Unavailable';
  return estimated ? `about ${sizeText(bytes)}` : sizeText(bytes);
};

const usageTotal = (rows) => {
  const bytes = rows.reduce((total, row) => total + (row.bytes ?? 0), 0);
  const estimated = rows.some((row) => row.bytes === null || row.estimated);
  return { bytes, estimated };
};

const usageText = ({ total, quota }) => {
  const used = `Browser storage · ${sizeText(total)} used`;
  if (!Number.isFinite(quota) || quota <= 0) return used;
  return `${used} · ${sizeText(quota - total)} available of ${sizeText(quota)}`;
};

export {
  STORAGE_NAME,
  STORAGE_ROOT,
  estimate,
  usageText,
  usageSize,
  usageTotal,
  storageDetails,
};
