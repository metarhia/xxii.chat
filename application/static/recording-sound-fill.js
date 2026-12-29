import { delay } from './metautil.js';
import { codedError } from './coded-error.js';
import { SteadyClock, SoundPacker, readChunk } from './steady-sound.js';
import { BEGINNING, TAIL_MS, eachOf } from './steady-sound.js';

const WATCH_MS = 10000;
const LOST_MS = 250;
const WATCH_TICK_MS = 1000;
const LATE_TICKS = 2;
const WATCH_QUIET_MS = 4500;
const WATCH_WRITE_MS = 8500;
const PACE_MS = 1000;
const PACE_WAIT_MS = 500;
const PACE_PART = 0.1;
const MAX_PACE_MS = 6000;
const MAX_BUFFERS = 3000;
const MAX_TAIL_MS = 5000;
const FILL_RATE = 20;
const STUCK_MS = 2000;
const SETTLED_MS = 30;
const SETTLE_MS = 500;
const SETTLE_TICK_MS = 10;
const FINISH_MS = 30000;
const FINISH_TICK_MS = 125;
const QUIET_TICKS = 2;
const START_MS = 2000;

const ignore = () => undefined;

class LostSound {
  #marks = [];
  #behind = 0;
  #lag = null;

  skip() {
    this.#lag = null;
  }

