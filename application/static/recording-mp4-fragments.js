import { boxAt, boxesOf, viewOf } from './recording-mp4.js';

const MAX_FRAGMENT_BYTES = 8 * 1024 * 1024;
const MICROSECONDS = 1000000;

const invalid = () => new Error('Invalid MP4 audio fragment.');

const cursorOf = (bytes, box) => {
  const data = viewOf(bytes);
  let at = box.start;
  return (size = 4, signed = false) => {
    if (at + size > box.end) throw invalid();
    let value;
    if (size === 8) value = Number(data.getBigUint64(at));
    else value = signed ? data.getInt32(at) : data.getUint32(at);
    at += size;
    if (!Number.isSafeInteger(value)) throw invalid();
    return value;
  };
};

const trackDefaults = (bytes, movie) => {
  const defaults = new Map();
  const read = (at, size) => bytes.subarray(at, at + size);
  for (const box of boxesOf(read, movie.start, movie.end)) {
    if (box.type !== 'trex') continue;
    const next = cursorOf(bytes, box);
    next();
    const track = next();
    const description = next();
    defaults.set(track, { description, duration: next(), size: next() });
  }
  return defaults;
};

const runsOf = function* (fileSize, bytes, fragment, defaults, audio) {
  const read = (at, size) => bytes.subarray(at, at + size);
  const boxList = (box) => [...boxesOf(read, box.start, box.end)];
  let implicit = audio.dataEnd || fragment.start;
  for (const box of boxesOf(read, 0, bytes.length)) {
    if (box.type !== 'traf') continue;
    const children = boxList(box);
    const header = children.find(({ type }) => type === 'tfhd');
    if (!header) throw invalid();
    const next = cursorOf(bytes, header);
    const flags = next();
    const track = next();
    const fallback = defaults.get(track) ?? {};
    let base = flags & 0x020000 ? fragment.start : implicit;
    if (flags & 1) base = next(8);
    const description = flags & 2 ? next() : fallback.description;
    const defaultDuration = flags & 8 ? next() : fallback.duration;
    const defaultSize = flags & 16 ? next() : fallback.size;
    const match = track === audio.id;
    if (match && description !== 1) throw invalid();
    const clock = children.find(({ type }) => type === 'tfdt');
    if (match && clock) {
      const decode = cursorOf(bytes, clock);
      const version = decode() >>> 24;
      if (version > 1) throw invalid();
      const ticks = decode(version === 1 ? 8 : 4);
      const behind = audio.last - ticks;
      const isAhead = behind >= 0 && behind < audio.ahead;
      audio.ticks = isAhead ? audio.last + 1 : ticks;
      audio.ahead = audio.ticks - ticks;
    }
    let at = base;
    for (const run of children) {
      if (run.type !== 'trun') continue;
      const field = cursorOf(bytes, run);
      const options = field();
      const count = field();
      if (options & 1) at = base + field(4, true);
      if (options & 4) field();
      const sampleOptions = options & 0x0f00;
      if (count > 1000000 || (!sampleOptions && !defaultSize)) throw invalid();
      if (!match && !(options & 0x0200) && defaultSize) {
        at += count * defaultSize;
        continue;
      }
      for (let index = 0; index < count; index++) {
        const span = options & 0x0100 ? field() : defaultDuration;
        const size = options & 0x0200 ? field() : defaultSize;
        if (options & 0x0400) field();
        const composition =
          options & 0x0800 ? field(4, Boolean(options >>> 24)) : 0;
        audio.left -= size;
        const isInside = size > 0 && at >= 0 && at + size <= fileSize;
        if (!isInside || audio.left < 0) throw invalid();
        if (match) {
          if (!Number.isInteger(span)) throw invalid();
          const { scale, edit, ticks } = audio;
          const time = (ticks + composition) / scale - edit.trim + edit.delay;
          if (time < edit.end) {
            yield {
              at,
              size,
              timestamp: Math.round(time * MICROSECONDS),
              duration: Math.round((span * MICROSECONDS) / scale),
            };
          }
          audio.last = ticks;
          audio.ticks += Math.max(1, span);
          if (!span) audio.ahead++;
        }
        at += size;
      }
    }
    implicit = at;
  }
  audio.dataEnd = implicit;
};

const fileBoxAt = async (read, fileSize, start) => {
  const length = Math.min(16, fileSize - start);
  const header = await read(start, length);
  if (header.length < 8) return null;
  const view = viewOf(header);
  const declared = view.getUint32(0);
  if (declared === 1 && header.length < 16) throw invalid();
  const span =
    declared === 1 && header.length >= 16
      ? Number(view.getBigUint64(8))
      : declared;
  if (
    declared !== 0 &&
    (!Number.isSafeInteger(span) || start + span > fileSize)
  ) {
    throw invalid();
  }
  const box = boxAt(
    (at, size) => header.subarray(at - start, at - start + size),
    start,
    fileSize,
  );
  if (box && box.end <= start) throw invalid();
  return box;
};

const fragmentSamples = async function* (
  read,
  fileSize,
  start,
  defaults,
  track,
) {
  const clock = { ticks: 0, last: -1, ahead: 0 };
  const audio = { ...track, ...clock, dataEnd: 0, left: fileSize };
  let at = start;
  while (at < fileSize) {
    const box = await fileBoxAt(read, fileSize, at);
    if (!box) throw invalid();
    if (box.type === 'moof') {
      const size = box.end - box.start;
      if (size > MAX_FRAGMENT_BYTES) throw invalid();
      const bytes = await read(box.start, size);
      yield* runsOf(fileSize, bytes, { start: at }, defaults, audio);
    }
    at = box.end;
  }
};

export { fileBoxAt, trackDefaults, fragmentSamples };
