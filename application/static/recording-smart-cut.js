import { readerOf } from './recording-remux.js';
import {
  mp4Tracks,
  mp4Layout,
  selectTrack,
  movieScaleOf,
} from './recording-remux-mp4.js';
import { head, element, uint, join, cue } from './recording-remux-webm.js';
import {
  demuxFile,
  blockReaderOf,
  mp4VideoConfig,
} from './recording-edit-demux.js';
import { encodeSize, durationBytesOf } from './recording-webm.js';
import { lowerBound } from './recording-edit-logic.js';
import { delay } from './metautil.js';

const MAX_QUEUE = 8;
const WAIT_MS = 5;
const MIN_RATE = 1000000;
const MAX_RATE = 60000000;
const RATE_FACTOR = 1.5;
const MAX_CLUSTER_TICKS = 30000;
const AVC_LEVELS = [
  [3600, '1f'],
  [8192, '28'],
  [22080, '32'],
  [36864, '33'],
];

class SmartCutError extends Error {}

const check = (ok, message = 'Smart cut is unavailable for this video.') => {
  if (!ok) throw new SmartCutError(message);
};

const cleanKeys = (frames) => {
  const clean = frames.map(() => false);
  let high = -Infinity;
  const highs = frames.map(({ pts }) => {
    const before = high;
    high = Math.max(high, pts);
    return before;
  });
  let low = Infinity;
  for (let i = frames.length - 1; i >= 0; i--) {
    const { pts, key } = frames[i];
    clean[i] = key && highs[i] < pts && pts < low;
    low = Math.min(low, pts);
  }
  return clean;
};

const sliverOf = (frames) => {
  const steps = frames
    .map(({ pts }) => pts)
    .sort((a, b) => a - b)
    .slice(1)
    .map((pts, i, list) => pts - (i ? list[i - 1] : pts));
  const sorted = steps.slice(1).sort((a, b) => a - b);
  return (sorted[sorted.length >> 1] ?? 0) / 4;
};

const planCuts = (frames, ranges, sliver) => {
  const clean = cleanKeys(frames);
  check(clean[0]);
  const keys = [];
  clean.forEach((ok, i) => ok && keys.push(i));
  const order = frames.map((_, i) => i);
  order.sort((a, b) => frames[a].pts - frames[b].pts);
  const ptsOf = (i) => frames[i].pts;
  const shownAt = (t) =>
    order[Math.max(0, lowerBound(order, (i) => ptsOf(i) > t) - 1)];
  const keyFrom = (t) => keys[lowerBound(keys, (i) => ptsOf(i) >= t)];
  const keyUntil = (t) => keys[lowerBound(keys, (i) => ptsOf(i) > t) - 1];
  const gopOf = (index) => keys[lowerBound(keys, (k) => k > index) - 1];
  const stopAt = (t) => keyFrom(t) ?? frames.length;
  return ranges.map(({ start, end, last }) => {
    const first = shownAt(start + sliver);
    const low = ptsOf(first);
    const high = last ? Infinity : end - sliver;
    const piece = (from, lo, hi, to) => ({ from, to, low: lo, high: hi });
    const k1 = keyFrom(low);
    const k2 = last ? frames.length : keyUntil(end);
    if (k1 === undefined || k2 === undefined || k2 <= k1) {
      const to = last ? frames.length : stopAt(high);
      return { first, whole: piece(gopOf(first), low, high, to) };
    }
    const tail = !last && ptsOf(k2) < high;
    return {
      first,
      head: k1 === first ? null : piece(gopOf(first), low, ptsOf(k1), k1),
      copy: [k1, k2],
      tail: tail ? piece(k2, ptsOf(k2), high, stopAt(high)) : null,
    };
  });
};

const piecesOf = (plans) =>
  plans.flatMap(({ head: start, whole, tail }) =>
    [start, whole, tail].filter(Boolean),
  );

const avcLevelOf = ({ width, height }) => {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  return AVC_LEVELS.find(([max]) => blocks <= max)?.[1] ?? '34';
};

const encoderCodecs = (config) => {
  const { codec } = config;
  if (codec.startsWith('avc1')) {
    const size = { width: config.codedWidth, height: config.codedHeight };
    return [codec, `avc1.6400${avcLevelOf(size)}`];
  }
  if (codec === 'vp8') return ['vp8'];
  if (codec.startsWith('vp09')) return [codec, 'vp09.00.10.08'];
  return [];
};

