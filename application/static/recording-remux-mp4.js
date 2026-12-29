import { concat } from './canonical.js';
import { fileBoxAt } from './recording-mp4-fragments.js';
import { boxesOf, viewOf } from './recording-mp4.js';
import { aacDescription, aacTiming } from './recording-mp4-audio.js';
import { audioReader } from './recording-audio-reader.js';
import {
  aacSound,
  checkSound,
  cutSound,
  opusPackets,
  opusSound,
  otherSound,
} from './recording-sound-cut.js';
import { textError } from './coded-error.js';

const AAC_FRAME = 1024;
const AAC_LC = 2;
const ENTRY = 16;
const EDGE_MS = 2;
const SOUND_WINDOW = 64 * 1024;

const invalid = () => {
  throw textError('recording.error.mp4Layout');
};
const check = (ok) => {
  if (!ok) invalid();
};
const join = (parts) => concat(...parts);
const words = (...values) => {
  const bytes = new Uint8Array(4 * values.length);
  values.forEach((n, i) => viewOf(bytes).setUint32(i * 4, n));
  return bytes;
};
const ascii = (s) => new TextEncoder().encode(s);
const box = (type, ...parts) =>
  join([
    words(8 + parts.reduce((n, p) => n + p.length, 0)),
    ascii(type),
    ...parts,
  ]);

const children = (data) => {
  const read = (at, size) => data.subarray(at, at + size);
  const result = [];
  let end = 0;
  for (const item of boxesOf(read, 0, data.length)) {
    check(item.end > end);
    result.push({ type: item.type, data: data.subarray(item.start, item.end) });
    end = item.end;
  }
  check(end === data.length);
  return result;
};
const child = (items, type) => items.find((item) => item.type === type)?.data;
const field = (bytes, at) => viewOf(bytes).getUint32(at);
const stamp = (bytes) => (bytes[0] === 1 ? 20 : 12);
const movieScaleOf = (mvhd) => field(mvhd, stamp(mvhd));
const wide = (bytes, at) => {
  const n = Number(viewOf(bytes).getBigUint64(at));
  check(Number.isSafeInteger(n));
  return n;
};
const durationBox = (type, data, offset, duration) => {
  const bytes = data.slice();
  if (bytes[0] === 1) {
    viewOf(bytes).setBigUint64(offset, BigInt(duration));
  } else {
    check(duration <= 0xffffffff);
    viewOf(bytes).setUint32(offset, duration);
  }
  return box(type, bytes);
};

const entryTypeOf = (stsd) => String.fromCharCode(...stsd.subarray(12, ENTRY));

const entryBox = (stsd, type) => {
  const read = (at, size) => stsd.subarray(at, at + size);
  const start = ENTRY + (viewOf(stsd).getUint16(ENTRY + 8) ? 44 : 28);
  for (const item of boxesOf(read, start, 8 + field(stsd, 8))) {
    if (item.type === type) return stsd.subarray(item.start, item.end);
  }
  return null;
};

const withoutPreSkip = (stsd) => {
  if (entryTypeOf(stsd) !== 'Opus') return stsd;
  const bytes = stsd.slice();
  const dOps = entryBox(bytes, 'dOps');
  if (dOps) viewOf(dOps).setUint16(2, 0);
  return bytes;
};

const aacOf = (stsd) => {
  const esds = entryBox(stsd, 'esds');
  if (!esds) return null;
  try {
    const box = { start: 0, end: esds.length };
    const description = aacDescription(esds, viewOf(esds), box);
    const hasRate = (description[0] & 7) === 7 && description[1] >> 7 === 1;
    const isShort = (description[1] & 4) !== 0;
    const isPlain = description[0] >> 3 === AAC_LC && !hasRate && !isShort;
    if (!isPlain) return null;
    const timing = aacTiming(description);
    return timing.sampleRate ? timing : null;
  } catch {
    return null;
  }
};

const mp4Time = (t, s, cts = s.cts) =>
  ((s.dts + cts - t.trim) / t.scale + t.delay) * 1000;

