import { boxAt, boxesOf, viewOf } from './recording-mp4.js';
import { afterDates, fieldAt } from './recording-mp4.js';
import { audioReader } from './recording-audio-reader.js';
import { trackDefaults, fragmentSamples } from './recording-mp4-fragments.js';

const MAX_MOVIE_BYTES = 32 * 1024 * 1024;
const BOX_HEAD_BYTES = 16;
const MICROSECONDS = 1000000;

const unsupported = () => new Error('Unsupported MP4 audio layout.');

const AAC_RATES = Object.freeze([
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350,
]);
const AAC_CHANNELS = Object.freeze([0, 1, 2, 3, 4, 5, 6, 8]);

const aacTiming = (description) => {
  const missing = { sampleRate: 0, numberOfChannels: 0 };
  if (description.length < 2) return missing;
  const index = ((description[0] & 7) << 1) | (description[1] >> 7);
  const explicit = index === 15;
  if (explicit && description.length < 5) return missing;
  let sampleRate = AAC_RATES[index] ?? 0;
  if (explicit) {
    sampleRate =
      ((description[1] & 0x7f) << 17) |
      (description[2] << 9) |
      (description[3] << 1) |
      (description[4] >> 7);
  }
  const channelIndex = explicit
    ? (description[4] >> 3) & 15
    : (description[1] >> 3) & 15;
  return {
    sampleRate,
    numberOfChannels: AAC_CHANNELS[channelIndex] ?? 0,
  };
};

const movieOf = async (file) => {
  let at = 0;
  while (at < file.size) {
    const start = at;
    const head = new Uint8Array(
      await file.slice(at, at + BOX_HEAD_BYTES).arrayBuffer(),
    );
    const read = (pos, size) => head.subarray(pos - start, pos - start + size);
    const box = boxAt(read, at, file.size);
    if (!box) break;
    if (box.type === 'moov') {
      const declared = new DataView(head.buffer, head.byteOffset).getUint32(0);
      const wide = declared === 1 && head.length >= 16;
      const span = wide
        ? Number(new DataView(head.buffer, head.byteOffset).getBigUint64(8))
        : declared;
      if (!wide && declared !== 0 && at + span > file.size) break;
      if (wide && at + span > file.size) break;
      if (box.end - box.start > MAX_MOVIE_BYTES) break;
      const bytes = await file.slice(box.start, box.end).arrayBuffer();
      return { bytes: new Uint8Array(bytes), end: box.end };
    }
    at = box.end;
  }
  throw unsupported();
};

const descriptorAt = (view, at, end) => {
  if (at >= end) throw unsupported();
  const tag = view.getUint8(at++);
  let size = 0;
  for (let i = 0; i < 4 && at < end; i++) {
    const byte = view.getUint8(at++);
    size = size * 128 + (byte & 127);
    if (byte < 128 && at + size <= end) {
      return { tag, start: at, end: at + size };
    }
  }
  throw unsupported();
};

const aacDescription = (bytes, view, box) => {
  const stream = descriptorAt(view, box.start + 4, box.end);
  if (stream.tag !== 3 || stream.end - stream.start < 3) throw unsupported();
  const flags = view.getUint8(stream.start + 2);
  if (flags & 0xe0) throw unsupported();
  const decoder = descriptorAt(view, stream.start + 3, stream.end);
  if (decoder.tag !== 4 || view.getUint8(decoder.start) !== 0x40) {
    throw unsupported();
  }
  const config = descriptorAt(view, decoder.start + 13, decoder.end);
  if (config.tag !== 5 || config.end - config.start < 2) throw unsupported();
  return bytes.slice(config.start, config.end);
};

const opusConfig = (bytes, view, box) => {
  if (!box || box.end - box.start < 11) throw unsupported();
  const at = box.start;
  const description = new Uint8Array(8 + box.end - at);
  description.set([79, 112, 117, 115, 72, 101, 97, 100, 1]);
  description[9] = bytes[at + 1];
  const head = new DataView(description.buffer);
  head.setUint32(12, view.getUint32(at + 4), true);
  head.setInt16(16, view.getInt16(at + 8), true);
  description.set(bytes.subarray(at + 10, box.end), 18);
  return {
    config: {
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: description[9],
      description,
    },
    trim: view.getUint16(at + 2) / 48000,
  };
};