const encoderSetup = async (config, frames, duration) => {
  const { VideoEncoder } = globalThis;
  check(typeof VideoEncoder === 'function');
  const bytes = frames.reduce((sum, { size }) => sum + size, 0);
  const seconds = Math.max(duration / 1000, 0.001);
  const rate = (bytes * 8 * RATE_FACTOR) / seconds;
  const bitrate = Math.round(Math.min(MAX_RATE, Math.max(MIN_RATE, rate)));
  const framerate = Math.min(120, Math.max(1, frames.length / seconds));
  for (const codec of encoderCodecs(config)) {
    const setup = {
      codec,
      width: config.codedWidth,
      height: config.codedHeight,
      bitrate,
      framerate,
      bitrateMode: 'variable',
      latencyMode: 'quality',
    };
    if (codec.startsWith('avc1')) setup.avc = { format: 'avc' };
    try {
      const { supported } = await VideoEncoder.isConfigSupported(setup);
      if (supported) return setup;
    } catch {
      continue;
    }
  }
  return check(false);
};

const encodePieces = async (options) => {
  const { pieces, frames, config, setup, read, signal } = options;
  const { VideoDecoder, VideoEncoder, EncodedVideoChunk } = globalThis;
  check(typeof VideoDecoder === 'function');
  const supported = await VideoDecoder.isConfigSupported(config);
  check(supported.supported);
  const results = pieces.map(() => []);
  let failure = null;
  let current = null;
  let keep = new Set();
  let started = false;
  let description = null;
  const fail = (error) => {
    failure ??= new SmartCutError(error?.message ?? String(error));
  };
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const next = meta?.decoderConfig?.description;
      if (next) description = new Uint8Array(next.slice?.(0) ?? next);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      current.push({
        us: chunk.timestamp,
        key: chunk.type === 'key',
        data,
        description,
      });
    },
    error: fail,
  });
  const decoder = new VideoDecoder({
    output: (frame) => {
      try {
        if (failure || !keep.has(frame.timestamp)) return;
        const sized =
          frame.displayWidth === setup.width &&
          frame.displayHeight === setup.height;
        check(sized, 'The decoded picture size differs from the track.');
        encoder.encode(frame, { keyFrame: !started });
        started = true;
      } catch (error) {
        fail(error);
      } finally {
        frame.close();
      }
    },
    error: fail,
  });
  const busy = () =>
    decoder.decodeQueueSize > MAX_QUEUE || encoder.encodeQueueSize > MAX_QUEUE;
  const pause = () => delay(WAIT_MS);
  const isOrdered = (list) =>
    list.every((chunk, i) => !i || chunk.us > list[i - 1].us);
  const settle = async (promise) => {
    try {
      await promise;
    } catch (error) {
      fail(error);
    }
    if (failure) throw failure;
  };
  try {
    encoder.configure(setup);
    decoder.configure(config);
    for (const [index, piece] of pieces.entries()) {
      current = results[index];
      keep = new Set();
      started = false;
      for (let i = piece.from; i < piece.to; i++) {
        const { pts, us } = frames[i];
        if (pts >= piece.low && pts < piece.high) keep.add(us);
      }
      for (let i = piece.from; i < piece.to; i++) {
        signal.throwIfAborted();
        while (busy()) {
          if (failure) throw failure;
          await pause();
        }
        if (failure) throw failure;
        const { at, size, key, us } = frames[i];
        const data = await read(at, size);
        const type = key ? 'key' : 'delta';
        decoder.decode(new EncodedVideoChunk({ type, timestamp: us, data }));
      }
      await settle(decoder.flush());
      await settle(encoder.flush());
      const done = current.length === keep.size && current[0]?.key;
      check(done && isOrdered(current));
    }
    return results;
  } finally {
    for (const codec of [decoder, encoder]) {
      if (codec.state !== 'closed') codec.close();
    }
  }
};

const avcSets = (avcC) => {
  const size = (avcC[4] & 3) + 1;
  const sets = [];
  let at = 5;
  for (const mask of [31, 255]) {
    const count = avcC[at++] & mask;
    for (let i = 0; i < count; i++) {
      const length = (avcC[at] << 8) | avcC[at + 1];
      check(at + 2 + length <= avcC.length);
      sets.push(avcC.subarray(at + 2, at + 2 + length));
      at += 2 + length;
    }
  }
  check(sets.length >= 2);
  return { size, sets };
};

const nalsOf = (data, size) => {
  const list = [];
  for (let at = 0; at < data.length;) {
    let length = 0;
    for (let i = 0; i < size; i++) length = length * 256 + data[at + i];
    at += size;
    check(at + length <= data.length);
    list.push(data.subarray(at, at + length));
    at += length;
  }
  return list;
};

const framed = (nals, size) => {
  const total = nals.reduce((sum, nal) => sum + size + nal.length, 0);
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const nal of nals) {
    check(nal.length < 2 ** (8 * size));
    for (
      let i = size - 1, n = nal.length;
      i >= 0;
      i--, n = Math.floor(n / 256)
    ) {
      bytes[at + i] = n % 256;
    }
    bytes.set(nal, at + size);
    at += size + nal.length;
  }
  return bytes;
};