const soundOf = async (track, unit, read, signal) => {
  const { samples, stsd, trim, scale } = track;
  const times = samples.map((s) => mp4Time(track, s) * unit);
  if (entryTypeOf(stsd) === 'Opus') {
    const dOps = entryBox(stsd, 'dOps');
    check(dOps);
    const priming = (viewOf(dOps).getUint16(2) / 48) * unit;
    const lead = Math.max(0, priming - ((trim * 1000) / scale) * unit);
    const packets = await opusPackets(read, samples, signal);
    const isPlain = dOps[10] === 0;
    return opusSound(times, packets, { unit, lead, priming, isPlain });
  }
  const aac = aacOf(stsd);
  if (!aac) return otherSound(times, unit);
  const held = (AAC_FRAME * 1000 * unit) / aac.sampleRate;
  return aacSound(times, held, { unit, channels: aac.numberOfChannels });
};

const trackOf = (data, movieScale) => {
  const trak = children(data);
  const tkhd = child(trak, 'tkhd');
  const mdia = children(child(trak, 'mdia'));
  const mdhd = child(mdia, 'mdhd');
  const handler = child(mdia, 'hdlr');
  const kind = String.fromCharCode(...handler.subarray(8, 12));
  check(kind === 'vide' || kind === 'soun');
  const scale = field(mdhd, stamp(mdhd));
  check(scale > 0);
  const minf = children(child(mdia, 'minf'));
  const tables = children(child(minf, 'stbl'));
  const stsd = child(tables, 'stsd');
  check(field(stsd, 4) === 1);
  const codec = entryTypeOf(stsd);
  check(
    ['avc1', 'avc3', 'vp09', 'av01', 'hvc1', 'hev1', 'mp4a', 'Opus'].includes(
      codec,
    ),
  );
  const edts = child(trak, 'edts');
  let trim = 0;
  let delay = 0;
  if (edts) {
    const list = child(children(edts), 'elst');
    const count = field(list, 4);
    check(count === 1 || count === 2);
    const long = list[0] === 1;
    const step = long ? 20 : 12;
    for (let i = 0; i < count; i++) {
      const at = 8 + i * step;
      const start = long
        ? Number(viewOf(list).getBigInt64(at + 8))
        : viewOf(list).getInt32(at + 4);
      check(field(list, at + step - 4) === 65536);
      if (start === -1 && i === 0 && count === 2) {
        delay = (long ? wide(list, at) : field(list, at)) / movieScale;
      } else {
        check(i === count - 1 && start >= 0);
        trim = start;
      }
    }
  }
  return {
    id: field(tkhd, stamp(tkhd)),
    kind,
    scale,
    tkhd,
    mdhd,
    handler,
    minf,
    tables,
    stsd,
    trim,
    delay,
    samples: [],
    ticks: 0,
    ahead: 0,
  };
};

const add = (track, at, size, duration, cts, key, budget) => {
  check(
    size > 0 &&
      duration > 0 &&
      Number.isSafeInteger(at) &&
      at >= 0 &&
      at + size <= budget.size,
  );
  check(track.samples.length < 4000000);
  budget.left -= size;
  check(budget.left >= 0);
  track.samples.push({ at, size, duration, cts, key, dts: track.ticks });
  track.ticks += duration;
};
const runValues = function* (data, signed = false) {
  const count = field(data, 4);
  check(data.length === 8 + count * 8);
  for (let i = 0; i < count; i++) {
    const at = 8 + i * 8;
    const value = signed ? viewOf(data).getInt32(at + 4) : field(data, at + 4);
    for (let left = field(data, at); left > 0; left--) yield value;
  }
};
const flatSamples = (track, budget) => {
  const get = (type) => child(track.tables, type);
  const sizes = get('stsz');
  const count = field(sizes, 8);
  if (!count) return;
  check(count <= 4000000);
  const fixed = field(sizes, 4);
  const offsets = get('co64') ?? get('stco');
  const long = Boolean(get('co64'));
  const map = get('stsc');
  const timing = runValues(get('stts'));
  const ctts = get('ctts');
  const composition = ctts && runValues(ctts, ctts[0] === 1);
  const sync = get('stss');
  let key = 0;
  let row = 0;
  let index = 0;
  for (let c = 1; c <= field(offsets, 4); c++) {
    if (row + 1 < field(map, 4) && field(map, 20 + row * 12) === c) row++;
    check(field(map, 16 + row * 12) === 1);
    let at = long
      ? wide(offsets, 8 + (c - 1) * 8)
      : field(offsets, 8 + (c - 1) * 4);
    for (let i = 0; i < field(map, 12 + row * 12); i++) {
      check(index < count);
      const size = fixed || field(sizes, 12 + index * 4);
      const isKey =
        !sync ||
        (key < field(sync, 4) && field(sync, 8 + key * 4) === index + 1);
      if (isKey) key++;
      const cts = composition ? composition.next().value : 0;
      check(Number.isInteger(cts));
      add(track, at, size, timing.next().value, cts, isKey, budget);
      at += size;
      index++;
    }
  }
  check(index === count);
};

