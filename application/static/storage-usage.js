import { sizeText } from './recording-files.js';

const PARTS = [
  ['recordings', 'Recordings'],
  ['app', 'Other browser storage'],
];
const PERCENT = 100;
const MIN_SHARE = 0.5;

const bytesOf = (value) => (Number.isFinite(value) && value > 0 ? value : 0);

const FILE_GROUPS = {
  blobs: 'Saved files and media',
  pending: 'Temporary files',
  replica: 'Local messages and records',
  account: 'Account and device data',
  other: 'Other local files',
};
const ACCOUNT_DIRS = new Set([
  'identity',
  'membership',
  'protected',
  'pairing',
]);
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

const fileGroup = (name) => {
  if (name === 'blobs') return 'blobs';
  if (name === 'pending' || name === 'recovery') return 'pending';
  return 'replica';
};

const fileBytes = async (entry, signal) => {
  signal?.throwIfAborted();
  if (entry.kind === 'file') {
    try {
      return (await entry.getFile()).size;
    } catch (error) {
      if (error.name === 'NotFoundError') return 0;
      throw error;
    }
  }
  let total = 0;
  try {
    for await (const child of entry.values()) {
      total += await fileBytes(child, signal);
    }
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
  }
  return total;
};

const fileSizes = async (storage, signal) => {
  const sizes = new Map();
  const add = async (group, entry) => {
    const size = await fileBytes(entry, signal);
    if (size > 0) sizes.set(group, (sizes.get(group) ?? 0) + size);
  };
  const root = await storage.getDirectory();
  for await (const entry of root.values()) {
    signal?.throwIfAborted();
    if (entry.name === 'xxii-storage' && entry.kind === 'directory') {
      for await (const child of entry.values()) {
        await add(fileGroup(child.name), child);
      }
    } else {
      const group = ACCOUNT_DIRS.has(entry.name) ? 'account' : 'other';
      await add(group, entry);
    }
  }
  return Array.from(sizes, ([key, bytes]) => ({
    key,
    label: FILE_GROUPS[key],
    bytes,
  }));
};

const storageDetails = async (storage, signal) => {
  const rows = await fileSizes(storage, signal).catch(() => null);
  signal?.throwIfAborted();
  return rows?.sort((a, b) => b.bytes - a.bytes) ?? null;
};

const breakdownOf = ({ usage, quota, sizes } = {}) => {
  const recordings = bytesOf(sizes?.recordings);
  const app = Math.max(0, bytesOf(usage) - recordings);
  const total = recordings + app;
  return { recordings, app, total, quota: bytesOf(quota) };
};

const sharesOf = ({ recordings, app, total, quota }) => {
  const scale = Math.max(quota, total);
  const shareOf = (bytes) => {
    if (scale === 0 || bytes === 0) return 0;
    return Math.max(MIN_SHARE, (bytes / scale) * PERCENT);
  };
  return {
    recordings: shareOf(recordings),
    app: shareOf(app),
  };
};

const usageText = ({ total, quota }) => {
  const used = `Browser storage · ${sizeText(total)} used`;
  if (!Number.isFinite(quota) || quota <= 0) return used;
  return `${used} · ${sizeText(quota - total)} available of ${sizeText(quota)}`;
};

const partTexts = (breakdown) =>
  PARTS.map(([name, label]) => ({
    name,
    text: `${label} ${sizeText(breakdown[name])}`,
  }));

const partsText = (breakdown) =>
  partTexts(breakdown)
    .map(({ text }) => text)
    .join(' · ');

export { PARTS, estimate, breakdownOf, sharesOf };
export { usageText, partTexts, partsText, storageDetails };