  check(time, lag, lost, hasSound = true) {
    if (!hasSound && time < START_MS) {
      this.skip();
      return false;
    }
    const marks = this.#marks;
    this.#behind += lag - (this.#lag ?? lag);
    this.#lag = lag;
    marks.push({ time, behind: this.#behind, lost });
    while (marks[0].time < time - WATCH_MS) marks.shift();
    const [first] = marks;
    const isBehind = this.#behind - first.behind >= LOST_MS;
    return isBehind || lost - first.lost >= LOST_MS;
  }
}

class SoundWriter {
  #writer = null;
  #packer = new SoundPacker();
  #busyUntil = 0;
  #pace = PACE_MS;

  constructor(writer) {
    this.#writer = writer;
    this.isPacing = false;
  }

  get backlog() {
    return Math.max(0, this.#busyUntil - performance.now());
  }

  async write(item) {
    const from = performance.now() + this.backlog;
    this.#busyUntil = from + item.span / FILL_RATE;
    const chunks = this.#packer.pack(item);
    await Promise.all(chunks.map((chunk) => this.#writer.write(chunk)));
  }

  async pace() {
    if (this.backlog <= this.#pace) return;
    const asked = performance.now();
    this.isPacing = true;
    await delay(PACE_WAIT_MS);
    this.isPacing = false;
    const part = (performance.now() - asked) * PACE_PART;
    this.#pace = Math.max(PACE_MS, Math.min(part, MAX_PACE_MS));
  }
}

const notTaken = () => {
  const text = 'The sound of the recording is not taken';
  return codedError('recording.error.recorderFailed', text);
};

class SoundCopy {
  #reader = null;
  #writer = null;
  #clock = null;
  #isOver = false;
  #isReading = false;
  #isWriting = false;
  #pending = null;
  #onQuiet = ignore;
  #watch = null;
  #broken = Promise.withResolvers();
  #idle = 0;
  #quietTicks = 0;
  #isDue = false;
  #movedAt = 0;
  #written = 0;
  #seenAt = performance.now();
  #tickedAt = performance.now();
  #step = WATCH_TICK_MS;
  #until = 0;
  #tail = TAIL_MS;

  constructor(source, writer, last) {
    const { MediaStreamTrackProcessor } = globalThis;
    const options = { track: source, maxBufferSize: MAX_BUFFERS };
    const { readable } = new MediaStreamTrackProcessor(options);
    this.#reader = readable.getReader();
    this.#writer = writer;
    this.#clock = new SteadyClock(this.#seenAt, last);
    this.next = last.next;
    this.#moved();
    this.#watch = setInterval(() => this.#check(), WATCH_TICK_MS);
    this.done = Promise.race([this.#run(), this.#broken.promise]);
  }

  get lost() {
    return this.#clock.lost;
  }

  get last() {
    const { layout } = this.#clock;
    return { next: this.next, layout, isWhole: !this.#isOver };
  }

  abort() {
    this.#isOver = true;
    clearInterval(this.#watch);
    this.#cancel();
  }

  async finish(until) {
    const started = performance.now();
    clearInterval(this.#watch);
    this.#until = until;
    this.#clock.finish(until);
    this.#moved();
    const { promise, resolve } = Promise.withResolvers();
    const timer = setInterval(() => {
      const now = performance.now();
      const isQuiet = ++this.#quietTicks >= QUIET_TICKS;
      if (isQuiet && this.#isReading) this.#cancel();
      const isWaiting = isQuiet && !this.#writer.isPacing;
      const isStuck = isWaiting && now - this.#movedAt >= STUCK_MS;
      if (!isStuck && now - started < FINISH_MS) return;
      this.abort();
      resolve();
    }, FINISH_TICK_MS);
    this.done.catch(ignore).then(resolve);
    await promise;
    clearInterval(timer);
    return this.#tail;
  }

  async settle(signal) {
    const from = performance.now();
    const isWritten = from - this.#written < SETTLED_MS;
    if (isWritten && this.#writer.backlog < TAIL_MS) return;
    while (this.#written < from && !this.#isOver) {
      const waited = performance.now() - from;
      if (waited >= SETTLE_MS && !this.#isWriting) break;
      if (waited >= FINISH_MS) throw notTaken();
      await delay(SETTLE_TICK_MS, signal);
    }
    await delay(Math.max(TAIL_MS, this.#writer.backlog), signal);
  }

  #cancel() {
    this.#reader.cancel().catch(ignore);
  }

  #check() {
    const now = performance.now();
    const step = now - this.#tickedAt;
    const isLate = step >= this.#step * LATE_TICKS;
    this.#tickedAt = now;
    this.#step = Math.max(step, WATCH_TICK_MS);
    if (isLate || this.#writer.isPacing) return;
    this.#idle += Math.min(step, now - this.#movedAt);
    if (!this.#isWriting) {
      if (this.#idle >= WATCH_QUIET_MS) this.#onQuiet(null);
      return;
    }
    if (this.#idle < WATCH_WRITE_MS) return;
    if (!this.#isDue) {
      this.#isDue = true;
      return;
    }
    this.abort();
    this.#broken.reject(notTaken());
  }

  #moved() {
    this.#idle = 0;
    this.#quietTicks = 0;
    this.#isDue = false;
    this.#movedAt = performance.now();
  }

  async #read() {
    this.#isReading = true;
    const { done, value } = await this.#reader.read();
    this.#isReading = false;
    this.#seenAt = performance.now();
    this.#moved();
    if (!done) return readChunk(value);
    if (this.#isOver || this.#clock.isEnding) return null;
    throw codedError(
      'recording.error.recorderFailed',
      'The sound of the recording has ended',
    );
  }

  async #take() {
    const { promise, resolve } = Promise.withResolvers();
    this.#onQuiet = resolve;
    this.#pending ??= this.#read().then((chunk) => ({ chunk }));
    const taken = await Promise.race([this.#pending, promise]);
    if (!taken) return this.#clock.quiet(performance.now() - this.#seenAt);
    this.#pending = null;
    return taken.chunk ? this.#clock.push(taken.chunk) : null;
  }

  async #run() {
    const clock = this.#clock;
    try {
      while (!clock.isFinished) {
        const items = await this.#take();
        if (this.#isOver) return;
        if (!items) break;
        await this.#write(items);
        if (this.#isOver) return;
        if (!clock.isHolding) this.#written = clock.latest;
      }
      const late = Math.min(performance.now() - this.#until, STUCK_MS);
      this.#tail = Math.max(TAIL_MS, late, this.#writer.backlog);
      await this.#write(clock.end(this.#tail));
    } finally {
      clearInterval(this.#watch);
      this.#cancel();
    }
  }

  async #write(items) {
    this.#isWriting = true;
    for (const item of eachOf(items)) {
      if (this.#isOver) return;
      await this.#writer.pace();
      this.#moved();
      if (this.#isOver) return;
      this.next = item.time + item.span;
      await this.#writer.write(item);
      this.#moved();
    }
    this.#isWriting = false;
  }
}

const fillSound = (source, onError) => {
  const { MediaStreamTrackProcessor, MediaStreamTrackGenerator } = globalThis;
  if (!MediaStreamTrackProcessor || !MediaStreamTrackGenerator) {
    const none = { start: ignore, settle: ignore, forget: ignore };
    Object.assign(none, { finish: ignore, stop: ignore });
    return { track: source, lost: 0, hasSound: true, ...none };
  }
  const track = new MediaStreamTrackGenerator({ kind: 'audio' });
  const writer = new SoundWriter(track.writable.getWriter());
  let copy = null;
  let last = BEGINNING;
  let isDrained = true;
  let endedAt = 0;
  let lost = 0;
  const end = () => {
    if (!copy) return;
    ({ last } = copy);
    lost += copy.lost;
    copy = null;
  };
  const stop = () => {
    copy?.abort();
    end();
    track.stop();
  };
  const start = () => {
    const { next } = last;
    const moved = next === null ? null : next + performance.now() - endedAt;
    const started = new SoundCopy(source, writer, { ...last, next: moved });
    copy = started;
    isDrained = false;
    started.done.catch((error) => {
      if (copy !== started) return;
      end();
      onError(error);
    });
  };
  const forget = () => {
    last = BEGINNING;
  };
  const settle = async (signal) => copy?.settle(signal);
  const finish = async (until) => {
    if (isDrained) return;
    isDrained = true;
    const tail = await copy?.finish(until);
    end();
    const wait = Math.max(tail ?? TAIL_MS, writer.backlog);
    await delay(Math.ceil(Math.min(wait, MAX_TAIL_MS)));
    endedAt = performance.now();
  };
  return {
    track,
    get lost() {
      return lost + (copy?.lost ?? 0);
    },
    get hasSound() {
      return (copy ?? last).next !== null;
    },
    start,
    settle,
    finish,
    forget,
    stop,
  };
};

export { LostSound, SoundWriter, fillSound };
