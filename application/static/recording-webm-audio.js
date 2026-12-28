import {
  EBML_HEADER,
  SEGMENT,
  INFO,
  CLUSTER,
  TRACKS,
  TIMECODE,
} from './recording-webm.js';
import {
  SEGMENT_CHILDREN,
  childrenOf,
  unsignedOf,
  scaleOf,
  readElement,
  readNext,
  readSize,
} from './recording-webm.js';

const TRACK = 0xae;
const TRACK_TYPE = 0x83;
const TRACK_NUMBER = 0xd7;
const CODEC_ID = 0x86;
const CODEC_PRIVATE = 0x63a2;
const CODEC_DELAY = 0x56aa;
const SIMPLE_BLOCK = 0xa3;
const BLOCK_GROUP = 0xa0;
const BLOCK = 0xa1;
const DISCARD_PADDING = 0x75a2;
const MAX_METADATA = 1024 * 1024;
const MAX_AUDIO_BLOCK = 1024 * 1024;
const textOf = new TextDecoder();

const invalid = () => new Error('Unsupported WebM audio layout.');

const elementOf = async (read, at, end) => {
  const element = await readElement(read, at, end);
  if (!element || element.end > end) throw invalid();
  return element;
};

const propertiesOf = (bytes, parent = { start: 0, end: bytes.length }) => {
  const elements = childrenOf(bytes, parent);
  if (!elements) throw invalid();
  return elements;
};

const opusTrack = (bytes) => {
  let audio = 0;
  let track = null;
  for (const entry of propertiesOf(bytes)) {
    if (entry.id !== TRACK) continue;
    const fields = new Map(
      propertiesOf(bytes, entry).map((box) => [box.id, box]),
    );
    const kind = fields.get(TRACK_TYPE);
    const codec = fields.get(CODEC_ID);
    const name = codec
      ? textOf.decode(bytes.subarray(codec.start, codec.end))
      : '';
    const isAudio =
      (kind && unsignedOf(bytes, kind) === 2) || name === 'A_OPUS';
    if (isAudio) audio++;
    if (name !== 'A_OPUS') continue;
    if (track || audio > 1) throw invalid();
    const number = fields.get(TRACK_NUMBER);
    const data = fields.get(CODEC_PRIVATE);
    if (!number || !data || data.size < 19) throw invalid();
    const description = bytes.slice(data.start, data.end);
    if (textOf.decode(description.subarray(0, 8)) !== 'OpusHead') {
      throw invalid();
    }
    const delay = fields.get(CODEC_DELAY);
    const preSkip = new DataView(description.buffer).getUint16(10, true);
    description[10] = description[11] = 0;
    if (!description[9]) throw invalid();
    track = {
      isOpen: false,
      number: unsignedOf(bytes, number),
      delay: delay ? unsignedOf(bytes, delay) / 1000 : (preSkip * 1000) / 48,
      config: {
        codec: 'opus',
        sampleRate: 48000,
        numberOfChannels: description[9],
        description,
      },
    };
  }
  if (audio > 1 || !track) throw invalid();
  return track;
};

const opusDuration = (data) => {
  if (!data?.length) throw invalid();
  const mode = data[0] >> 3;
  const code = data[0] & 3;
  let count = code === 0 ? 1 : 2;
  if (code === 3) count = data[1] & 63;
  let frame;
  if (mode >= 16) frame = 2500 * 2 ** (mode & 3);
  else if (mode >= 12) frame = 10000 * 2 ** (mode & 1);
  else frame = [10000, 20000, 40000, 60000][mode & 3];
  const duration = count * frame;
  if (!duration || duration > 120000) throw invalid();
  return duration;
};

const lacesOf = (bytes, start, mode) => {
  if (!mode) return [bytes.subarray(start)];
  const count = bytes[start++] + 1;
  if (!count || count < 2) throw invalid();
  if (mode === 2) {
    const size = (bytes.length - start) / count;
    if (!Number.isInteger(size) || size < 1) throw invalid();
    return Array.from({ length: count }, (_, index) =>
      bytes.subarray(start + index * size, start + (index + 1) * size),
    );
  }
  const sizes = [];
  let previous = 0;
  for (let index = 0; index < count - 1; index++) {
    let size = 0;
    if (mode === 1) {
      let next;
      do {
        if (start >= bytes.length) throw invalid();
        next = bytes[start++];
        size += next;
      } while (next === 255);
    } else {
      const value = readSize(bytes, start);
      if (!value || value.value < 0) throw invalid();
      start += value.length;
      size =
        index === 0
          ? value.value
          : previous + value.value - (2 ** (7 * value.length - 1) - 1);
    }
    if (size < 1) throw invalid();
    sizes.push(size);
    previous = size;
  }
  const laces = [];
  for (const size of sizes) {
    if (start + size >= bytes.length) throw invalid();
    laces.push(bytes.subarray(start, start + size));
    start += size;
  }
  laces.push(bytes.subarray(start));
  return laces;
};

