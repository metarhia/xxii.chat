import { isOpen, isExternalRecording } from './recording-files.js';
import { sha256Hex } from './hash.js';

const CACHE = 'xxii-recording-waveforms-v1';
const LIMIT = 32;
const AUDIO_WINDOW_MS = 50;
const MAX_AUDIO_CACHE_BYTES = 5 * 1024 * 1024;
const encoder = new TextEncoder();

const audioCacheOf = async (part, file) => {
  const { entry, localIndex, duration } = part;
  if (!entry || isOpen(entry) || isExternalRecording(entry)) return null;
  if (!Number.isSafeInteger(localIndex) || !Number.isFinite(file?.size)) {
    return null;
  }
  const identity = [entry.id, entry.stopped, localIndex, duration, file.size];
  const key = await sha256Hex(encoder.encode(JSON.stringify(identity)));
  const url = new URL(`/recordings/waveform/${key}`, location.origin);
  return { cache: await caches.open(CACHE), url: url.href };
};

const readAudioCache = async ({ cache, url }, values) => {
  const size = values.byteLength;
  if (size > MAX_AUDIO_CACHE_BYTES) return false;
  const response = await cache.match(url);
  if (!response || Number(response.headers.get('Content-Length')) !== size) {
    return false;
  }
  const bytes = await response.arrayBuffer();
  if (bytes.byteLength !== size) return false;
  values.set(new Float32Array(bytes));
  return true;
};

const writeAudioCache = async ({ cache, url }, values, signal) => {
  signal.throwIfAborted();
  if (values.byteLength > MAX_AUDIO_CACHE_BYTES) return;
  const headers = {
    'Content-Length': String(values.byteLength),
    'Content-Type': 'application/octet-stream',
  };
  await cache.put(url, new Response(values, { headers }));
  const entries = await cache.keys();
  for (const entry of entries.slice(0, Math.max(0, entries.length - LIMIT))) {
    await cache.delete(entry);
  }
};

export { AUDIO_WINDOW_MS, MAX_AUDIO_CACHE_BYTES };
export { audioCacheOf, readAudioCache, writeAudioCache };
