import { isFolderRecording, isOpen, RECORDINGS } from './recording-files.js';
import { sha256Hex } from './hash.js';

const VERSION = 3;
const KEY_BYTES = 64;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const audioCacheOf = async (part, file) => {
  const { entry, localIndex, duration } = part;
  if (!entry || isOpen(entry) || isFolderRecording(entry)) return null;
  if (!Number.isSafeInteger(localIndex) || !Number.isFinite(file?.size)) {
    return null;
  }
  const root = await navigator.storage.getDirectory();
  const recordings = await root.getDirectoryHandle(RECORDINGS);
  const directory = await recordings.getDirectoryHandle(entry.id);
  const name = `audio-analysis-${localIndex}.bin`;
  const identity = [VERSION, entry.id, localIndex, duration, file.size];
  const key = await sha256Hex(encoder.encode(JSON.stringify(identity)));
  return { directory, name, key };
};

const readAudioCache = async ({ directory, name, key }, values) => {
  const handle = await directory.getFileHandle(name);
  const file = await handle.getFile();
  if (file.size !== KEY_BYTES + values.byteLength) return false;
  const bytes = await file.arrayBuffer();
  if (decoder.decode(new Uint8Array(bytes, 0, KEY_BYTES)) !== key) return false;
  values.set(new Float32Array(bytes, KEY_BYTES));
  return true;
};

const writeAudioCache = async ({ directory, name, key }, values, signal) => {
  signal.throwIfAborted();
  const handle = await directory.getFileHandle(name, { create: true });
  const writer = await handle.createWritable();
  try {
    await writer.write(new Blob([encoder.encode(key), values]));
    signal.throwIfAborted();
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
};

export { audioCacheOf, readAudioCache, writeAudioCache };