const editOf = (view, list, mediaScale, movieScale) => {
  if (!list) return { delay: 0, trim: 0, end: Infinity };
  const version = view.getUint8(list.start);
  const count = view.getUint32(list.start + 4);
  const wide = version === 1;
  const width = wide ? 8 : 4;
  const stride = 2 * width + 4;
  if (
    version > 1 ||
    count < 1 ||
    count > 2 ||
    list.start + 8 + stride * count > list.end ||
    !movieScale
  ) {
    throw unsupported();
  }
  let delay = 0;
  for (let i = 0; i < count; i++) {
    const at = list.start + 8 + i * stride;
    const span = wide ? Number(view.getBigUint64(at)) : view.getUint32(at);
    const time = wide
      ? Number(view.getBigInt64(at + width))
      : view.getInt32(at + width);
    if (
      !Number.isSafeInteger(span) ||
      !Number.isSafeInteger(time) ||
      view.getUint32(at + width * 2) !== 65536
    ) {
      throw unsupported();
    }
    if (time === -1 && i === 0 && count === 2) {
      delay = span / movieScale;
    } else if (time >= 0 && i === count - 1) {
      return { delay, trim: time / mediaScale, end: delay + span / movieScale };
    } else {
      throw unsupported();
    }
  }
  throw unsupported();
};

const entriesOf = (view, box, stride, countOffset = 4, fixed = 0) => {
  if (!box) throw unsupported();
  const at = box.start + countOffset;
  const start = at + 4;
  if (start > box.end) throw unsupported();
  const count = view.getUint32(at);
  if (start + count * stride > box.end && !fixed) throw unsupported();
  return { count, start };
};

const samplesOf = function* (table, view, fileSize, scale, edit) {
  const { sizes, chunks, map, timing, fixed, wide } = table;
  const stride = wide ? 8 : 4;
  let sample = 0;
  let mapping = 0;
  let timeRow = 0;
  let remaining = 0;
  let delta = 0;
  let ticks = 0;
  let left = fileSize;
  for (let chunk = 1; chunk <= chunks.count; chunk++) {
    let layout = map.start + mapping * 12;
    if (mapping + 1 < map.count && view.getUint32(layout + 12) === chunk) {
      mapping++;
      layout += 12;
    }
    const count = view.getUint32(layout + 4);
    if (
      count === 0 ||
      view.getUint32(layout + 8) !== 1 ||
      sample + count > sizes.count
    ) {
      throw unsupported();
    }
    const address = chunks.start + (chunk - 1) * stride;
    let at = wide
      ? Number(view.getBigUint64(address))
      : view.getUint32(address);
    for (let i = 0; i < count; i++) {
      if (!remaining) {
        if (timeRow >= timing.count) throw unsupported();
        const row = timing.start + timeRow++ * 8;
        remaining = view.getUint32(row);
        delta = view.getUint32(row + 4);
        if (!remaining || !delta) throw unsupported();
      }
      const size = fixed || view.getUint32(sizes.start + sample * 4);
      left -= size;
      const isInside = size > 0 && left >= 0 && Number.isSafeInteger(at);
      if (!isInside || at + size > fileSize) throw unsupported();
      const time = ticks / scale - edit.trim + edit.delay;
      if (time < edit.end) {
        yield {
          at,
          size,
          timestamp: Math.round(time * MICROSECONDS),
          duration: Math.round((delta * MICROSECONDS) / scale),
        };
      }
      at += size;
      ticks += delta;
      sample++;
      remaining--;
    }
  }
  if (sample !== sizes.count || remaining || timeRow !== timing.count) {
    throw unsupported();
  }
};

