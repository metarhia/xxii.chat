import { stretched } from './recording-resample.js';

const HOLE_MS = 40;
const HOLD_MS = 200;
const SKEW_MS = 5;
const SKEW_WATCH_MS = 2000;
const STILL_MS = 300000;
const TAIL_MS = 80;
const LAYOUT = {
  format: 'f32-planar',
  sampleRate: 48000,
  numberOfFrames: 480,
  numberOfChannels: 2,
};
const BEGINNING = { next: null, layout: null, isWhole: true };
const RECORDED = { hold: HOLD_MS, known: STILL_MS, fill: Infinity };

const spanOf = ({ numberOfFrames, sampleRate }, extra = 0) =>
  ((numberOfFrames + extra) * 1000) / sampleRate;

const leastOf = (items) => {
  let least = Infinity;
  for (const { offset } of items) least = Math.min(least, offset);
  return least;
};

const eachOf = function* (items) {
  for (const { repeat = 1, ...item } of items) {
    for (let i = 0; i < repeat; i++) {
      yield { ...item, time: item.time + i * item.span };
    }
  }
};

class SteadyClock {
  #from = 0;
  #until = Infinity;
  #next = null;
  #given = null;
  #input = 0;
  #held = [];
  #recent = [];
  #filled = 0;
  #layout = null;
  #isOpening = false;
  #isPast = false;
  #latest = null;
  #limits = null;

  constructor(from, { next, layout, isWhole } = BEGINNING, limits = RECORDED) {
    this.#from = from;
    this.#limits = limits;
    this.#next = next;
    this.#layout = layout;
    this.#isOpening = isWhole;
    this.lost = 0;
    this.hold = limits.hold;
  }

  get layout() {
    return this.#layout;
  }

  get latest() {
    return this.#latest;
  }

  get isHolding() {
    return this.#held.length > 0;
  }

  get isEnding() {
    return this.#until !== Infinity;
  }

