const HOP_S = 0.01;
const SEARCH_S = 0.0075;
const COARSE = 4;
const FAR_COST = 0.05;
const AHEAD = 1.5;

class Samples {
  #planes = [];
  #from = 0;
  #size = 0;

  constructor(channels, capacity) {
    const create = () => new Float32Array(capacity);
    this.#planes = Array.from({ length: channels }, create);
  }

  get end() {
    return this.#from + this.#size;
  }

  get capacity() {
    return this.#planes[0].length;
  }

  push(planes, count) {
    const size = this.#size + count;
    if (size > this.#planes[0].length) this.#grow(size * 2);
    for (const [i, plane] of this.#planes.entries()) {
      plane.set(planes[i].subarray(0, count), this.#size);
    }
    this.#size = size;
  }

  drop(before) {
    const count = Math.min(before - this.#from, this.#size);
    if (count < this.#size / 2) return;
    for (const plane of this.#planes) plane.copyWithin(0, count, this.#size);
    this.#from += count;
    this.#size -= count;
  }

  read(at, count) {
    const from = at - this.#from;
    return this.#planes.map((plane) => {
      const part = new Float32Array(count);
      const until = Math.max(from, Math.min(from + count, this.#size));
      part.set(plane.subarray(from, until));
      return part;
    });
  }

  #grow(capacity) {
    this.#planes = this.#planes.map((plane) => {
      const next = new Float32Array(capacity);
      next.set(plane.subarray(0, this.#size));
      return next;
    });
  }
}

const isSilent = (planes) =>
  planes.every((plane) => plane.every((sample) => sample === 0));

const likeness = (wanted, sound, at, step) => {
  let product = 0;
  let energy = 0;
  for (const [channel, plane] of wanted.entries()) {
    const samples = sound[channel];
    for (let i = 0; i < plane.length; i += step) {
      const sample = samples[at + i];
      product += plane[i] * sample;
      energy += sample * sample;
    }
  }
  return energy ? product / Math.sqrt(energy) : 0;
};

const closest = (wanted, sound, center) => {
  if (isSilent(wanted)) return center;
  const last = sound[0].length - wanted[0].length;
  let best = center;
  let most = likeness(wanted, sound, center, COARSE);
  const widest = Math.max(center, last - center, 1);
  const look = (from, to, step, cost = 0) => {
    for (let at = Math.max(0, from); at <= Math.min(last, to); at += step) {
      const far = Math.abs(at - center) / widest;
      const value = likeness(wanted, sound, at, step) * (1 - cost * far);
      if (value <= most) continue;
      most = value;
      best = at;
    }
  };
  look(0, last, COARSE, FAR_COST);
  most = likeness(wanted, sound, best, 1);
  look(best - COARSE + 1, best + COARSE - 1, 1);
  return best;
};

class Tempo {
  #speed = 1;
  #hop = 0;
  #search = 0;
  #fade = null;
  #sound = null;
  #count = 0;
  #last = 0;

  constructor({ sampleRate, channels }, speed) {
    const hop = Math.round(HOP_S * sampleRate);
    const shape = (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / hop);
    this.#speed = speed;
    this.#hop = hop;
    this.#search = Math.round(SEARCH_S * sampleRate);
    this.#fade = Float32Array.from({ length: hop }, shape);
    this.#sound = new Samples(channels, sampleRate);
  }

  get capacity() {
    return this.#sound.capacity;
  }

  push(planes, count) {
    this.#sound.push(planes, count);
    const next = [];
    while (this.#reach() <= this.#sound.end) next.push(this.#step());
    return next;
  }

  end(count) {
    if (!this.#sound.end) return [];
    const next = [];
    for (let left = count; left > 0; left -= this.#hop) {
      next.push(this.#step(left <= this.#hop));
    }
    return next;
  }

  #target() {
    const hop = this.#hop;
    const ahead = hop * AHEAD * (1 - this.#speed);
    return Math.round(this.#count * hop * this.#speed - ahead);
  }

  #reach() {
    return this.#target() + this.#search + this.#hop * 2;
  }

  #step(isLast = false) {
    const hop = this.#hop;
    const sound = this.#sound;
    const isFirst = this.#count === 0;
    const at = isFirst ? 0 : this.#choose(isLast);
    const output = sound.read(at, hop);
    const earlier = isFirst ? output : sound.read(this.#last + hop, hop);
    for (const [channel, plane] of output.entries()) {
      const before = earlier[channel];
      for (let i = 0; i < hop; i++) {
        const part = this.#fade[i];
        plane[i] = before[i] + (plane[i] - before[i]) * part;
      }
    }
    this.#count++;
    this.#last = at;
    const limit = sound.end - hop * 2;
    const needed = Math.min(limit, this.#target()) - this.#search;
    sound.drop(Math.min(at + hop, needed));
    return output;
  }

  #choose(isLast) {
    const hop = this.#hop;
    const sound = this.#sound;
    const search = this.#search;
    const limit = Math.max(0, sound.end - hop * (isLast ? 1 : 2));
    const target = Math.max(0, Math.min(this.#target(), limit));
    const from = Math.max(0, target - search);
    const until = Math.min(target + search, limit);
    const wanted = sound.read(this.#last + hop, hop);
    const near = sound.read(from, until - from + hop);
    return from + closest(wanted, near, target - from);
  }
}

const tempoSinkOf = (sink, track, speed, need) => {
  const tempo = new Tempo(track, speed);
  const { sampleRate, channels } = track;
  let made = 0;
  const send = (parts) => {
    for (const planes of parts) {
      const count = Math.min(planes[0].length, need - made);
      sink.push(planes, count);
      made += count;
    }
  };
  const push = (planes, count) => send(tempo.push(planes, count));
  return {
    push,
    silence(count) {
      const empty = new Float32Array(Math.min(count, sampleRate));
      const planes = Array(channels).fill(empty);
      for (let left = count; left > 0; left -= empty.length) {
        push(planes, Math.min(left, empty.length));
      }
    },
    finish() {
      if (made < need) send(tempo.end(need - made));
      sink.silence(need - made);
      made = need;
    },
  };
};

export { Tempo, tempoSinkOf };
