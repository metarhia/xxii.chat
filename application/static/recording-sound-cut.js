import { codedError } from './coded-error.js';
import { t } from './locale.js';
import { HOLE_MS } from './steady-sound.js';
import { opusDuration } from './recording-webm-audio.js';

const DRIFT = 1 / 5000;
const TOC_BYTES = 2;
const FIRST_CELT = 16;
const PADDING = 0x40;
const OPUS_MEMORY_MS = 28;
const OPUS_EXTENSION_MS = 1100;
const OPUS_OVERLAP_MS = 2.5;
const AAC_PRIMING = 2112;
const UNKNOWN_LEAD_MS = 80;
const MAX_PACKETS = 4000000;
const MP4_LAYOUT = 'recording.error.mp4Layout';

const SILENT_OPUS = [
  [60, [0xfb, 3, 0xff, 0xfe, 0xff, 0xfe, 0xff, 0xfe]],
  [20, [0xf8, 0xff, 0xfe]],
  [2.5, [0xe0, 0xff, 0xfe]],
].map(([ms, bytes]) => ({ ms, data: Uint8Array.from(bytes) }));

const SILENT_AAC = new Map([
  [1, [0x00, 0xc8, 0x00, 0x80, 0x23, 0x80]],
  [2, [0x21, 0x00, 0x49, 0x90, 0x02, 0x19, 0x00, 0x23, 0x80]],
  [
    6,
    [
      0x01, 0x18, 0x20, 0x01, 0x08, 0x80, 0x23, 0x04, 0x60, 0x23, 0x10, 0x04,
      0x60, 0x8c, 0x0c, 0x23, 0x00, 0x00, 0xe0,
    ],
  ],
]);

const soundClock = (times, spans, unit) => {
  const played = [];
  let next = times[0];
  for (const span of spans) {
    played.push(next);
    next += span;
  }
  const lags = times.map((time, i) => time - played[i]);
  for (let i = lags.length - 2; i >= 0; i--) {
    lags[i] = Math.min(lags[i], lags[i + 1]);
  }
  let lag = 0;
  const placed = played.map((time, i) => {
    const behind = Math.max(0, lags[i] - lag);
    const isHole = behind >= HOLE_MS * unit;
    lag += isHole ? behind : Math.min(behind, spans[i] * DRIFT);
    return time + lag;
  });
  return { played, placed };
};

const soundOf = (times, spans, rules) => {
  const { unit, lead = 0, priming = 0, before, after, silence } = rules;
  const { played, placed } = soundClock(times, spans, unit);
  const first = [];
  const last = [];
  let least = 0;
  let most = 0;
  for (const [i, time] of times.entries()) {
    const lag = time - played[i];
    least = Math.min(least, lag);
    most = Math.max(most, lag);
    first.push(played[i] + least - lead);
    last.push(played[i] + most);
  }
  const isPrimed = placed[0] >= -priming - unit;
  const heard = { placed, spans, first, last, lead };
  return { ...heard, before, after, silence, isPrimed };
};

const isOrdered = (times) => times.every((at, i) => !i || at >= times[i - 1]);

const opusSkip = (head, delay = null) => {
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  return Math.max(view.getUint16(10, true) / 48, (delay ?? 0) / 1000000);
};

const opusPacketOf = (data) => ({
  span: opusDuration(data) / 1000,
  isCelt: data[0] >> 3 >= FIRST_CELT,
  isExtended: (data[0] & 3) === 3 && (data[1] & PADDING) !== 0,
});

const opusPackets = async (read, samples, signal) => {
  const packets = [];
  for (const { at, size } of samples) {
    signal.throwIfAborted();
    packets.push(opusPacketOf(await read(at, Math.min(TOC_BYTES, size))));
  }
  return packets;
};

const opusSound = (times, packets, options) => {
  const { unit, lead = 0, priming = 0, isPlain = true } = options;
  const spans = packets.map(({ span }) => span * unit);
  const before = packets.map(({ isCelt, isExtended }, i) => {
    if (isExtended) return OPUS_EXTENSION_MS * unit;
    const memory = OPUS_MEMORY_MS * unit;
    return isCelt ? memory : memory + spans[Math.max(0, i - 1)];
  });
  const after = packets.map(() => OPUS_OVERLAP_MS * unit);
  const silence = isPlain
    ? SILENT_OPUS.map(({ ms, data }) => ({ span: ms * unit, data }))
    : null;
  const rules = { unit, lead, priming, before, after, silence };
  return soundOf(times, spans, rules);
};