  get isFinished() {
    if (this.#next === null) return false;
    return this.#isPast || this.#next >= this.#until;
  }

  finish(until) {
    this.#until = until;
  }

  push({ time, span, layout, planes }) {
    const late = time - this.#from;
    const isKnown = late >= 0 && late < this.#limits.known;
    this.#next ??= isKnown ? this.#from : time;
    this.#given ??= this.#next;
    this.#latest = time;
    const offset = time - this.#input;
    this.#input += span;
    this.#held.push({ time, span, layout, planes, offset });
    return this.#release(false);
  }

  quiet(still) {
    const placed = this.#release(true);
    this.#layout ??= LAYOUT;
    this.#next ??= this.#from;
    this.#given ??= this.#next;
    this.#latest ??= this.#next;
    const missing = this.#latest + still - this.hold - this.#next;
    if (missing >= spanOf(this.#layout)) this.#fill(placed, missing);
    return placed;
  }

  end(tail = TAIL_MS) {
    const placed = this.#release(true);
    if (!this.#layout) return placed;
    const missing = Math.max(0, this.#until - this.#next);
    if (missing >= HOLE_MS) this.#fill(placed, missing);
    const rest = Math.max(0, this.#until - this.#next);
    this.#addSilence(placed, rest + tail);
    return placed;
  }

  #release(isLast) {
    const held = this.#held;
    const placed = [];
    while (held.length && !this.isFinished) {
      const [item] = held;
      const missing = leastOf(held) - this.#given;
      const isHole = missing >= HOLE_MS;
      const room = this.#until - this.#next;
      const isSure = isLast || held.at(-1).time - item.time >= this.hold;
      if (isHole && !isSure) return placed;
      this.#layout = item.layout;
      if (isHole) this.#fill(placed, Math.min(missing, room));
      if (this.isFinished) break;
      held.shift();
      this.#place(placed, item);
    }
    if (this.isFinished) this.#held = [];
    return placed;
  }

  #place(placed, { time, span, layout, planes, offset }) {
    this.#isOpening = false;
    const isLate = this.#next - time >= HOLE_MS && this.#filled >= span;
    if (isLate) {
      this.#filled -= span;
      this.#given -= span;
      this.lost += span;
      return;
    }
    const recent = this.#recent;
    recent.push({ time, offset });
    while (recent[0].time < time - SKEW_WATCH_MS) recent.shift();
    const skew = leastOf(recent) - this.#given;
    this.#isPast = this.#next + skew >= this.#until;
    if (this.#isPast) return;
    const extra = Math.abs(skew) > SKEW_MS ? Math.sign(skew) : 0;
    this.#given += (extra * 1000) / layout.sampleRate;
    this.#add(placed, layout, planes, extra);
  }

  #fill(placed, missing) {
    const { fill } = this.#limits;
    const filled = this.#addSilence(placed, Math.min(missing, fill));
    const rest = missing > fill ? missing - filled : 0;
    this.#next += rest;
    this.#given += filled + rest;
    this.#filled += filled;
    this.#recent = [];
    if (!this.#isOpening) this.lost += missing;
  }

  #addSilence(placed, length) {
    const layout = this.#layout;
    const span = spanOf(layout);
    const repeat = Math.floor(length / span);
    if (!repeat) return 0;
    const time = this.#next;
    this.#next += repeat * span;
    placed.push({ time, span, layout, planes: null, extra: 0, repeat });
    return repeat * span;
  }

  #add(placed, layout, planes, extra) {
    const time = this.#next;
    const span = spanOf(layout, extra);
    this.#next += span;
    placed.push({ time, span, layout, planes, extra });
  }
}

class SoundPacker {
  #layout = null;
  #data = null;
  #used = 0;

  pack({ time, layout, planes, extra }) {
    this.#adopt(layout);
    const { sampleRate, numberOfFrames: size } = this.#layout;
    const count = layout.numberOfFrames + extra;
    const sound = extra ? stretched(planes, extra) : planes;
    const chunks = [];
    let at = 0;
    while (at < count) {
      this.#data ??= new Float32Array(size * layout.numberOfChannels);
      const start = time + ((at - this.#used) * 1000) / sampleRate;
      const taken = Math.min(size - this.#used, count - at);
      for (const [i, plane] of (sound ?? []).entries()) {
        const part = plane.subarray(at, at + taken);
        this.#data.set(part, i * size + this.#used);
      }
      at += taken;
      this.#used += taken;
      if (this.#used === size) chunks.push(this.#take(start));
    }
    return chunks;
  }

  #adopt(layout) {
    const { sampleRate, numberOfChannels } = this.#layout ?? {};
    const isSame =
      sampleRate === layout.sampleRate &&
      numberOfChannels === layout.numberOfChannels;
    if (isSame) return;
    this.#layout = layout;
    this.#data = null;
    this.#used = 0;
  }

  #take(time) {
    const data = this.#data;
    this.#data = null;
    this.#used = 0;
    const timestamp = Math.round(time * 1000);
    const chunk = { ...this.#layout, timestamp, data };
    return new globalThis.AudioData(chunk);
  }
}

const readChunk = (chunk) => {
  try {
    const { sampleRate, numberOfFrames, numberOfChannels, timestamp } = chunk;
    const format = 'f32-planar';
    const layout = { format, sampleRate, numberOfFrames, numberOfChannels };
    const planes = [];
    for (let i = 0; i < numberOfChannels; i++) {
      const plane = new Float32Array(numberOfFrames);
      chunk.copyTo(plane, { planeIndex: i, format });
      planes.push(plane);
    }
    const span = spanOf(layout);
    return { time: timestamp / 1000, span, layout, planes };
  } finally {
    chunk.close();
  }
};

export { HOLE_MS, STILL_MS, TAIL_MS, BEGINNING };
export { SteadyClock, SoundPacker, readChunk, eachOf };