const mp4AudioOf = async (file, source = audioReader(file)) => {
  const { bytes, end } = await movieOf(file);
  const view = viewOf(bytes);
  const read = (at, count) => bytes.subarray(at, at + count);
  const children = (box, offset = 0) =>
    boxesOf(read, box.start + offset, box.end);
  const child = (box, type, offset) => {
    if (!box) return null;
    for (const item of children(box, offset)) {
      if (item.type === type) return item;
    }
    return null;
  };
  const movie = { start: 0, end: bytes.length };
  let chosen = null;
  for (const track of children(movie)) {
    if (track.type !== 'trak') continue;
    const media = child(track, 'mdia');
    const handler = media && child(media, 'hdlr');
    const type = handler && fieldAt(read, handler, 8, 4);
    if (!type || String.fromCharCode(...type) !== 'soun') continue;
    if (chosen) throw unsupported();
    const mediaHeader = child(media, 'mdhd');
    const scale = mediaHeader && afterDates(read, mediaHeader);
    const info = child(media, 'minf');
    const samples = child(info, 'stbl');
    const descriptionBox = child(samples, 'stsd');
    const entry = descriptionBox && children(descriptionBox, 8).next().value;
    if (
      !scale ||
      !entry ||
      entry.start + 28 > entry.end ||
      view.getUint16(entry.start + 6) !== 1 ||
      view.getUint16(entry.start + 8) !== 0
    ) {
      throw unsupported();
    }
    let config;
    let trim = 0;
    if (entry.type === 'mp4a') {
      const esds = child(entry, 'esds', 28);
      if (!esds) throw unsupported();
      const description = aacDescription(bytes, view, esds);
      const objectType = description[0] >> 3;
      if (objectType < 1 || objectType === 31) throw unsupported();
      const timing = aacTiming(description);
      const boxRate = view.getUint16(entry.start + 24);
      const boxChannels = view.getUint16(entry.start + 16);
      config = {
        codec: `mp4a.40.${objectType}`,
        sampleRate: boxRate || timing.sampleRate,
        numberOfChannels: boxChannels || timing.numberOfChannels,
        description,
      };
    } else if (entry.type === 'Opus') {
      ({ config, trim } = opusConfig(bytes, view, child(entry, 'dOps', 28)));
    } else {
      throw unsupported();
    }
    const sizeBox = child(samples, 'stsz');
    const offsets = child(samples, 'co64') ?? child(samples, 'stco');
    const header = child(movie, 'mvhd');
    const edits = child(track, 'edts');
    const edit = editOf(
      view,
      edits && child(edits, 'elst'),
      scale,
      header && afterDates(read, header),
    );
    if (!config.sampleRate || !config.numberOfChannels) throw unsupported();
    if (!edits) edit.trim = trim;
    else if (trim) edit.lead = trim;
    const extendsBox = child(movie, 'mvex');
    if (extendsBox && edit.end === edit.delay) edit.end = Infinity;
    if (extendsBox && (!sizeBox || !view.getUint32(sizeBox.start + 8))) {
      const trackHeader = child(track, 'tkhd');
      const id = trackHeader && afterDates(read, trackHeader);
      if (!id) throw unsupported();
      const defaults = trackDefaults(bytes, extendsBox);
      const packets = fragmentSamples(source, file.size, end, defaults, {
        id,
        scale,
        edit,
      });
      chosen = { config, edit, samples: packets };
      continue;
    }
    if (!offsets || !sizeBox || sizeBox.start + 12 > sizeBox.end) {
      throw unsupported();
    }
    const wide = offsets.type === 'co64';
    const fixed = view.getUint32(sizeBox.start + 4);
    const table = {
      sizes: entriesOf(view, sizeBox, 4, 8, fixed),
      chunks: entriesOf(view, offsets, wide ? 8 : 4),
      map: entriesOf(view, child(samples, 'stsc'), 12),
      timing: entriesOf(view, child(samples, 'stts'), 8),
      fixed,
      wide,
    };
    if (child(samples, 'ctts')) throw unsupported();
    if (
      !table.map.count ||
      !table.chunks.count ||
      !table.sizes.count ||
      view.getUint32(table.map.start) !== 1
    ) {
      throw unsupported();
    }
    chosen = {
      config,
      edit,
      samples: samplesOf(table, view, file.size, scale, edit),
    };
  }
  if (!chosen) throw unsupported();
  return chosen;
};

export { mp4AudioOf };
