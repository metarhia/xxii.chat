import { concat } from './canonical.js';
import { encodeSize, durationBytesOf } from './recording-webm.js';

const VIDEO_SCALE = 90000;
const AUDIO_FRAGMENT_US = 1000000;
const CLUSTER_SPAN_US = 30000000;
const KEY_FLAGS = 0x02000000;
const DELTA_FLAGS = 0x01010000;
const OPUS_PRE_ROLL_NS = 80000000;
const MATRIX = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];

const join = (parts) => concat(...parts);

const filled = (size, fill) => {
  const bytes = new Uint8Array(size);
  fill(new DataView(bytes.buffer));
  return bytes;
};

const u8 = (...values) => Uint8Array.from(values);
const u16 = (...values) =>
  filled(values.length * 2, (v) =>
    values.forEach((n, i) => v.setUint16(i * 2, n)),
  );
const u32 = (...values) =>
  filled(values.length * 4, (v) =>
    values.forEach((n, i) => v.setUint32(i * 4, n)),
  );
const u64 = (n) => filled(8, (v) => v.setBigUint64(0, BigInt(n)));
const text = (value) => new TextEncoder().encode(value);
const zeros = (size) => new Uint8Array(size);

const box = (type, ...parts) => {
  const body = join(parts);
  return join([u32(8 + body.length), text(type), body]);
};
const full = (type, version, flags, ...parts) =>
  box(type, u32(version * 2 ** 24 + flags), ...parts);

const descriptor = (tag, ...parts) => {
  const body = join(parts);
  const size = body.length;
  return join([
    u8(tag, 0x80 | ((size >> 21) & 127), 0x80 | ((size >> 14) & 127)),
    u8(0x80 | ((size >> 7) & 127), size & 127),
    body,
  ]);
};

const opusHeadOf = (track, description) => {
  if (description?.byteLength >= 19) return new Uint8Array(description);
  return filled(19, (v) => {
    text('OpusHead').forEach((byte, i) => v.setUint8(i, byte));
    v.setUint8(8, 1);
    v.setUint8(9, track.channels);
    v.setUint32(12, track.sampleRate, true);
  });
};

const AAC_RATES = [
  96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025,
  8000, 7350,
];

const aacConfigOf = (track, description) => {
  if (description?.byteLength) return new Uint8Array(description);
  const index = AAC_RATES.indexOf(track.sampleRate);
  return u16((2 << 11) | (index << 7) | (track.channels << 3));
};

const visualEntry = (type, track, child) =>
  box(
    type,
    zeros(6),
    u16(1),
    zeros(16),
    u16(track.width, track.height),
    u32(0x480000, 0x480000, 0),
    u16(1),
    zeros(32),
    u16(0x18, 0xffff),
    child,
  );

const audioEntry = (type, track, child) =>
  box(
    type,
    zeros(6),
    u16(1),
    zeros(8),
    u16(track.channels, 16, 0, 0),
    u32(track.sampleRate * 65536),
    child,
  );

const sampleEntryOf = (track, description) => {
  if (track.kind === 'video') {
    return visualEntry('avc1', track, box('avcC', new Uint8Array(description)));
  }
  if (track.codec === 'opus') {
    const head = opusHeadOf(track, description);
    const view = new DataView(head.buffer, head.byteOffset);
    const dOps = box(
      'dOps',
      u8(0, track.channels),
      u16(view.getUint16(10, true)),
      u32(track.sampleRate),
      u16(0),
      u8(0),
    );
    return audioEntry('Opus', track, dOps);
  }
  const config = aacConfigOf(track, description);
  const esds = full(
    'esds',
    0,
    0,
    descriptor(
      3,
      u16(0),
      u8(0),
      descriptor(4, u8(0x40, 0x15, 0, 0, 0), u32(0, 0), descriptor(5, config)),
      descriptor(6, u8(2)),
    ),
  );
  return audioEntry('mp4a', track, esds);
};

const trackBox = (track, description, duration) => {
  const video = track.kind === 'video';
  const media = Math.round((duration * track.scale) / 1000);
  const handler = video ? 'vide' : 'soun';
  const name = video ? 'VideoHandler' : 'SoundHandler';
  const header = video
    ? full('vmhd', 0, 1, zeros(8))
    : full('smhd', 0, 0, zeros(4));
  return box(
    'trak',
    full(
      'tkhd',
      0,
      3,
      u32(0, 0, track.id, 0, duration),
      zeros(8),
      u16(0, 0, video ? 0 : 0x100, 0),
      u32(...MATRIX),
      u32(video ? track.width * 65536 : 0, video ? track.height * 65536 : 0),
    ),
    box(
      'mdia',
      full('mdhd', 1, 0, u64(0), u64(0), u32(track.scale), u64(media)),
      full('hdlr', 0, 0, u32(0), text(handler), zeros(12), text(`${name}\0`)),
      box(
        'minf',
        header,
        box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
        box(
          'stbl',
          full('stsd', 0, 0, u32(1), sampleEntryOf(track, description)),
          full('stts', 0, 0, u32(0)),
          full('stsc', 0, 0, u32(0)),
          full('stsz', 0, 0, u32(0, 0)),
          full('stco', 0, 0, u32(0)),
        ),
      ),
    ),
  );
};

