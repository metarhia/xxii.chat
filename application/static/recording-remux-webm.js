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
  readNext,
  readSize,
  SEGMENT_CHILDREN,
  durationBytesOf,
} from './recording-webm.js';
import {
  checkSound,
  cutSound,
  isOrdered,
  opusPacketOf,
  opusSkip,
  opusSound,
} from './recording-sound-cut.js';
import { textError } from './coded-error.js';

const CUES = 0x1c53bb6b;
const MAX_CLUSTER_TICKS = 30000;
const MAX_SMALL = 64;
const RANGE = 0;
const SMALL = 1;
const LARGE = 2;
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

const blockHead = (track, relative, key, size) => {
  const flags = Uint8Array.of(key ? 0x80 : 0);
  const body = join(encodeSize(track), relative, flags);
  return join(head(0xa3, body.length + size), body);
};

const timeOf = (ticks, scale) => Math.round((ticks * scale) / 1e6);

class Table {
  #columns = null;
  #size = 256;

  constructor(columns) {
    this.#columns = Object.entries(columns);
    this.count = 0;
    for (const [name, Type] of this.#columns) this[name] = new Type(this.#size);
  }

  add(row) {
    if (this.count === this.#size) this.#grow();
    for (const [name] of this.#columns) this[name][this.count] = row[name];
    this.count++;
  }

  #grow() {
    this.#size *= 2;
    for (const [name, Type] of this.#columns) {
      const larger = new Type(this.#size);
      larger.set(this[name]);
      this[name] = larger;
    }
  }
}

class Pieces {
  #table = new Table({
    kind: Uint8Array,
    start: Float64Array,
    end: Float64Array,
  });

  #bytes = new Uint8Array(1024);
  #used = 0;
  #large = [];

  get count() {
    return this.#table.count;
  }

  add(part, isNew) {
    if (part instanceof Uint8Array) return void this.#addBytes(part);
    const { start, end } = part;
    const { kind, end: ends, count } = this.#table;
    const last = count - 1;
    const isNext = !isNew && kind[last] === RANGE && ends[last] === start;
    if (isNext) ends[last] = end;
    else this.#table.add({ kind: RANGE, start, end });
  }

  *slice(from, to) {
    const { kind, start, end } = this.#table;
    for (let i = from; i < to; i++) {
      if (kind[i] === LARGE) yield this.#large[start[i]];
      else if (kind[i] === SMALL) yield this.#bytes.subarray(start[i], end[i]);
      else yield { start: start[i], end: end[i] };
    }
  }

  #addBytes(data) {
    if (data.length > MAX_SMALL) {
      this.#table.add({ kind: LARGE, start: this.#large.length, end: 0 });
      this.#large.push(data);
      return;
    }
    const start = this.#used;
    const end = start + data.length;
    if (end > this.#bytes.length) {
      const larger = new Uint8Array(this.#bytes.length * 2);
      larger.set(this.#bytes);
      this.#bytes = larger;
    }
    this.#bytes.set(data, start);
    this.#used = end;
    this.#table.add({ kind: SMALL, start, end });
  }
}

const clustersOf = (items, write) => {
  const clusters = [];
  const pieces = new Pieces();
  let cluster = null;
  for (const item of items) {
    const { ticks, opens } = item;
    const isFull = cluster && ticks - cluster.ticks > MAX_CLUSTER_TICKS;
    if (!cluster || opens || isFull) {
      const from = pieces.count;
      cluster = { ticks, from, to: from, size: 0, key: opens };
      clusters.push(cluster);
    }
    const relative = new Uint8Array(2);
    new DataView(relative.buffer).setInt16(0, ticks - cluster.ticks);
    for (const part of write(item, relative)) {
      pieces.add(part, cluster.from === pieces.count);
      cluster.size += part.byteLength ?? part.end - part.start;
    }
    cluster.to = pieces.count;
  }
  return { clusters, pieces };
};

const layoutWebm = (movie, timeline, { clusters, pieces }) => {
  const { ebml, info, tracks, scale, video } = movie;
  const duration = element(0x4489, durationBytesOf(timeline.duration, scale));
  const meta = element(INFO, join(...info, duration));
  const cues = [];
  let length = 0;
  const openingOf = ({ ticks, size }) => {
    const clock = uint(TIMECODE, ticks);
    return join(head(CLUSTER, size + clock.length), clock);
  };
  for (const cluster of clusters) {
    const { ticks, key, size } = cluster;
    if (key) cues.push({ ticks, position: length });
    length += openingOf(cluster).length + size;
  }
  const cueSize = cue(0, video, 0).length * cues.length;
  const cueHead = head(CUES, cueSize);
  const base = meta.length + tracks.length + cueHead.length + cueSize;
  const cueParts = cues.map((c) => cue(c.ticks, video, base + c.position));
  const front = [ebml, OPEN_SEGMENT, meta, tracks, cueHead, ...cueParts];
  const parts = function* () {
    yield* front;
    for (const cluster of clusters) {
      yield openingOf(cluster);
      yield* pieces.slice(cluster.from, cluster.to);
    }
  };
  return { [Symbol.iterator]: parts };
};

const trackOf = (data) => {
  const kind = field(data, 0x83);
  check(kind === 1 || kind === 2);
  const codec = elements(data).find((b) => b.id === 0x86);
  const name = codec ? data.subarray(codec.start, codec.end) : [];
  const isOpus = String.fromCharCode(...name).startsWith('A_OPUS');
  const setup = elements(data).find((b) => b.id === 0x63a2);
  const delay = elements(data).find((b) => b.id === 0x56aa);
  const opus = isOpus && setup ? data.subarray(setup.start, setup.end) : null;
  check(!isOpus || opus?.length >= 19);
  return {
    number: field(data, 0xd7),
    isVideo: kind === 1,
    isOpus,
    isPlain: opus?.[18] === 0,
    skip: opus ? opusSkip(opus, delay ? unsignedOf(data, delay) : null) : 0,
    packets: [],
    blocks: new Table({
      start: Float64Array,
      size: Uint32Array,
      clock: Uint32Array,
      relative: Int16Array,
      key: Uint8Array,
      ticks: Float64Array,
    }),
  };
};

const blockOf = async (item, at, read) => {
  let block = item;
  let key = true;
  if (item.id === 0xa0) {
    for (let pos = item.start; pos < item.end;) {
      const sub = await at(pos);
      check(sub.end >= sub.start && sub.end <= item.end);
      if (sub.id === 0xa1) block = sub;
      if (sub.id === 0xfb) key = false;
      pos = sub.end;
    }
    check(block !== item);
  }
  const { start, end } = block;
  const data = await read(start, Math.min(16, end - start));
  const track = readSize(data, 0);
  check(track && data.length >= track.length + 3);
  const { length } = track;
  const flags = data[length + 2];
  check(!(flags & 6));
  return {
    track: track.value,
    relative: new DataView(data.buffer, data.byteOffset).getInt16(length),
    clock: start + length,
    key: item.id === 0xa0 ? key : Boolean(flags & 128),
    toc: data.subarray(length + 3, length + 5),
  };
};

const cutPictures = function* (blocks, timeline, sourceDuration, scale) {
  const unit = 1e6 / scale;
  const { key, ticks, count } = blocks;
  const reaches = (i, edge) => key[i] && timeOf(ticks[i], scale) >= edge;
  let index = 0;
  for (const { start, end, output } of timeline.kept) {
    const shift = Math.round((output - start) * unit);
    const edge = end === sourceDuration ? Infinity : end;
    if (start > 0) {
      while (index < count && !reaches(index, start)) index++;
    }
    while (index < count && !reaches(index, edge)) {
      const opens = key[index] === 1;
      yield { blocks, index, ticks: ticks[index] + shift, opens };
      index++;
    }
  }
};

const soundItems = function* ({ blocks, number }, packets) {
  for (const { index, time, data } of packets) {
    const ticks = Math.round(time);
    yield { blocks, index, ticks, opens: false, data, number };
  }
};

const merged = function* (sources, isBefore) {
  const heads = sources.map((source) => source.next());
  const next = () => {
    let first = -1;
    for (const [i, { done, value }] of heads.entries()) {
      if (done) continue;
      if (first < 0 || isBefore(value, heads[first].value)) first = i;
    }
    return first;
  };
  for (let i = next(); i >= 0; i = next()) {
    yield heads[i].value;
    heads[i] = sources[i].next();
  }
};

const movedBlock = ({ blocks, index, ticks, data, number }, relative) => {
  if (data) return [blockHead(number, relative, true, data.length), data];
  const start = blocks.start[index];
  const end = start + blocks.size[index];
  const clock = start + blocks.clock[index];
  const [high, low] = relative;
  const isSame = ((high << 24) >> 16) + low === blocks.relative[index];
  if (isSame) return [{ start, end }];
  check(ticks >= 0);
  return [{ start, end: clock }, relative, { start: clock + 2, end }];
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
  const nextAt = async (pos, isOpen = true) => {
    const isLast = isOpen && segment.end < 0;
    const next = await readNext(read, pos, file.size, isLast);
    check(next.element || next.isOver);
    return next.element;
  };
  let tracks, video, info, scale;
  const lists = new Map();
  const packets = new Map();
  const packetOf = (toc) => {
    const id = (toc[0] << 16) | ((toc[1] ?? 0) << 8) | toc.length;
    if (!packets.has(id)) packets.set(id, opusPacketOf(toc));
    return packets.get(id);
  };
  for (let pos = segment.start; pos < file.size;) {
    signal.throwIfAborted();
    const item = await nextAt(pos);
    if (!item) break;
    if (item.id === CLUSTER) {
      check(video && scale);
      let start = item.start;
      let ticks;
      const isOpen = item.end < 0 || item.isTorn;
      while (start < (item.end < 0 ? file.size : item.end)) {
        const b = await nextAt(start, isOpen);
        if (!b) {
          start = file.size;
          break;
        }
        if (item.end < 0 && SEGMENT_CHILDREN.has(b.id)) break;
        check(b.end >= b.start && (item.end < 0 || b.end <= item.end));
        if (b.id === TIMECODE) {
          check(b.end - b.start <= 8);
          ticks = unsignedOf(await read(b.start, b.end - b.start), {
            start: 0,
            end: b.end - b.start,
          });
        } else if (b.id === 0xa3 || b.id === 0xa0) {
          const { track, toc, ...block } = await blockOf(b, at, read);
          const list = lists.get(track);
          check(list && Number.isSafeInteger(ticks));
          if (list.isOpus) list.packets.push(packetOf(toc));
          const { key, relative } = block;
          const moment = ticks + relative;
          const size = b.end - start;
          const clock = block.clock - start;
          list.blocks.add({ start, size, clock, relative, key, ticks: moment });
        } else {
          check([0xec, 0xbf, 0xa7, 0xab].includes(b.id));
        }
        start = b.end;
      }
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
          const track = trackOf(data.subarray(entry.start, entry.end));
          check(!track.isVideo || !video);
          if (track.isVideo) video = track;
          lists.set(track.number, track);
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
  check(video?.blocks.count && video.blocks.key[0] && tracks && info);
  const keys = [];
  for (let i = 0; i < video.blocks.count; i++) {
    if (video.blocks.key[i]) keys.push(timeOf(video.blocks.ticks[i], scale));
  }
  const unit = 1e6 / scale;
  const build = (timeline, sourceDuration) => {
    const pictures = cutPictures(video.blocks, timeline, sourceDuration, scale);
    const sound = [];
    for (const track of lists.values()) {
      const { isVideo, isOpus, isPlain, blocks } = track;
      if (isVideo || !blocks.count) continue;
      const times = Array.from(blocks.ticks.subarray(0, blocks.count));
      const isPlainSound = isOpus && isPlain && isOrdered(times);
      const key = 'recording.error.webmLayout';
      checkSound(isPlainSound, key);
      const lead = track.skip * unit;
      const source = opusSound(times, track.packets, { unit, lead });
      const cut = cutSound(source, timeline, sourceDuration, unit, key);
      sound.push(soundItems(track, cut));
    }
    const isBefore = (a, b) => a.ticks < b.ticks;
    const items = merged([pictures, merged(sound, isBefore)], isBefore);
    const clusters = clustersOf(items, movedBlock);
    const movie = { ebml, info, tracks, scale, video: video.number };
    return layoutWebm(movie, timeline, clusters);
  };
  return { keys, build };
};

export { webmIndex, layoutWebm, clustersOf, blockHead, element };