const fragmented = (bytes, offset, tracks, defaults, budget) => {
  let implicit = offset;
  for (const traf of children(bytes).filter((b) => b.type === 'traf')) {
    const items = children(traf.data);
    const head = child(items, 'tfhd');
    const flags = field(head, 0);
    const id = field(head, 4);
    const track = tracks.find((t) => t.id === id);
    const def = defaults.get(id);
    check(track && def && !child(items, 'senc'));
    const runs = items.filter((item) => item.type === 'trun');
    if (runs.every((item) => field(item.data, 4) === 0)) continue;
    let pos = 8;
    const take = () => field(head, (pos += 4) - 4);
    let base = flags & 0x020000 ? offset : implicit;
    if (flags & 1) {
      base = wide(head, pos);
      pos += 8;
    }
    check((flags & 2 ? take() : field(def, 8)) === 1);
    const duration = flags & 8 ? take() : field(def, 12);
    const size = flags & 16 ? take() : field(def, 16);
    const sampleFlags = flags & 32 ? take() : field(def, 20);
    const clock = child(items, 'tfdt');
    if (clock) {
      const given = clock[0] === 1 ? wide(clock, 4) : field(clock, 4);
      let ticks = given;
      const previous = track.samples.at(-1);
      if (previous && ticks !== track.ticks) {
        const span = ticks - previous.dts;
        const least = Math.min(previous.dts, track.ticks - track.ahead);
        check(ticks >= least && span <= 0xffffffff);
        previous.duration = Math.max(1, span);
        ticks = previous.dts + previous.duration;
      }
      track.ticks = ticks;
      track.ahead = ticks - given;
    }
    let at = base;
    for (const { type, data } of items) {
      if (type !== 'trun') continue;
      const opts = field(data, 0);
      let p = 8;
      const next = () => field(data, (p += 4) - 4);
      if (opts & 1) at = base + (next() | 0);
      const first = opts & 4 ? next() : sampleFlags;
      for (let i = 0; i < field(data, 4); i++) {
        const given = opts & 256 ? next() : duration;
        const span = Math.max(1, given);
        track.ahead += span - given;
        const length = opts & 512 ? next() : size;
        let bits = i === 0 ? first : sampleFlags;
        if (opts & 1024) bits = next();
        let cts = opts & 2048 ? next() : 0;
        if (data[0] === 1) cts |= 0;
        add(track, at, length, span, cts, !(bits & 65536), budget);
        at += length;
      }
    }
    implicit = at;
  }
};