const mp4Muxer = (tracks, duration, emit) => {
  const list = tracks.map((track, index) => ({
    ...track,
    id: index + 1,
    scale: track.kind === 'video' ? VIDEO_SCALE : track.sampleRate,
    pending: [],
    index: [],
  }));
  const video = list.find((track) => track.kind === 'video');
  let written = 0;
  let sequence = 0;
  let started = false;
  const ticks = (track, us) => Math.round((us * track.scale) / 1000000);
  const output = (bytes) => {
    written += bytes.length;
    emit(bytes);
  };
  const init = () => {
    started = true;
    const ftyp = box('ftyp', text('isom'), u32(512), text('isomiso6iso2mp41'));
    const moov = box(
      'moov',
      full(
        'mvhd',
        0,
        0,
        u32(0, 0, 1000, duration, 0x10000),
        u16(0x100),
        zeros(10),
        u32(...MATRIX),
        zeros(24),
        u32(list.length + 1),
      ),
      ...list.map((track) => trackBox(track, track.description, duration)),
      box(
        'mvex',
        full('mehd', 1, 0, u64(duration)),
        ...list.map((track) => full('trex', 0, 0, u32(track.id, 1, 0, 0, 0))),
      ),
    );
    output(join([ftyp, moov]));
  };
  const fragment = (nextVideo) => {
    const active = list.filter((track) => track.pending.length);
    if (!active.length) return;
    if (!started) init();
    sequence++;
    const runs = active.map((track) => {
      const samples = track.pending;
      track.pending = [];
      const times = samples.map((s) => ticks(track, s.timestamp));
      const last = samples.at(-1);
      const next =
        track === video && nextVideo !== undefined
          ? nextVideo
          : last.timestamp + last.duration;
      const end = Math.min(ticks(track, next), ticks(track, duration * 1000));
      const rows = samples.map((s, i) => [
        Math.max(1, (times[i + 1] ?? end) - times[i]),
        s.data.length,
        s.key ? KEY_FLAGS : DELTA_FLAGS,
      ]);
      return { track, samples, base: times[0], rows };
    });
    const moofOf = (offsets) =>
      box(
        'moof',
        full('mfhd', 0, 0, u32(sequence)),
        ...runs.map(({ track, base, rows }, i) =>
          box(
            'traf',
            full('tfhd', 0, 0x020000, u32(track.id)),
            full('tfdt', 1, 0, u64(base)),
            full(
              'trun',
              0,
              0x000701,
              u32(rows.length, offsets[i]),
              u32(...rows.flat()),
            ),
          ),
        ),
      );
    const size = moofOf(runs.map(() => 0)).length;
    let offset = size + 8;
    const offsets = runs.map(({ samples }) => {
      const at = offset;
      offset += samples.reduce((n, s) => n + s.data.length, 0);
      return at;
    });
    const moof = moofOf(offsets);
    for (const { track, base } of runs) {
      track.index.push({ time: base, offset: written });
    }
    const data = runs.flatMap(({ samples }) => samples.map((s) => s.data));
    output(join([moof, u32(8 + offset - size - 8), text('mdat'), ...data]));
  };
  const add = (sample) => {
    const track = list.find((item) => item.kind === sample.kind);
    track.description ??= sample.description;
    const span = sample.timestamp - (track.pending[0]?.timestamp ?? 0);
    const cut = video
      ? sample.kind === 'video' && sample.key && video.pending.length
      : track.pending.length && span >= AUDIO_FRAGMENT_US;
    if (cut) fragment(sample.timestamp);
    track.pending.push(sample);
  };
  const finish = () => {
    fragment(video ? duration * 1000 : undefined);
    if (!started) init();
    const mfra = box(
      'mfra',
      ...list.map((track) =>
        full(
          'tfra',
          1,
          0,
          u32(track.id, 0, track.index.length),
          ...track.index.map(({ time, offset }) =>
            join([u64(time), u64(offset), u8(1, 1, 1)]),
          ),
        ),
      ),
    );
    output(join([mfra, full('mfro', 0, 0, u32(mfra.length + 16))]));
  };
  return { add, finish };
};