const aacSound = (times, held, { unit, channels }) => {
  const spans = times.map(() => held);
  const before = times.map(() => 0);
  const bytes = SILENT_AAC.get(channels);
  const silence = bytes ? [{ span: held, data: Uint8Array.from(bytes) }] : null;
  const priming = (AAC_PRIMING / 1024) * held;
  return soundOf(times, spans, {
    unit,
    priming,
    before,
    after: spans,
    silence,
  });
};

const otherSound = (times, unit) => {
  const spans = times.slice(1).map((time, i) => time - times[i]);
  spans.push(spans.at(-1) ?? 0);
  return soundOf(times, spans, { unit, silence: null });
};

const checkSound = (ok, key) => {
  if (!ok) throw codedError('recording.error.soundLayout', t(key));
};

const cutSound = (sound, timeline, sourceDuration, unit, key = MP4_LAYOUT) => {
  const { placed, spans, silence, isPrimed } = sound;
  const { length } = placed;
  const low = sound.first.map((time, i) => time - sound.before[i]);
  const high = sound.last.map((time, i) => time + spans[i] + sound.after[i]);
  const smallest = silence.at(-1);
  const packets = [];
  let index = 0;
  let free = timeline.kept[0]?.start === 0 && isPrimed ? placed[0] : 0;
  free = Math.min(0, free);
  const add = (packet) => {
    packets.push({ ...packet, time: free });
    free += packet.span;
  };
  const addSilence = (packet) =>
    add({ index: Math.min(index, length - 1), ...packet });
  const fill = (time) => {
    for (const packet of silence) {
      const parts = (time - free) / packet.span;
      const count = packet === smallest ? Math.round(parts) : Math.floor(parts);
      checkSound(packets.length + count <= MAX_PACKETS, key);
      for (let i = 0; i < count; i++) addSilence(packet);
    }
  };
  for (const { start, end, output } of timeline.kept) {
    const from = start * unit;
    const to = end === sourceDuration ? Infinity : end * unit;
    const shift = output * unit - from;
    const stop = end * unit + shift;
    const isOpen = start === 0 && isPrimed;
    const isInside = (i) => isOpen || low[i] >= from;
    while (index < length && !isInside(index)) index++;
    let next = -Infinity;
    for (; index < length && high[index] <= to; index++) {
      const time = placed[index] + shift;
      if (time >= stop) break;
      if (!isInside(index)) continue;
      const span = spans[index];
      const step = Math.max(0, time - next);
      if (step >= smallest.span / 2) fill(time);
      else free += step;
      next = time + span;
      add({ index, span });
    }
    fill(stop);
  }
  if (!packets.length) addSilence(smallest);
  return packets;
};

const keptOf = (sound, index, range) => {
  const { start, end, isLast } = range;
  const { placed, first, last, spans } = sound;
  const from = start === 0 ? -placed[index] : start - first[index];
  const to = isLast ? Infinity : end - last[index];
  return { from: Math.max(0, from), to: Math.min(spans[index], to) };
};

const gateOf = (sound, { start, end, isLast }, unit) => {
  if (!sound) {
    const close = isLast ? end : end - UNKNOWN_LEAD_MS;
    return { open: start, close };
  }
  const { placed, first, last, spans, lead } = sound;
  const from = start * unit;
  const to = end * unit;
  const before = Math.max(
    0,
    placed.findLastIndex((time) => time <= from),
  );
  const late = last[before] - first[before] - lead;
  let cut = to;
  for (const [i, time] of last.entries()) {
    if (time + spans[i] <= to) continue;
    cut = Math.min(cut, first[i] + Math.max(0, to - time));
  }
  return {
    open: start === 0 ? 0 : start + late / unit,
    close: isLast ? end : cut / unit,
  };
};

export { DRIFT };
export { soundClock, isOrdered, opusPacketOf, opusPackets, opusSkip };
export {
  opusSound,
  aacSound,
  otherSound,
  cutSound,
  keptOf,
  gateOf,
  checkSound,
};
