import { SteadyClock, SoundPacker, readChunk, eachOf } from './steady-sound.js';

const WORKER = new URL('./live-sound-worker.js', import.meta.url);
const TICK_MS = 20;
const MIN_GAP_MS = 2;
const MAX_GAPS = 50;
const USUAL = 0.9;
const FIRST_GAPS = 10;
const SPARE_MS = 20;
const QUIET_MS = 60;
const BACK_MS = 100;
const LIMITS = { hold: 100, known: 1000, fill: 1000 };

const ignore = () => undefined;

class LiveSound {
  #write = null;
  #now = null;
  #clock = null;
  #packer = new SoundPacker();
  #gaps = [];
  #time = 0;
  #seenAt = 0;
  #idle = 0;

  constructor(write, now = () => performance.now()) {
    this.#write = write;
    this.#now = now;
  }

  push(chunk) {
    const sound = readChunk(chunk);
    this.#adopt(sound);
    this.#watch();
    this.#idle = 0;
    this.#send(this.#clock.push(sound));
  }

  tick() {
    this.#idle++;
    if (!this.#clock || !this.#isQuiet) return;
    this.#send(this.#clock.quiet(this.#now() - this.#seenAt));
  }

  get #isQuiet() {
    return this.#idle * TICK_MS >= this.#clock.hold + QUIET_MS;
  }

  #adopt({ time }) {
    const isOther = time < this.#time - BACK_MS;
    this.#time = time;
    if (this.#clock && !isOther) return;
    const hold = this.#clock?.hold ?? LIMITS.hold;
    const limits = { ...LIMITS, hold };
    this.#clock = new SteadyClock(time, undefined, limits);
  }

  #watch() {
    const now = this.#now();
    const gap = now - (this.#seenAt || now);
    this.#seenAt = now;
    if (gap < MIN_GAP_MS || this.#isQuiet) return;
    const gaps = this.#gaps;
    gaps.push(gap);
    if (gaps.length > MAX_GAPS) gaps.shift();
    if (gaps.length < FIRST_GAPS) return;
    const sorted = gaps.toSorted((a, b) => a - b);
    const usual = sorted[Math.floor(gaps.length * USUAL)];
    const hold = Math.max(LIMITS.hold, usual + SPARE_MS);
    this.#clock.hold = Math.min(hold, LIMITS.hold * 2);
  }

  #send(items) {
    for (const item of eachOf(items)) {
      for (const chunk of this.#packer.pack(item)) this.#write(chunk);
    }
  }
}

const copyLive = async ({ readable, writable }) => {
  const reader = readable.getReader();
  const writer = writable.getWriter();
  const failed = Promise.withResolvers();
  const write = (chunk) => void writer.write(chunk).catch(failed.reject);
  const live = new LiveSound(write);
  const timer = setInterval(() => live.tick(), TICK_MS);
  const copy = async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      live.push(value);
    }
  };
  try {
    await Promise.race([copy(), failed.promise]);
  } finally {
    clearInterval(timer);
  }
};

const fillLive = (source, onFail) => {
  const { MediaStreamTrackProcessor, MediaStreamTrackGenerator } = globalThis;
  const plain = { track: source, stop: ignore };
  if (!MediaStreamTrackProcessor || !MediaStreamTrackGenerator) return plain;
  let track = null;
  let worker = null;
  const stop = () => {
    worker?.terminate();
    track?.stop();
  };
  try {
    track = new MediaStreamTrackGenerator({ kind: 'audio' });
    const { readable } = new MediaStreamTrackProcessor({ track: source });
    const { writable } = track;
    worker = new Worker(WORKER, { type: 'module' });
    worker.onerror = worker.onmessage = () => {
      onFail(source);
      stop();
    };
    worker.postMessage({ readable, writable }, [readable, writable]);
    return { track, stop };
  } catch {
    stop();
    return plain;
  }
};

export { LiveSound, copyLive, fillLive };