const numberBytes = (n) => {
  const bytes = [];
  do {
    bytes.unshift(n % 256);
    n = Math.floor(n / 256);
  } while (n > 0);
  return Uint8Array.from(bytes);
};
const element = (id, ...parts) => {
  const body = join(parts);
  return join([numberBytes(id), encodeSize(body.length), body]);
};
const uint = (id, n) => element(id, numberBytes(n));
const float = (id, n) =>
  element(
    id,
    filled(8, (v) => v.setFloat64(0, n)),
  );
const string = (id, value) => element(id, text(value));

const WEBM_CODECS = { vp8: 'V_VP8', vp9: 'V_VP9', opus: 'A_OPUS' };

const webmMuxer = (tracks, duration, emit) => {
  const list = tracks.map((track, index) => ({ ...track, number: index + 1 }));
  const video = list.find((track) => track.kind === 'video');
  let started = false;
  let cluster = null;
  const header = () => {
    started = true;
    const entries = list.map((track) => {
      const fields = [
        uint(0xd7, track.number),
        uint(0x73c5, track.number),
        uint(0x83, track.kind === 'video' ? 1 : 2),
        string(0x86, WEBM_CODECS[track.codec]),
      ];
      if (track.kind === 'video') {
        fields.push(
          element(0xe0, uint(0xb0, track.width), uint(0xba, track.height)),
        );
      } else {
        const head = opusHeadOf(track, track.description);
        const skip = new DataView(head.buffer, head.byteOffset).getUint16(
          10,
          true,
        );
        fields.push(
          element(0x63a2, head),
          uint(0x56aa, Math.round((skip * 1e9) / 48000)),
          uint(0x56bb, OPUS_PRE_ROLL_NS),
          element(
            0xe1,
            float(0xb5, track.sampleRate),
            uint(0x9f, track.channels),
          ),
        );
      }
      return element(0xae, ...fields);
    });
    emit(
      join([
        element(
          0x1a45dfa3,
          uint(0x4286, 1),
          uint(0x42f7, 1),
          uint(0x42f2, 4),
          uint(0x42f3, 8),
          string(0x4282, 'webm'),
          uint(0x4287, 4),
          uint(0x4285, 2),
        ),
        u8(0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff),
        u8(0xff),
        element(
          0x1549a966,
          uint(0x2ad7b1, 1000000),
          string(0x4d80, 'xxii'),
          string(0x5741, 'xxii'),
          element(0x4489, durationBytesOf(duration)),
        ),
        element(0x1654ae6b, ...entries),
      ]),
    );
  };
  const flush = () => {
    if (!cluster) return;
    emit(element(0x1f43b675, uint(0xe7, cluster.time), ...cluster.blocks));
    cluster = null;
  };
  const add = (sample) => {
    const track = list.find((item) => item.kind === sample.kind);
    track.description ??= sample.description;
    if (!started) header();
    const time = Math.round(sample.timestamp / 1000);
    const key = sample.kind === 'video' && sample.key;
    if (
      cluster &&
      ((video ? key : time - cluster.time >= AUDIO_FRAGMENT_US / 1000) ||
        (time - cluster.time) * 1000 >= CLUSTER_SPAN_US)
    ) {
      flush();
    }
    cluster ??= { time, blocks: [] };
    const relative = filled(2, (v) => v.setInt16(0, time - cluster.time));
    const flags = sample.key ? 0x80 : 0;
    const body = join([encodeSize(track.number), relative, u8(flags)]);
    cluster.blocks.push(element(0xa3, body, sample.data));
  };
  const finish = () => {
    if (!started) header();
    flush();
  };
  return { add, finish };
};

const createMuxer = (container, tracks, duration, emit) => {
  const muxer = (container === 'webm' ? webmMuxer : mp4Muxer)(
    tracks,
    duration,
    emit,
  );
  const queues = new Map(tracks.map((track) => [track.kind, []]));
  const open = new Set(queues.keys());
  const pump = () => {
    for (;;) {
      let next = null;
      for (const [kind, queue] of queues) {
        if (!queue.length) {
          if (open.has(kind)) return;
          continue;
        }
        if (!next || queue[0].timestamp < next[0].timestamp) next = queue;
      }
      if (!next) return;
      muxer.add(next.shift());
    }
  };
  return {
    push(kind, chunk, meta) {
      if (chunk.timestamp >= duration * 1000) return;
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      queues.get(kind).push({
        kind,
        data,
        key: chunk.type === 'key',
        timestamp: chunk.timestamp,
        duration: chunk.duration ?? 0,
        description: meta?.decoderConfig?.description,
      });
      pump();
    },
    finish() {
      open.clear();
      pump();
      muxer.finish();
    },
  };
};

export { createMuxer };