const sampleSource = async (file, signal, extension) => {
  const read = readerOf(file, signal);
  if (extension === 'webm') {
    const media = await demuxFile(file, signal);
    const frames = media.video.samples.map((s) => ({ ...s, pts: s.time }));
    for (const frame of frames) frame.us = frame.pts;
    return {
      kind: 'webm',
      media,
      frames,
      config: media.video.config,
      unit: 1000,
    };
  }
  const { tracks, mvhd } = await mp4Tracks(file, read, signal);
  const video = tracks.find((t) => t.kind === 'vide');
  const type = String.fromCharCode(...video.stsd.subarray(12, 16));
  check(['avc1', 'avc3', 'vp09'].includes(type));
  const config = mp4VideoConfig(video.stsd);
  const delay = Math.round(video.delay * video.scale);
  const frames = video.samples.map((s) => {
    const pts = s.dts + s.cts - video.trim + delay;
    const us = Math.round((pts * 1000000) / video.scale);
    return { pts, us, key: s.key, at: s.at, size: s.size };
  });
  const unique = new Set(frames.map(({ us }) => us)).size === frames.length;
  check(unique);
  const unit = video.scale / 1000;
  return { kind: 'mp4', tracks, mvhd, video, type, config, frames, unit };
};

const encodedOf = async (source, plans, duration, signal) => {
  const pieces = piecesOf(plans);
  if (!pieces.length) return new Map();
  const { frames, config } = source;
  const setup = await encoderSetup(config, frames, duration);
  const read = blockReaderOf(source.file, signal);
  const results = await encodePieces({
    pieces,
    frames,
    config,
    setup,
    read,
    signal,
  });
  const byUs = new Map(frames.map((frame, i) => [frame.us, i]));
  const map = new Map();
  pieces.forEach((piece, i) => {
    const chunks = results[i].map((chunk) => ({
      ...chunk,
      index: byUs.get(chunk.us),
    }));
    check(chunks.every(({ index }) => index !== undefined));
    map.set(piece, chunks);
  });
  return map;
};

const outputOf = (source, plans, encoded, timeline) => {
  const { frames, unit } = source;
  const samples = [];
  timeline.kept.forEach((range, r) => {
    const plan = plans[r];
    const base = Math.round(range.output * unit);
    const shift = (range.output - range.start) * unit;
    const qOf = (index) =>
      index === plan.first ? base : Math.round(frames[index].pts + shift);
    const addEncoded = (piece) => {
      for (const [i, chunk] of encoded.get(piece).entries()) {
        samples.push({ q: qOf(chunk.index), chunk, first: i === 0 });
      }
    };
    if (plan.head) addEncoded(plan.head);
    if (plan.whole) addEncoded(plan.whole);
    if (plan.copy) {
      const [from, to] = plan.copy;
      for (let i = from; i < to; i++) {
        samples.push({ q: qOf(i), index: i, after: i === from });
      }
    }
    if (plan.tail) addEncoded(plan.tail);
  });
  return samples;
};

const smartMp4 = async (source, plans, encoded, timeline, sourceDuration) => {
  const { tracks, mvhd, video, type, config } = source;
  const avc = type !== 'vp09';
  const original = avc ? avcSets(config.description) : null;
  const keyPrefix = avc ? framed(original.sets, original.size) : null;
  const scale = movieScaleOf(mvhd);
  const items = outputOf(source, plans, encoded, timeline);
  const copied = items.find((item) => item.index !== undefined);
  const lead = copied ? video.samples[copied.index].cts : 0;
  const selected = items.map(({ q, chunk, index, first }) => {
    if (chunk) {
      let data = chunk.data;
      if (avc) {
        const made = avcSets(chunk.description);
        const nals = nalsOf(data, made.size);
        data = framed(first ? made.sets.concat(nals) : nals, original.size);
      }
      const anchor = video.samples[chunk.index].at;
      return { at: anchor, q, dts: q, cts: lead, key: chunk.key, data };
    }
    const sample = video.samples[index];
    const prefix = sample.key ? keyPrefix : null;
    const size = sample.size + (prefix?.length ?? 0);
    const dts = q + lead - sample.cts;
    return {
      at: sample.at,
      q,
      dts,
      cts: sample.cts,
      key: sample.key,
      size,
      prefix,
    };
  });
  for (const sample of selected) sample.size ??= sample.data.length;
  const end = Math.round(timeline.duration * source.unit);
  selected.forEach((sample, i) => {
    const next = selected[i + 1];
    sample.duration = next
      ? next.dts - sample.dts
      : Math.max(1, end - sample.q);
    check(sample.duration > 0, 'Cut edges do not line up with the video.');
  });
  check(selected.every(({ cts }) => cts >= 0));
  video.selected = selected;
  video.lead = lead;
  video.delayTicks = Math.round((selected[0].q * scale) / video.scale);
  if (encoded.size && avc && type === 'avc1') {
    const stsd = video.stsd.slice();
    stsd.set(new TextEncoder().encode('avc3'), 12);
    video.stsd = stsd;
  }
  for (const track of tracks) {
    if (track !== video) selectTrack(track, timeline, sourceDuration, scale);
  }
  return mp4Layout(tracks, mvhd, timeline);
};