const packetsOf = async function* (read, block, clock, scale, track, padding) {
  const size = block.end - block.start;
  const head = await read(block.start, Math.min(11, size));
  const id = readSize(head, 0);
  if (!id || id.value !== track.number) return;
  if (size > MAX_AUDIO_BLOCK || id.length + 3 >= size) throw invalid();
  const bytes = await read(block.start, size);
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const relative = header.getInt16(id.length);
  const mode = (bytes[id.length + 2] >> 1) & 3;
  let timestamp = Math.round(((clock + relative) * scale) / 1000 - track.delay);
  const packets = lacesOf(bytes, id.length + 3, mode);
  for (const [index, data] of packets.entries()) {
    const duration = opusDuration(data);
    const trim = padding < 0 ? index === 0 : index === packets.length - 1;
    const discard = trim ? padding / 1000 : 0;
    yield { data, timestamp, duration, discard };
    timestamp += duration;
  }
};

const paddingOf = (data) => {
  if (!data?.length || data.length > 8) throw invalid();
  let value = data[0] & 0x80 ? -1 : 0;
  for (const byte of data) value = value * 256 + byte;
  if (!Number.isSafeInteger(value)) throw invalid();
  return value;
};

const nextOf = async (read, at, end, isOpen) => {
  const { element, isOver } = await readNext(read, at, end, isOpen);
  if (!element && !isOver) throw invalid();
  return element;
};

const blocksOf = async function* (read, at, end, scale, track) {
  while (at < end) {
    const cluster = await nextOf(read, at, end, track.isOpen);
    if (!cluster) return;
    if (cluster.id !== CLUSTER) {
      if (cluster.end < 0) throw invalid();
      at = cluster.end;
      continue;
    }
    const limit = cluster.end < 0 ? end : cluster.end;
    let clock = 0;
    at = cluster.start;
    while (at < limit) {
      const isOpen = track.isOpen && (cluster.end < 0 || cluster.isTorn);
      const box = await nextOf(read, at, limit, isOpen);
      if (!box) return;
      const isNext = SEGMENT_CHILDREN.has(box.id);
      if (cluster.end < 0 && isNext) break;
      if (isNext || box.end < 0) throw invalid();
      at = box.end;
      if (box.id === TIMECODE) {
        if (box.end - box.start > 8) throw invalid();
        const bytes = await read(box.start, box.end - box.start);
        clock = unsignedOf(bytes, { start: 0, end: bytes.length });
      } else if (box.id === SIMPLE_BLOCK) {
        yield* packetsOf(read, box, clock, scale, track, 0);
      } else if (box.id === BLOCK_GROUP) {
        let block = null;
        let padding = 0;
        let item = box.start;
        while (item < box.end) {
          const field = await elementOf(read, item, box.end);
          if (field.end < 0) throw invalid();
          if (field.id === BLOCK) block = field;
          if (field.id === DISCARD_PADDING && field.end - field.start <= 8) {
            padding = paddingOf(
              await read(field.start, field.end - field.start),
            );
          }
          item = field.end;
        }
        if (block) yield* packetsOf(read, block, clock, scale, track, padding);
      }
    }
  }
};

const webmAudioOf = async (file, read) => {
  const head = await elementOf(read, 0, file.size);
  if (head.id !== EBML_HEADER || head.end < 0) throw invalid();
  const segment = await elementOf(read, head.end, file.size);
  if (segment.id !== SEGMENT) throw invalid();
  const isOpen = segment.end < 0;
  const end = isOpen ? file.size : segment.end;
  let scale;
  let track;
  let at = segment.start;
  while (at < end) {
    const box = await nextOf(read, at, end, isOpen);
    if (!box) break;
    if (box.id === CLUSTER && track) {
      track.isOpen = isOpen;
      return {
        config: track.config,
        edit: { delay: 0, end: Infinity },
        samples: blocksOf(read, at, end, scale ?? 1000000, track),
      };
    }
    const size = box.end - box.start;
    if (size < 0) throw invalid();
    if (box.id === INFO || box.id === TRACKS) {
      if (size > MAX_METADATA) throw invalid();
      const bytes = await read(box.start, size);
      if (box.id === INFO) {
        scale = scaleOf(bytes, propertiesOf(bytes));
        if (!scale) throw invalid();
      } else {
        track = opusTrack(bytes);
      }
    }
    at = box.end;
  }
  throw invalid();
};

export { webmAudioOf, lacesOf, opusDuration };