const table = (type, rows, columns, version = 0) => {
  const data = new Uint8Array(8 + rows.length * columns * 4);
  const view = viewOf(data);
  data[0] = version;
  view.setUint32(4, rows.length);
  let at = 8;
  for (const row of rows) {
    for (const n of row) {
      view.setUint32(at, n);
      at += 4;
    }
  }
  return box(type, data);
};
const runs = (samples, key) => {
  const rows = [];
  for (const sample of samples) {
    const value = sample[key];
    const last = rows.at(-1);
    if (last && last[1] === value) last[0]++;
    else rows.push([1, value]);
  }
  return rows;
};
const trackBox = (track, movieDuration) => {
  const { selected, scale, stsd, tkhd, mdhd, minf, handler, lead, delayTicks } =
    track;
  const sizes = new Uint8Array(12 + selected.length * 4);
  const offsets = new Uint8Array(8 + selected.length * 8);
  const sizeView = viewOf(sizes);
  const offView = viewOf(offsets);
  sizeView.setUint32(8, selected.length);
  offView.setUint32(4, selected.length);
  const keys = [];
  let duration = 0;
  let hasCts = false;
  for (const [i, s] of selected.entries()) {
    sizeView.setUint32(12 + i * 4, s.size);
    offView.setBigUint64(8 + i * 8, BigInt(s.output));
    if (track.kind === 'vide' && s.key) keys.push([i + 1]);
    duration += s.duration;
    hasCts ||= Boolean(s.cts);
  }
  check(scale && selected.length && lead >= 0 && lead <= 0x7fffffff);
  const sampleTable = box(
    'stbl',
    box('stsd', withoutPreSkip(stsd)),
    table('stts', runs(selected, 'duration'), 2),
    hasCts
      ? table(
          'ctts',
          runs(selected, 'cts'),
          2,
          selected.some((s) => s.cts < 0) ? 1 : 0,
        )
      : words(),
    keys.length ? table('stss', keys, 1) : words(),
    table('stsc', [[1, 1, 1]], 3),
    box('stsz', sizes),
    box('co64', offsets),
  );
  const info = box(
    'minf',
    ...minf
      .filter((b) => ['vmhd', 'smhd', 'dinf'].includes(b.type))
      .map((b) => box(b.type, b.data)),
    sampleTable,
  );
  const media = box(
    'mdia',
    durationBox('mdhd', mdhd, stamp(mdhd) + 4, duration),
    box('hdlr', handler),
    info,
  );
  const edits = [];
  if (delayTicks) edits.push([delayTicks, 0xffffffff, 65536]);
  edits.push([movieDuration - delayTicks, lead, 65536]);
  return box(
    'trak',
    durationBox('tkhd', tkhd, stamp(tkhd) + 8, movieDuration),
    box('edts', table('elst', edits, 3)),
    media,
  );
};

const mp4Tracks = async (file, read, signal) => {
  const budget = { size: file.size, left: file.size };
  let movie, mvhd, tracks, defaults;
  for (let at = 0; at < file.size;) {
    signal.throwIfAborted();
    const item = await fileBoxAt(read, file.size, at);
    check(item && item.end > at);
    if (['moov', 'moof'].includes(item.type)) {
      check(item.end - item.start <= 128 * 1024 * 1024);
      const bytes = await read(item.start, item.end - item.start);
      if (item.type === 'moov') {
        check(!movie);
        movie = children(bytes);
        mvhd = child(movie, 'mvhd');
        const scale = movieScaleOf(mvhd);
        tracks = movie
          .filter((b) => b.type === 'trak')
          .map((b) => trackOf(b.data, scale));
        check(tracks.filter((t) => t.kind === 'vide').length === 1);
        for (const track of tracks) flatSamples(track, budget);
        const mvex = child(movie, 'mvex');
        defaults = new Map(
          (mvex ? children(mvex) : [])
            .filter((b) => b.type === 'trex')
            .map((b) => [field(b.data, 4), b.data]),
        );
      } else {
        check(tracks);
        fragmented(bytes, at, tracks, defaults, budget);
      }
    }
    at = item.end;
  }
  check(tracks?.every((t) => t.samples.length));
  const video = tracks.find((t) => t.kind === 'vide');
  check(video.samples[0].key);
  return { tracks, mvhd };
};

const moveEnd = (pictures, ticks, slack) => {
  const isShort = pictures.at(-1).duration + ticks <= 0;
  check(!isShort || -ticks <= slack);
  let rest = ticks;
  for (let i = pictures.length - 1; i >= 0 && rest; i--) {
    const step = Math.max(1 - pictures[i].duration, rest);
    pictures[i].duration += step;
    rest -= step;
  }
  check(!rest);
};

const selectPictures = (track, timeline, sourceDuration, scale) => {
  const time = mp4Time;
  track.selected = [];
  let cursor = 0;
  let sum = 0;
  const before = (s, edge) => !(s.key && Math.round(time(track, s)) >= edge);
  for (const range of timeline.kept) {
    const first = range.start === 0;
    const last = range.end === sourceDuration;
    if (!first) {
      while (
        cursor < track.samples.length &&
        before(track.samples[cursor], range.start)
      ) {
        cursor++;
      }
    }
    const from = cursor;
    if (cursor < track.samples.length) cursor++;
    if (last) cursor = track.samples.length;
    while (
      cursor < track.samples.length &&
      before(track.samples[cursor], range.end)
    ) {
      cursor++;
    }
    check(cursor > from);
    const firstSample = track.samples[from];
    const offset = first
      ? ((time(track, firstSample) - range.start) * track.scale) / 1000
      : 0;
    if (!track.selected.length) {
      track.lead = Math.max(0, Math.round(firstSample.cts - offset));
      track.delayTicks = first
        ? Math.max(
            0,
            Math.round(((offset - firstSample.cts) * scale) / track.scale),
          )
        : 0;
    }
    for (let i = from; i < cursor; i++) {
      const s = track.samples[i];
      track.selected.push(s);
      sum += s.duration;
    }
    if (!last) {
      const desired =
        Math.round(
          ((range.output + range.end - range.start) * track.scale) / 1000,
        ) +
        track.lead -
        Math.round((track.delayTicks * track.scale) / scale);
      const adjust = desired - (track.samples[cursor]?.cts ?? 0) - sum;
      check(Math.abs(adjust) <= track.scale);
      const slack = (EDGE_MS * track.scale) / 1000;
      moveEnd(track.samples.slice(from, cursor), adjust, slack);
      sum += adjust;
    }
  }
};