const smartWebm = (source, plans, encoded, timeline) => {
  const { media, frames } = source;
  const { webm, video, audio } = media;
  const ticksOf = (us) => Math.round((us * 1000) / webm.scale);
  const items = outputOf(source, plans, encoded, timeline).map((item) => {
    const frame = frames[item.index ?? item.chunk.index];
    return item.chunk
      ? { q: item.q, key: item.chunk.key, data: item.chunk.data, track: video }
      : {
          q: item.q,
          key: frame.key,
          at: frame.at,
          size: frame.size,
          track: video,
        };
  });
  if (audio) {
    for (const range of timeline.kept) {
      const low = range.start * 1000;
      const high = range.end * 1000;
      const shift = (range.output - range.start) * 1000;
      const list = audio.samples;
      const from = lowerBound(list, (s) => s.time >= low);
      for (let i = from; i < list.length && list[i].time < high; i++) {
        const { time, at, size } = list[i];
        items.push({ q: time + shift, key: true, at, size, track: audio });
      }
    }
  }
  items.sort((a, b) => a.q - b.q || (a.track === video ? -1 : 1));
  const clusters = [];
  let cluster = null;
  for (const item of items) {
    const ticks = ticksOf(item.q);
    const isKey = item.track === video && item.key;
    if (
      !cluster ||
      (isKey && cluster.blocks.length) ||
      ticks - cluster.ticks > MAX_CLUSTER_TICKS
    ) {
      cluster = { ticks, blocks: [], size: 0, key: isKey };
      clusters.push(cluster);
    }
    const relative = new Uint8Array(2);
    new DataView(relative.buffer).setInt16(0, ticks - cluster.ticks);
    const body = join(
      encodeSize(item.track.number),
      relative,
      Uint8Array.of(item.key ? 0x80 : 0),
    );
    const length = item.data ? item.data.length : item.size;
    const header = join(head(0xa3, body.length + length), body);
    cluster.blocks.push({ header, item });
    cluster.size += header.length + length;
  }
  const info = element(
    0x1549a966,
    join(
      ...webm.info,
      element(0x4489, durationBytesOf(timeline.duration, webm.scale)),
    ),
  );
  const tracks = element(0x1654ae6b, webm.tracks);
  const body = [];
  const cues = [];
  let length = 0;
  for (const { ticks, blocks, size, key } of clusters) {
    const clock = uint(0xe7, ticks);
    const header = head(0x1f43b675, size + clock.length);
    if (key) cues.push({ ticks, position: length });
    body.push(header, clock);
    for (const block of blocks) {
      body.push(block.header);
      const { item } = block;
      body.push(item.data ?? { start: item.at, end: item.at + item.size });
    }
    length += header.length + clock.length + size;
  }
  const cueSize = cue(0, video.number, 0).length * cues.length;
  const base =
    info.length + tracks.length + head(0x1c53bb6b, cueSize).length + cueSize;
  const cueParts = cues.map((c) =>
    cue(c.ticks, video.number, base + c.position),
  );
  return [
    webm.ebml,
    Uint8Array.of(0x18, 0x53, 0x80, 0x67, 0xff),
    info,
    tracks,
    head(0x1c53bb6b, cueSize),
    ...cueParts,
    ...body,
  ];
};

const smartRemux = async (
  file,
  extension,
  timeline,
  sourceDuration,
  signal,
) => {
  let source;
  try {
    source = await sampleSource(file, signal, extension);
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof SmartCutError) throw error;
    throw new SmartCutError(error.message);
  }
  source.file = file;
  check(
    source.kind !== 'webm' ||
      ['vp8', 'vp09'].some((c) => source.config.codec.startsWith(c)),
  );
  const ranges = timeline.kept.map(({ start, end }) => ({
    start: start * source.unit,
    end: end * source.unit,
    last: end === sourceDuration,
  }));
  const plans = planCuts(source.frames, ranges, sliverOf(source.frames));
  const encoded = await encodedOf(source, plans, sourceDuration, signal);
  const parts =
    source.kind === 'webm'
      ? smartWebm(source, plans, encoded, timeline)
      : await smartMp4(source, plans, encoded, timeline, sourceDuration);
  const size = parts.reduce((n, p) => n + (p.byteLength ?? p.end - p.start), 0);
  return { timeline, size, parts, smart: true };
};

export { SmartCutError, smartRemux, planCuts, cleanKeys };
