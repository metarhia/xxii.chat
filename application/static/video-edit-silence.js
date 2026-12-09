import {
  MAX_AUDIO_CACHE_BYTES,
  audioCacheOf,
  readAudioCache,
  writeAudioCache,
} from './recording-audio-cache.js';
import { recordingFile } from './recording-client.js';

const AUDIO_WINDOW_MS = 50;
const QUIET_LEVEL = 0.0126;
const EDGE_MS = 125;
const MAX_DECODE_MS = 2 * 60 * 60 * 1000;
const MAX_DECODE_BYTES = 512 * 1024 * 1024;
const WAVEFORM_WORKER = new URL(
  './recording-waveform-worker.js',
  import.meta.url,
);
let background = Promise.resolve();

const emptyLevels = (count) => {
  const values = new Float32Array(count * 2);
  values.fill(Number.NaN);
  return values;
};

const silenceCuts = (values, duration, minimum) => {
  const cuts = [];
  let start = null;
  let audible = false;
  const finish = (end) => {
    if (start !== null && end - start >= minimum && end - start > 2 * EDGE_MS) {
      cuts.push({ start: start + EDGE_MS, end: end - EDGE_MS });
    }
    start = null;
  };
  for (let index = 0; index < values.length; index += 2) {
    const time = (index / 2) * AUDIO_WINDOW_MS;
    const level = values[index];
    if (!Number.isFinite(level)) {
      finish(time);
      continue;
    }
    if (level < QUIET_LEVEL) {
      start ??= time;
    } else {
      audible = true;
      finish(time);
    }
  }
  finish(duration);
  return audible ? cuts : [];
};

const audioLevels = (audio, values, signal) => {
  const channels = Array.from({ length: audio.numberOfChannels }, (_, index) =>
    audio.getChannelData(index),
  );
  const step = (audio.sampleRate * AUDIO_WINDOW_MS) / 1000;
  for (let index = 0; index < values.length / 2; index++) {
    signal.throwIfAborted();
    const start = Math.ceil(index * step);
    const end = Math.min(audio.length, Math.ceil((index + 1) * step));
    if (start >= end) break;
    let rms = 0;
    let peak = 0;
    for (const samples of channels) {
      let square = 0;
      for (let i = start; i < end; i++) {
        const value = samples[i];
        square += value * value;
        peak = Math.max(peak, Math.abs(value));
      }
      rms = Math.max(rms, Math.sqrt(square / (end - start)));
    }
    values[index * 2] = rms;
    values[index * 2 + 1] = peak;
  }
};

const workerLevels = (file, part, values, signal, progress, sampled) => {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const worker = new Worker(WAVEFORM_WORKER, { type: 'module' });
    const listeners = new AbortController();
    const finish = (error) => {
      if (listeners.signal.aborted) return;
      listeners.abort();
      worker.terminate();
      if (error) reject(error);
      else resolve();
    };
    signal.addEventListener('abort', () => finish(signal.reason), {
      once: true,
      signal: listeners.signal,
    });
    worker.onerror = (event) => finish(new Error(event.message));
    worker.onmessageerror = () =>
      finish(new Error('Could not read the waveform.'));
    let received = 0;
    worker.onmessage = ({ data }) => {
      if (data.error) return void finish(new Error(data.error));
      const end = received + data.values.length;
      if (data.start * 2 !== received || end > values.length) {
        return void finish(new Error('Unexpected audio analysis data.'));
      }
      values.set(data.values, received);
      received = end;
      if (data.done && received < values.length) {
        values.fill(Number.NaN, received);
        received = values.length;
      }
      const time = Math.min(part.duration, (received / 2) * AUDIO_WINDOW_MS);
      progress(part.start + time);
      sampled?.(values.subarray(0, received));
      if (data.done) finish();
    };
    try {
      const source =
        file.recording && !file.blob
          ? { recording: file.recording }
          : { file: file.blob ?? file };
      worker.postMessage({ ...source, duration: part.duration });
    } catch (error) {
      finish(error);
    }
  });
};

const decode = async (file, part, values, signal, progress, sampled) => {
  if (globalThis.AudioDecoder && globalThis.Worker) {
    try {
      await workerLevels(file, part, values, signal, progress, sampled);
      return values;
    } catch (error) {
      signal.throwIfAborted();
      if (part.duration > MAX_DECODE_MS || file.size > MAX_DECODE_BYTES) {
        throw error;
      }
      values.fill(Number.NaN);
    }
  }
  if (
    !globalThis.OfflineAudioContext ||
    part.duration > MAX_DECODE_MS ||
    file.size > MAX_DECODE_BYTES
  ) {
    throw new Error('Audio analysis is unavailable for this video.');
  }
  signal.throwIfAborted();
  const audio = new globalThis.OfflineAudioContext(1, 1, 16000);
  const bytes = file.recording
    ? await file.slice().arrayBuffer(signal)
    : await file.arrayBuffer();
  signal.throwIfAborted();
  audioLevels(await audio.decodeAudioData(bytes), values, signal);
  return values;
};

const levelsOf = async (part, source, signal, progress, sampled) => {
  signal.throwIfAborted();
  const count = Math.ceil(part.duration / AUDIO_WINDOW_MS);
  const values = emptyLevels(count);
  if (!part.audio) return values;
  const cacheOf = (file) => audioCacheOf(part, file).catch(() => null);
  const cached = (cache) =>
    cache && readAudioCache(cache, values).catch(() => false);
  const cache = await cacheOf(part.entry);
  const analyze = async () => {
    if (await cached(cache)) return;
    signal.throwIfAborted();
    const file = await source(part, signal, true);
    const target = file.size === part.entry?.size ? cache : await cacheOf(file);
    const hit = target !== cache && cached(target);
    if (await hit) return;
    await decode(file, part, values, signal, progress, sampled);
    if (target) await writeAudioCache(target, values, signal).catch(() => {});
  };
  const locks = globalThis.navigator?.locks;
  if (cache && locks) await locks.request(cache.url, { signal }, analyze);
  else await analyze();
  signal.throwIfAborted();
  progress(part.start + part.duration);
  return values;
};

const prepareWaveform = (entry, audio) => {
  if (!audio || !globalThis.caches || entry?.state !== 'done') return;
  const { duration } = entry;
  const count = Math.ceil(duration / AUDIO_WINDOW_MS);
  const bytes = count * 2 * Float32Array.BYTES_PER_ELEMENT;
  if (!(bytes > 0 && bytes <= MAX_AUDIO_CACHE_BYTES)) return;
  const part = { entry, localIndex: 0, audio, start: 0, duration };
  const source = () => recordingFile(entry);
  background = background
    .then(async () => {
      await levelsOf(part, source, new AbortController().signal, () => {});
    })
    .catch(() => {});
};

const findSilentCuts = async (
  parts,
  source,
  minimum,
  signal,
  progress,
  cache,
) => {
  const cuts = [];
  for (const part of parts) {
    signal.throwIfAborted();
    if (!part.audio) continue;
    progress(part.start);
    let levels = cache.get(part.key);
    if (!levels) {
      levels = await levelsOf(part, source, signal, progress);
      cache.set(part.key, levels);
    }
    progress(part.end);
    for (const { start, end } of silenceCuts(levels, part.duration, minimum)) {
      cuts.push({ start: part.start + start, end: part.start + end });
    }
  }
  return cuts;
};

export {
  AUDIO_WINDOW_MS,
  audioLevels,
  emptyLevels,
  silenceCuts,
  findSilentCuts,
  levelsOf,
  prepareWaveform,
};
