import { concat as join } from './canonical.js';
import {
  EBML_HEADER,
  SEGMENT,
  INFO,
  CLUSTER,
  TRACKS,
  TIMECODE,
  childrenOf,
  unsignedOf,
  scaleOf,
  encodeSize,
  readElement,
  readSize,
  SEGMENT_CHILDREN,
  durationBytesOf,
} from './recording-webm.js';
import { textError } from './coded-error.js';

const CUES = 0x1c53bb6b;
const OPEN_SEGMENT = Uint8Array.of(0x18, 0x53, 0x80, 0x67, 0xff);

const check = (ok) => {
  if (!ok) throw textError('recording.error.webmLayout');
};
const numberBytes = (n, length) => {
  const bytes = new Uint8Array(length);
  for (let i = length - 1; i >= 0; i--) {
    bytes[i] = n % 256;
    n = Math.floor(n / 256);
  }
  check(n === 0);
  return bytes;
};
const head = (id, size) =>
  join(numberBytes(id, Math.ceil(Math.log2(id + 1) / 8)), encodeSize(size));
const element = (id, bytes) => join(head(id, bytes.length), bytes);
const uint = (id, n) => element(id, numberBytes(n, 8));
const elements = (data) => {
  const items = childrenOf(data, { start: 0, end: data.length });
  check(items);
  return items;
};
const field = (data, id) => {
  const item = elements(data).find((b) => b.id === id);
  check(item);
  return unsignedOf(data, item);
};
const cue = (time, track, position) =>
  element(
    0xbb,
    join(
      uint(0xb3, time),
      element(0xb7, join(uint(0xf7, track), uint(0xf1, position))),
    ),
  );

const layoutWebm = (movie, timeline, clusters) => {
  const { ebml, info, tracks, scale, video } = movie;
  const duration = element(0x4489, durationBytesOf(timeline.duration, scale));
  const meta = element(INFO, join(...info, duration));
  const body = [];
  const cues = [];
  let length = 0;
  for (const { ticks, key, size, parts } of clusters) {
    const clock = uint(TIMECODE, ticks);
    const header = head(CLUSTER, size + clock.length);
    if (key) cues.push({ ticks, position: length });
    body.push(header, clock, ...parts);
    length += header.length + clock.length + size;
  }
  const cueSize = cue(0, video, 0).length * cues.length;
  const cueHead = head(CUES, cueSize);
  const base = meta.length + tracks.length + cueHead.length + cueSize;
  const cueParts = cues.map((c) => cue(c.ticks, video, base + c.position));
  return [ebml, OPEN_SEGMENT, meta, tracks, cueHead, ...cueParts, ...body];
};

const webmIndex = async (file, read, signal) => {
  const at = async (pos) => {
    const item = await readElement(read, pos, file.size);
    check(item && item.start <= file.size && item.end <= file.size);
    return item;
  };
  const header = await at(0);
  check(header.id === EBML_HEADER && header.end > 0 && header.end <= 4096);
  const ebml = await read(0, header.end);
  const segment = await at(header.end);
  check(
    segment.id === SEGMENT && (segment.end === -1 || segment.end === file.size),
  );
  let tracks, video, info, scale;
  const clusters = [];
  for (let pos = segment.start; pos < file.size;) {
    signal.throwIfAborted();
    const item = await at(pos);
    if (item.id === CLUSTER) {
      check(video && scale);
      let start = item.start;
      let ticks, key;
      const spans = [];
      let size = 0;
      while (start < (item.end < 0 ? file.size : item.end)) {
        const b = await at(start);
        if (item.end < 0 && SEGMENT_CHILDREN.has(b.id)) break;
        check(b.end >= b.start && (item.end < 0 || b.end <= item.end));
        if (b.id === TIMECODE) {
          check(b.end - b.start <= 8);
          ticks = unsignedOf(await read(b.start, b.end - b.start), {
            start: 0,
            end: b.end - b.start,
          });
        } else if (b.id === 0xa3 || b.id === 0xa0) {
          if (key === undefined) {
            let block = b;
            let independent = true;
            if (b.id === 0xa0) {
              for (let p = b.start; p < b.end;) {
                const sub = await at(p);
                check(sub.end >= sub.start && sub.end <= b.end);
                if (sub.id === 0xa1) block = sub;
                if (sub.id === 0xfb) independent = false;
                p = sub.end;
              }
              check(block !== b);
            }
            const data = await read(
              block.start,
              Math.min(12, block.end - block.start),
            );
            const track = readSize(data, 0);
            check(track && data.length >= track.length + 3);
            if (track.value === video) {
              key =
                b.id === 0xa0
                  ? independent
                  : Boolean(data[track.length + 2] & 128);
            }
          }
          const prev = spans.at(-1);
          if (prev && prev.end === start) prev.end = b.end;
          else spans.push({ start, end: b.end });
          size += b.end - start;
        } else {
          check([0xec, 0xbf, 0xa7, 0xab].includes(b.id));
        }
        start = b.end;
      }
      check(Number.isSafeInteger(ticks) && size);
      clusters.push({
        ticks,
        key,
        spans,
        size,
        time: Math.round((ticks * scale) / 1e6),
      });
      pos = start;
      continue;
    }
    check(item.end >= item.start);
    if (item.id === TRACKS || item.id === INFO) {
      check(item.end - pos < 8 * 1024 * 1024);
      const data = await read(item.start, item.end - item.start);
      if (item.id === TRACKS) {
        tracks = element(TRACKS, data);
        for (const entry of elements(data).filter((b) => b.id === 0xae)) {
          const bytes = data.subarray(entry.start, entry.end);
          const kind = field(bytes, 0x83);
          check(kind === 1 || kind === 2);
          if (kind === 1) {
            check(!video);
            video = field(bytes, 0xd7);
          }
        }
      } else {
        const items = elements(data);
        scale = scaleOf(data, items);
        info = items
          .filter((b) => [0x2ad7b1, 0x4d80, 0x5741].includes(b.id))
          .map((b) => data.slice(b.at, b.end));
      }
    }
    pos = item.end;
  }
  check(clusters[0]?.key && tracks && info);
  const keys = clusters.filter((c) => c.key).map((c) => c.time);
  const build = (timeline, sourceDuration) => {
    const kept = [];
    let index = 0;
    for (const range of timeline.kept) {
      while (index < clusters.length && clusters[index].time < range.start) {
        index++;
      }
      while (
        index < clusters.length &&
        (clusters[index].time < range.end || range.end === sourceDuration)
      ) {
        const { ticks: at, key, size, spans } = clusters[index++];
        const shift = Math.round(((range.output - range.start) * 1e6) / scale);
        const ticks = at + shift;
        check(ticks >= 0);
        kept.push({ ticks, key, size, parts: spans });
      }
    }
    const movie = { ebml, info, tracks, scale, video };
    return layoutWebm(movie, timeline, kept);
  };
  return { keys, build };
};

export { webmIndex, layoutWebm, head, element, join };
