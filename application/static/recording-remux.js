import { mp4Index } from './recording-remux-mp4.js';
import { webmIndex } from './recording-remux-webm.js';

const BLOCK = 4 * 1024 * 1024;
const COPY_BLOCK = 16 * 1024 * 1024;

const readerOf = (file, signal) => {
  let cache = new Uint8Array();
  let offset = 0;
  const read = async (at, size) => {
    signal.throwIfAborted();
    if (at < offset || at + size > offset + cache.length) {
      const gap = at - offset - cache.length;
      const nearby = cache.length && at >= offset && gap < BLOCK / 4;
      const window = nearby ? BLOCK : 65536;
      offset = at;
      const end = Math.min(file.size, at + Math.max(window, size));
      cache = new Uint8Array(await file.slice(at, end).arrayBuffer(signal));
      if (cache.length !== end - at) {
        throw new Error('Incomplete recording range.');
      }
    }
    return cache.subarray(at - offset, at - offset + size);
  };
  return read;
};

const planRemux = async (file, extension, timeline, duration, signal) => {
  const read = readerOf(file, signal);
  const index = extension === 'webm' ? webmIndex : mp4Index;
  const { keys, build } = await index(file, read, signal);
  const edges = [
    0,
    ...keys.slice(1).filter((t) => t > 0 && t < duration),
    duration,
  ];
  if (edges.some((t, i) => i && t < edges[i - 1])) {
    throw new Error('Unordered keyframes.');
  }
  const kept = [];
  let output = 0;
  let indexOfEdge = 0;
  for (const range of timeline.kept) {
    while (edges[indexOfEdge] < range.start) indexOfEdge++;
    const start = edges[indexOfEdge];
    while (edges[indexOfEdge + 1] <= range.end) indexOfEdge++;
    const end = edges[indexOfEdge];
    if (end <= start) continue;
    kept.push({ start, end, output });
    output += end - start;
  }
  if (!kept.length) {
    throw new Error(
      'No complete GOP remains. Widen the range or select frame-accurate mode.',
    );
  }
  const actual = { kept, duration: output };
  const parts = build(actual, duration);
  const size = parts.reduce((n, p) => n + (p.byteLength ?? p.end - p.start), 0);
  return { timeline: actual, size, parts };
};

const copyRemux = async (file, plan, write, signal) => {
  let block = new Uint8Array(COPY_BLOCK);
  let used = 0;
  for (const part of plan.parts) {
    const size = part.byteLength ?? part.end - part.start;
    for (let at = 0; at < size;) {
      signal.throwIfAborted();
      const count = Math.min(size - at, COPY_BLOCK - used);
      const bytes =
        part instanceof Uint8Array
          ? part.subarray(at, at + count)
          : new Uint8Array(
              await file
                .slice(part.start + at, part.start + at + count)
                .arrayBuffer(signal),
            );
      if (bytes.length !== count) {
        throw new Error('Incomplete recording range.');
      }
      block.set(bytes, used);
      used += count;
      at += count;
      if (used === COPY_BLOCK) {
        await write(block);
        block = new Uint8Array(COPY_BLOCK);
        used = 0;
      }
    }
  }
  if (used) await write(block.subarray(0, used));
};

export { readerOf, planRemux, copyRemux };