const selectSound = (track, timeline, sourceDuration, scale) => {
  const { samples, sound } = track;
  const unit = track.scale / 1000;
  checkSound(sound.silence, 'recording.error.mp4Layout');
  const packets = cutSound(sound, timeline, sourceDuration, unit);
  const first = packets[0].time;
  const ticks = packets.map(({ time }) => Math.round(time - first));
  track.lead = Math.max(0, Math.round(-first));
  track.delayTicks = Math.max(0, Math.round((first * scale) / track.scale));
  track.selected = packets.map(({ index, span, data }, i) => {
    const sample = samples[index];
    const isEnd = !data && index === samples.length - 1;
    const rest = isEnd ? Math.min(span, sample.duration) : span;
    const next = ticks[i + 1] ?? ticks[i] + Math.round(rest);
    const duration = Math.max(1, next - ticks[i]);
    const size = data?.length ?? sample.size;
    return { at: sample.at, size, data, cts: 0, duration };
  });
};

const mp4Layout = (tracks, mvhd, timeline) => {
  const scale = movieScaleOf(mvhd);
  const ftyp = box('ftyp', ascii('isom'), words(512), ascii('isomiso2mp41'));
  const duration = Math.round((timeline.duration * scale) / 1000);
  check(duration <= 0xffffffff);
  const payload = tracks.flatMap((track) => track.selected);
  payload.sort((a, b) => a.at - b.at);
  const parts = [];
  let size = 0;
  for (const s of payload) {
    s.output = ftyp.length + 16 + size;
    size += s.size;
    if (s.data) {
      parts.push(s.data);
      continue;
    }
    if (s.prefix) parts.push(s.prefix);
    const length = s.size - (s.prefix?.length ?? 0);
    const prev = parts.at(-1);
    if (prev && !s.prefix && prev.end === s.at) prev.end += length;
    else parts.push({ start: s.at, end: s.at + length });
  }
  const header = join([
    words(1),
    ascii('mdat'),
    words(Math.floor((size + 16) / 2 ** 32), (size + 16) % 2 ** 32),
  ]);
  const moov = box(
    'moov',
    durationBox('mvhd', mvhd, stamp(mvhd) + 4, duration),
    ...tracks.map((t) => trackBox(t, duration)),
  );
  return [ftyp, header, ...parts, moov];
};

const readSound = async (file, tracks, signal, unit = null) => {
  const read = audioReader(file, SOUND_WINDOW);
  for (const track of tracks) {
    if (track.kind !== 'soun') continue;
    const scale = unit ?? track.scale / 1000;
    track.sound = await soundOf(track, scale, read, signal);
  }
};

const mp4Index = async (file, read, signal) => {
  const { tracks, mvhd } = await mp4Tracks(file, read, signal);
  await readSound(file, tracks, signal);
  const video = tracks.find((t) => t.kind === 'vide');
  const keys = video.samples
    .filter((s) => s.key)
    .map((s) => Math.round(mp4Time(video, s)));
  const scale = movieScaleOf(mvhd);
  const build = (timeline, sourceDuration) => {
    for (const track of tracks) {
      const select = track.kind === 'vide' ? selectPictures : selectSound;
      select(track, timeline, sourceDuration, scale);
    }
    return mp4Layout(tracks, mvhd, timeline);
  };
  return { keys, build };
};

export { join, words, ascii, box };
export { mp4Index, mp4Tracks, mp4Time, mp4Layout, movieScaleOf };
export { readSound, selectSound };
