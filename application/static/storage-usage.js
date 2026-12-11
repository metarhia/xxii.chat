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
  const binaries = async (directory) => {
    for await (const space of directory.values()) {
      if (space.kind !== 'directory') continue;
      const folders = new Map();
      for await (const child of space.values()) folders.set(child.name, child);
      const pending = new Set();
      if (folders.has('pending')) {
        for await (const receipt of folders.get('pending').values()) {
          if (receipt.name.endsWith('.json')) {
            pending.add(receipt.name.slice(0, -5));
          }
          await add('pending', receipt);
        }
      }
      if (folders.has('bodies')) {
        for await (const body of folders.get('bodies').values()) {
          await add(pending.has(body.name) ? 'pending' : 'blobs', body);
        }
      }
      for (const [name, folder] of folders) {
        if (name !== 'bodies' && name !== 'pending') await add('blobs', folder);
      }
    }
  };
  const root = await storage.getDirectory();
  for await (const entry of root.values()) {
    signal?.throwIfAborted();
    if (entry.name !== STORAGE_ROOT || entry.kind !== 'directory') {
      await add('other', entry);
      continue;
    }
    for await (const child of entry.values()) {
      if (child.name === 'binaries') await binaries(child);
      else await add(child.name === 'keys' ? 'account' : 'replica', child);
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

const usageText = ({ total, quota }) => {
  const used = `Browser storage · ${sizeText(total)} used`;
  if (!Number.isFinite(quota) || quota <= 0) return used;
  return `${used} · ${sizeText(quota - total)} available of ${sizeText(quota)}`;
};

export { STORAGE_NAME, STORAGE_ROOT, estimate, usageText, storageDetails };
