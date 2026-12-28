'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');

const load = () => import('../application/static/recording-sound-fill.js');
const loadClock = () => import('../application/static/steady-sound.js');

const SPAN = 10;
const TAIL = 80;
const HOUR = 3600000;
const WANDER_MS = 5000;
const layout = { sampleRate: 48000, numberOfFrames: 480, numberOfChannels: 1 };

const chunksOf = (count, from = 0) =>
  Array.from({ length: count }, (item, i) => from + i * SPAN);

const clockOf = async (at = 0, next = null) => {
  const { SteadyClock, eachOf } = await loadClock();
  class EachClock extends SteadyClock {
    push(chunk) {
      return [...eachOf(super.push(chunk))];
    }

    end() {
      return [...eachOf(super.end())];
    }
  }
  const clock = new EachClock(at, { next, layout: null, isWhole: true });
  const pass = (times) =>
    times.flatMap((time) =>
      clock.push({ time, span: SPAN, layout, planes: time }),
    );
  return { clock, pass };
};

const isSilent = ({ planes }) => planes === null;
const heard = (items) => items.filter((item) => !isSilent(item));
const endOf = ({ time, extra }) => time + (480 + extra) / 48;

const assertEven = (items, before = items[0].time) => {
  let next = before;
  for (const item of items) {
    assert.ok(Math.abs(item.time - next) < 0.001, `${item.time} for ${next}`);
    next = endOf(item);
  }
};

const randomOf = (seed = 1) => {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
};

const capture = (options) => {
  const { ppm = 0, length, batch = SPAN, jitter = 0 } = options;
  const { stall = 0, isBurst = false, wander = 0 } = options;
  const random = randomOf();
  const from = length / 2;
  const chunks = [];
  for (let i = 0; ; i++) {
    const real = i * SPAN * (1 - ppm / 1000000);
    if (real >= length) return chunks;
    const isStalled = real >= from && real < from + stall;
    if (isStalled && !isBurst) continue;
    const ready = isStalled ? from + stall : real;
    const sent = Math.floor(ready / batch) * batch + batch;
    const shift = wander * Math.sin(real / WANDER_MS);
    const time = sent + shift + random() * jitter;
    chunks.push({ time, span: SPAN, layout, planes: real });
  }
};

const replay = async (options) => {
  const { clock } = await clockOf();
  const chunks = capture(options);
  const result = { sent: chunks.length, kept: 0, silent: 0, furthest: 0 };
  const stretches = { count: 0, turns: 0 };
  let direction = 0;
  let next = 0;
  for (const chunk of chunks) {
    for (const item of clock.push(chunk)) {
      assert.ok(Math.abs(item.time - next) < 0.001, `${item.time}, ${next}`);
      next = endOf(item);
      if (item.extra) {
        stretches.count++;
        if (direction && direction !== item.extra) stretches.turns++;
        direction = item.extra;
      }
      if (isSilent(item)) {
        result.silent += SPAN;
        continue;
      }
      result.kept++;
      const away = Math.abs(item.time - item.planes);
      result.furthest = Math.max(result.furthest, away);
    }
  }
  return { ...result, stretches, lost: clock.lost };
};

const DEVICES = [
  { batch: 10, jitter: 0 },
  { batch: 10, jitter: 20 },
  { batch: 50, jitter: 0 },
  { batch: 50, jitter: 20 },
  { batch: 10, jitter: 20, wander: 4 },
  { batch: 50, jitter: 20, wander: 4 },
];

for (const ppm of [100, -100, 500, -500]) {
  test(`a device ${ppm} ppm off keeps all sound for 2 hours`, async () => {
    for (const device of DEVICES) {
      const result = await replay({ ppm, length: 2 * HOUR, ...device });
      assert.equal(result.kept, result.sent);
      assert.equal(result.silent, 0);
      assert.equal(result.lost, 0);
      assert.ok(result.furthest < 20, `${result.furthest} ms away`);
      const { count, turns } = result.stretches;
      const drift = (Math.abs(ppm) * 2 * HOUR * 48) / 1000000;
      assert.ok(Math.abs(count - drift) <= 20 * 48, `${count}, ${drift}`);
      assert.ok(turns < (2 * HOUR) / 60000, `${turns} turns`);
    }
  });
}

for (const stall of [50, 500, 5000]) {
  test(`a stall of ${stall} ms becomes silence of its length`, async () => {
    for (const ppm of [500, -500]) {
      for (const device of DEVICES) {
        const options = { ppm, length: HOUR / 6, stall, ...device };
        const result = await replay(options);
        assert.equal(result.kept, result.sent);
        const wrong = Math.abs(result.silent - stall);
        assert.ok(wrong <= (stall === 50 ? 50 : 40), `${result.silent} ms`);
        assert.ok(result.furthest <= 40, `${result.furthest} ms away`);
      }
    }
  });

  test(`sound that comes ${stall} ms late in a burst stays`, async () => {
    for (const device of DEVICES) {
      const options = { ppm: 500, length: HOUR / 6, stall, isBurst: true };
      const result = await replay({ ...options, ...device });
      assert.equal(result.kept, result.sent);
      assert.equal(result.silent, 0);
      assert.ok(result.furthest <= 40, `${result.furthest} ms away`);
    }
  });
}

test('a hole gets silence of its length at its place', async () => {
  const { clock, pass } = await clockOf();
  const items = pass([...chunksOf(100), ...chunksOf(100, 1700)]);
  const silence = items.filter(isSilent);
  assert.equal(silence.length, 70);
  assert.equal(items.findIndex(isSilent), 100);
  assert.equal(items.length, 270);
  assert.equal(clock.lost, 700);
  assertEven(items);
});

test('a second hole right after a hole gets its own silence', async () => {
  const { clock, pass } = await clockOf();
  const times = [...chunksOf(100), 1500, 1510, 1520, ...chunksOf(100, 1700)];
  const items = pass(times);
  assert.equal(clock.lost, 500 + 170);
  for (const { time, planes } of heard(items)) assert.equal(time, planes);
});

test('sound dropped after silence is counted and bounded', async () => {
  const { clock, pass } = await clockOf();
  const slow = Array.from({ length: 200 }, (item, i) => 2000 + i * 5);
  const times = [...chunksOf(100), ...slow, ...chunksOf(200, 3000)];
  const items = pass(times);
  const silent = items.filter(isSilent).length;
  const dropped = times.length - heard(items).length;
  assert.ok(silent > 0);
  assert.ok(dropped > 0 && dropped <= silent, `${dropped} of ${silent}`);
  assert.ok(Math.abs(clock.lost - (silent + dropped) * SPAN) <= SPAN);
  assertEven(items);
});

test('sound that starts late keeps its place', async () => {
  const { clock, pass } = await clockOf(1000);
  const items = pass(chunksOf(100, 1500));
  assert.equal(items.filter(isSilent).length, 50);
  assert.equal(items[0].time, 1000);
  assert.equal(clock.lost, 0);
  pass(chunksOf(100, 3000));
  assert.equal(clock.lost, 500);
});

test('a wait at the end of a pause is not lost sound', async () => {
  const { clock, pass } = await clockOf(5000, 4100);
  const items = pass(chunksOf(100, 5000));
  assert.equal(items.filter(isSilent).length, 90);
  assert.equal(clock.lost, 0);
});

test('a burst right after the start is written whole', async () => {
  const { clock, pass } = await clockOf(1000);
  const burst = Array.from({ length: 30 }, (item, i) => 1300 + i / 10);
  const items = pass([...burst, ...chunksOf(100, 1300)]);
  assert.equal(items.length, 130);
  assert.equal(items.filter(isSilent).length, 0);
  assert.equal(items[0].time, 1000);
  assert.equal(clock.lost, 0);
});

test('chunks on a clock of their own are taken as they come', async () => {
  const { clock, pass } = await clockOf(1000);
  const items = pass(chunksOf(100, 9000000));
  assert.equal(items.length, 100);
  assert.equal(items[0].time, 9000000);
  assert.equal(clock.lost, 0);
});

test('chunks with uneven times leave on an even clock', async () => {
  const { pass } = await clockOf();
  const uneven = [0, -0.6, 2, 20, 19.4, 40, 40, 40, 62, 61.5];
  const times = [...uneven];
  for (let i = 10; i < 500; i++) times.push(i * SPAN + uneven[i % 10] / 5);
  const items = pass(times);
  assert.equal(items.length, 500);
  assertEven(items);
});

test('a pause moves the clock by its length only', async () => {
  const { clock, pass } = await clockOf();
  const before = pass(chunksOf(100));
  clock.finish(1000);
  assert.ok(clock.isFinished);
  const tail = clock.end();
  assert.ok(tail.length === 8 && tail.every(isSilent));
  const next = endOf(tail.at(-1));
  const later = await clockOf(5085, next + 4000);
  const after = later.pass(chunksOf(100, 5088));
  assert.equal(after.length, 100);
  assert.equal(after[0].time, next + 4000);
  assertEven([...before, ...tail]);
  assertEven(after);
  assert.equal(clock.lost + later.clock.lost, 0);
});

test('the end writes held sound and the silence before it', async () => {
  const { clock, pass } = await clockOf();
  const items = pass([...chunksOf(100), 1500, 1510]);
  assert.equal(items.length, 100);
  clock.finish(1600);
  items.push(...clock.end());
  assert.equal(heard(items).length, 102);
  assert.equal(endOf(items.at(-1)), 1600 + TAIL);
  assertEven(items);
});

test('sound after the end is not written', async () => {
  const { clock, pass } = await clockOf();
  const items = pass(chunksOf(100));
  clock.finish(1300);
  items.push(...pass(chunksOf(100, 1500)), ...clock.end());
  assert.equal(heard(items).length, 100);
  assert.equal(endOf(items.at(-1)), 1300 + TAIL);
});

test('a hole of hours is filled whole and takes one place', async () => {
  const { SteadyClock } = await loadClock();
  const clock = new SteadyClock(0);
  const chunks = [...chunksOf(100), ...chunksOf(100, 3 * HOUR)];
  const items = chunks.flatMap((time) =>
    clock.push({ time, span: SPAN, layout, planes: time }),
  );
  const silence = items.filter(isSilent);
  assert.equal(silence.length, 1);
  assert.equal(silence[0].repeat * SPAN, 3 * HOUR - 1000);
  assert.equal(items.at(-1).time, 3 * HOUR + 990);
});

const watchOf = async () => {
  const { LostSound } = await load();
  return new LostSound();
};

test('lost sound is reported while it is lost and not later', async () => {
  const lost = await watchOf();
  const seen = [];
  let lag = 0;
  for (let time = 0; time <= 30000; time += 500) {
    if (time > 5000 && time <= 6000) lag += 500;
    if (lost.check(time, lag, 0)) seen.push(time);
  }
  assert.equal(seen[0], 5500);
  assert.ok(seen.at(-1) >= 15000 && seen.at(-1) <= 16500, `${seen.at(-1)}`);
});

test('a slow clock and a pause are not lost sound', async () => {
  const lost = await watchOf();
  for (let time = 0; time < 3600000; time += 500) {
    assert.equal(lost.check(time, time * 0.0002, 0), false);
  }
  lost.skip();
  assert.equal(lost.check(3600000, 90000, 0), false);
});

test('a report of lost sound outlives a pause', async () => {
  const lost = await watchOf();
  lost.check(0, 0, 0);
  assert.ok(lost.check(1000, 900, 0));
  lost.skip();
  assert.ok(lost.check(1500, 70000, 0));
  assert.ok(!lost.check(12000, 70000, 0));
});

test('lost sound during a pause is reported after it', async () => {
  const lost = await watchOf();
  assert.equal(lost.check(0, 70000, 0), false);
  lost.skip();
  assert.equal(lost.check(500, 90000, 200), false);
  assert.equal(lost.check(1000, 90000, 300), true);
  assert.equal(lost.check(12000, 90000, 300), false);
});

test('the wait for the first sound is not lost sound', async () => {
  const early = await watchOf();
  assert.equal(early.check(0, 0, 0, false), false);
  assert.equal(early.check(1500, 1500, 0, false), false);
  assert.equal(early.check(2000, 1700, 0, true), false);
  assert.equal(early.check(2500, 1700, 0, true), false);
  assert.equal(early.check(3000, 2000, 0, true), true);
  const never = await watchOf();
  assert.equal(never.check(1500, 1500, 0, false), false);
  assert.equal(never.check(2000, 2000, 0, false), false);
  assert.equal(never.check(2500, 2500, 0, false), true);
});

test('without access to samples the track is recorded as it is', async () => {
  const { fillSound } = await load();
  const track = {};
  const sound = fillSound(track, assert.fail);
  assert.equal(sound.track, track);
  sound.stop();
});

class FakeAudioData {
  constructor(fields) {
    Object.assign(this, fields);
  }
}

const installTracks = (t, sources, write) => {
  const state = { cancelled: 0, stopped: 0 };
  globalThis.AudioData = FakeAudioData;
  globalThis.MediaStreamTrackProcessor = class {
    constructor() {
      const chunks = sources.shift() ?? [];
      this.readable = new ReadableStream({
        start: (controller) => {
          for (const chunk of chunks) controller.enqueue(chunk);
        },
        cancel: () => void state.cancelled++,
      });
    }
  };
  globalThis.MediaStreamTrackGenerator = class {
    constructor() {
      this.writable = new WritableStream({ write });
      this.stop = () => void state.stopped++;
    }
  };
  t.after(() => {
    delete globalThis.AudioData;
    delete globalThis.MediaStreamTrackProcessor;
    delete globalThis.MediaStreamTrackGenerator;
  });
  return state;
};

const stopTime = (t, at = 0) => {
  const now = { at };
  t.mock.method(performance, 'now', () => now.at);
  return now;
};

const closed = [];

const chunkOf = (time, fields = {}) => ({
  timestamp: time * 1000,
  sampleRate: 48000,
  numberOfFrames: 480,
  numberOfChannels: 2,
  copyTo: (plane, { planeIndex }) => plane.fill(planeIndex + 1),
  close: () => void closed.push(time),
  ...fields,
});

const timesOf = (written) => written.map(({ timestamp }) => timestamp / 1000);

test('silence is written before the sound that follows a hole', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const times = [0, 10, ...chunksOf(25, 70)];
  const chunks = times.map((time) => chunkOf(time));
  const state = installTracks(t, [chunks], (chunk) => void written.push(chunk));
  const now = stopTime(t);
  closed.length = 0;
  const sound = fillSound({}, assert.fail);
  sound.start();
  now.at = 320;
  await sound.finish(now.at);
  assert.deepEqual(timesOf(written), chunksOf(40));
  assert.deepEqual(closed, times);
  const silent = written.filter(({ data }) => data[0] === 0);
  const [{ data: first }] = written;
  assert.deepEqual([first[0], first[479], first[480]], [1, 1, 2]);
  assert.equal(silent.length, 5 + 8);
  assert.equal(sound.lost, 50);
  for (const { data, numberOfChannels } of silent) {
    assert.equal(numberOfChannels, 2);
    assert.deepEqual(data, new Float32Array(960));
  }
  sound.stop();
  assert.deepEqual(state, { cancelled: 1, stopped: 1 });
});

test('a pause writes all sound before it and none after it', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const first = chunksOf(80).map((time) => chunkOf(time));
  const second = chunksOf(20, 5080).map((time) => chunkOf(time));
  installTracks(t, [first, second], (chunk) => void written.push(chunk));
  const now = stopTime(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  now.at = 500;
  const paused = sound.finish(now.at);
  now.at = 580;
  await paused;
  assert.deepEqual(timesOf(written), chunksOf(58));
  now.at = 5080;
  sound.start();
  now.at = 5180;
  await sound.finish(now.at);
  assert.deepEqual(timesOf(written.slice(58)), chunksOf(18, 5080));
  sound.stop();
});

test('a chunk that cannot be read is closed and reported', async (t) => {
  const { fillSound } = await load();
  const failed = Promise.withResolvers();
  const copyTo = () => {
    throw new Error('unreadable');
  };
  const chunks = [chunkOf(0, { copyTo })];
  const state = installTracks(t, [chunks], () => undefined);
  closed.length = 0;
  const sound = fillSound({}, failed.resolve);
  sound.start();
  const error = await failed.promise;
  assert.equal(error.message, 'unreadable');
  assert.deepEqual(closed, [0]);
  sound.stop();
  assert.equal(state.stopped, 1);
});

test('a failure of the copy is reported and stops it', async (t) => {
  const { fillSound } = await load();
  const failed = Promise.withResolvers();
  const state = installTracks(t, [[chunkOf(0)]], () => {
    throw new Error('broken');
  });
  const sound = fillSound({}, failed.resolve);
  sound.start();
  const error = await failed.promise;
  assert.equal(error.message, 'broken');
  assert.equal(state.stopped, 0);
  await sound.finish(performance.now());
  sound.stop();
  assert.equal(state.stopped, 1);
});

const openTracks = (t, write, stop = () => undefined) => {
  const state = { sources: [] };
  globalThis.AudioData = FakeAudioData;
  globalThis.MediaStreamTrackProcessor = class {
    constructor() {
      const start = (source) => void state.sources.push(source);
      this.readable = new ReadableStream({ start });
    }
  };
  globalThis.MediaStreamTrackGenerator = class {
    constructor() {
      this.writable = new WritableStream({ write });
      this.stop = stop;
    }
  };
  t.after(() => {
    delete globalThis.AudioData;
    delete globalThis.MediaStreamTrackProcessor;
    delete globalThis.MediaStreamTrackGenerator;
  });
  const send = (times, fields) => {
    const source = state.sources.at(-1);
    for (const time of times) source.enqueue(chunkOf(time, fields));
  };
  return { state, send };
};

const spanOf = ({ numberOfFrames }) => numberOfFrames / 48;

const endedIn = (written) =>
  written.at(-1).timestamp / 1000 + spanOf(written.at(-1));

const settle = () => new Promise((resolve) => void setImmediate(resolve));

const stopTimers = (t) => {
  const now = stopTime(t);
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const pass = async (ms, step = 125) => {
    for (let spent = 0; spent < ms; spent += step) {
      now.at += step;
      t.mock.timers.tick(step);
      await settle();
    }
  };
  const slow = async (ms) => {
    now.at += ms;
    t.mock.timers.tick(1000);
    await settle();
  };
  return { now, pass, slow };
};

const endOfSound = async ({ now, pass }, sound, ms, step = 5) => {
  const from = now.at;
  let endedAt = null;
  const finished = sound.finish(from).then(() => {
    endedAt = now.at;
  });
  await pass(ms, step);
  assert.notEqual(endedAt, null, `not finished in ${ms} ms`);
  await finished;
  return endedAt - from;
};

test('an end without sound and a stuck writer are bounded', async (t) => {
  const { fillSound } = await load();
  const { promise: stuck } = Promise.withResolvers();
  const { send } = openTracks(t, () => stuck);
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  const quiet = await endOfSound(time, sound, 1000);
  assert.ok(quiet >= 330 && quiet <= 510, `${quiet} ms`);
  sound.start();
  send(chunksOf(2, time.now.at));
  await settle();
  const blocked = await endOfSound(time, sound, 3000);
  assert.ok(blocked >= 2080 && blocked <= 2210, `${blocked} ms`);
  sound.stop();
});

test('an end is bounded while a slow writer still goes on', async (t) => {
  const { fillSound } = await load();
  const slow = () => new Promise((resolve) => void setTimeout(resolve, 1000));
  const { send } = openTracks(t, slow);
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(100));
  time.now.at = 1000;
  await settle();
  const waited = await endOfSound(time, sound, 32000, 25);
  assert.ok(waited >= 30080 && waited <= 30250, `${waited} ms`);
  sound.stop();
});

test('two aborted ends in a row lose no place', async (t) => {
  const { fillSound } = await load();
  const written = [];
  let gate = Promise.withResolvers();
  const { send } = openTracks(t, async (chunk) => {
    written.push(chunk);
    await gate?.promise;
  });
  const time = stopTimers(t);
  const { now } = time;
  const sound = fillSound({}, assert.fail);
  let paused = 0;
  for (let i = 0; i < 2; i++) {
    sound.start();
    send(chunksOf(50, now.at));
    now.at += 500;
    await settle();
    await endOfSound(time, sound, 2500);
    now.at += 5000;
  }
  const { at } = now;
  sound.start();
  gate.resolve();
  gate = null;
  send(chunksOf(50, at));
  await settle();
  now.at += 500;
  const finished = sound.finish(now.at);
  send(chunksOf(5, now.at));
  await time.pass(500, 5);
  await finished;
  const times = timesOf(written);
  for (let i = 1; i < times.length; i++) {
    paused += Math.max(0, times[i] - times[i - 1] - SPAN);
  }
  assert.ok(paused > 10000 && paused < 11000, `${paused} ms`);
  const last = written.filter(({ data }) => data[0] !== 0).at(-1);
  const away = last.timestamp / 1000 - at - 490;
  assert.ok(Math.abs(away) < 40, `${away} ms`);
  sound.stop();
});

test('a hole up to the end is waited for too', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(10));
  time.now.at = 100;
  await settle();
  for (const last of [[], chunksOf(5, 80100)]) {
    time.now.at += 40000;
    send(last);
    await settle();
    const waited = await endOfSound(time, sound, 4000);
    assert.ok(waited >= 2000 && waited <= 2500, `${waited} ms`);
    time.now.at = 40150;
    sound.start();
  }
  sound.stop();
});

test('a failure leaves the encoder time for the sound before it', async (t) => {
  const { fillSound } = await load();
  let isStopped = false;
  const { state, send } = openTracks(
    t,
    () => undefined,
    () => {
      isStopped = true;
    },
  );
  const time = stopTimers(t);
  const failed = Promise.withResolvers();
  const sound = fillSound({}, failed.resolve);
  sound.start();
  send(chunksOf(10));
  await settle();
  state.sources[0].error(new Error('broken'));
  await failed.promise;
  assert.equal(isStopped, false);
  const waited = await endOfSound(time, sound, 200);
  assert.ok(waited >= 80 && waited <= 90, `${waited} ms`);
  sound.stop();
  assert.equal(isStopped, true);
});

test('a start without any sound becomes silence', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(10));
  time.now.at = 100;
  await settle();
  await endOfSound(time, sound, 1000);
  time.now.at += 5000;
  const { at } = time.now;
  const before = written.length;
  sound.start();
  time.now.at += 1000;
  await endOfSound(time, sound, 1000);
  const silence = written.slice(before);
  assert.ok(silence.every(({ data }) => data[0] === 0));
  const length = timesOf(silence).at(-1) + SPAN - at;
  assert.ok(length >= 1000 && length <= 1400, `${length} ms`);
  sound.stop();
});

test('an aborted pause leaves its rest to the next start', async (t) => {
  const { fillSound } = await load();
  const written = [];
  let gate = null;
  const { send } = openTracks(t, async (chunk) => {
    written.push(chunk);
    await gate?.promise;
  });
  const { now, pass } = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(50));
  now.at = 500;
  await settle();
  gate = Promise.withResolvers();
  send(chunksOf(50, 500));
  now.at = 1000;
  let pausedAt = 0;
  const paused = sound.finish(1000).then(() => {
    pausedAt = now.at;
  });
  await pass(2250);
  await paused;
  now.at += 5000;
  const { at } = now;
  sound.start();
  send(chunksOf(50, at));
  gate.resolve();
  gate = null;
  await settle();
  now.at += 500;
  const stopped = sound.finish(now.at);
  await pass(500);
  await stopped;
  const times = timesOf(written);
  const jump = times.findIndex((time, i) => times[i + 1] - time > 11);
  const gap = times[jump + 1] - times[jump] - SPAN;
  assert.ok(Math.abs(gap - (at - pausedAt)) < 0.01, `${gap} ms`);
  const steps = times.slice(1).map((time, i) => time - times[i]);
  const uneven = steps.filter((step) => Math.abs(step - SPAN) > 0.01);
  assert.equal(uneven.length, 1);
  const last = written.filter(({ data }) => data[0] !== 0).at(-1);
  assert.ok(Math.abs(last.timestamp / 1000 - at - 490) < 40);
  assert.ok(sound.lost >= 1500, `${sound.lost} ms`);
  sound.stop();
});

test('a slow writer that goes on loses nothing at a stop', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, async (chunk) => {
    const isSound = chunk.data[0] !== 0;
    if (isSound) await new Promise((resolve) => void setTimeout(resolve, 500));
    written.push(chunk);
  });
  const { now, pass } = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(20));
  now.at = 200;
  await settle();
  const stopped = sound.finish(200);
  await pass(20000);
  await stopped;
  assert.equal(written.filter(({ data }) => data[0] !== 0).length, 20);
  sound.stop();
});

test('sound behind a hole that is still being filled stays', async (t) => {
  const { fillSound } = await load();
  const written = [];
  let isSlow = false;
  const { send } = openTracks(t, async (chunk) => {
    isSlow &&= chunk.data[0] === 0;
    if (isSlow) await new Promise((resolve) => void setTimeout(resolve, 60));
    written.push(chunk);
  });
  const { now, pass } = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(10));
  await settle();
  isSlow = true;
  send(chunksOf(100, 1100));
  now.at = 2100;
  const stopped = sound.finish(2100);
  await pass(15000);
  await stopped;
  assert.equal(written.filter(({ data }) => data[0] !== 0).length, 110);
  sound.stop();
});

test('a stop that took long waits as long for the encoder', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const { now, pass } = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(50));
  now.at = 1200;
  let endedAt = 0;
  const stopped = sound.finish(500).then(() => {
    endedAt = now.at;
  });
  await pass(2000, 5);
  await stopped;
  assert.ok(endedAt >= 1900 && endedAt < 2000, `${endedAt} ms`);
  const last = written.at(-1).timestamp / 1000 + SPAN;
  assert.equal(last, 1200);
  sound.stop();
});

test('a stop after a long silence waits for the encoder', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const { now, pass } = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(7));
  send(chunksOf(40, 40070));
  now.at = 40433;
  await settle();
  let endedAt = 0;
  const stopped = sound.finish(40433).then(() => {
    endedAt = now.at;
  });
  send(chunksOf(5, 40470));
  await pass(4000, 5);
  await stopped;
  const waited = endedAt - 40433;
  assert.ok(waited >= 2000 && waited < 3500, `${waited} ms`);
  const last = written.at(-1).timestamp / 1000 + SPAN;
  assert.ok(last >= 40433 + TAIL && last <= endedAt + SPAN, `${last} ms`);
  sound.stop();
});

test('silence is written while no sound comes', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  const { now } = time;
  const sound = fillSound({}, assert.fail);
  sound.start();
  await time.pass(1000);
  send(chunksOf(100));
  await settle();
  for (let i = 0; i < 10; i++) {
    await time.pass(60000, 500);
    const behind = now.at - endedIn(written);
    assert.ok(behind <= 6500, `${behind} ms behind`);
  }
  const { at } = now;
  send(chunksOf(100, at));
  now.at += 1000;
  await settle();
  await endOfSound(time, sound, 2500);
  const times = timesOf(written);
  const steps = times.slice(1).map((next, i) => next - times[i]);
  assert.ok(steps.every((step) => Math.abs(step - SPAN) < 0.01));
  const back = written.filter(({ data }) => data[0] !== 0);
  assert.equal(back.length, 200);
  assert.ok(Math.abs(back[100].timestamp / 1000 - at) < 40);
  assert.ok(Math.abs(sound.lost - (at - 1000)) < 40, `${sound.lost} ms`);
  sound.stop();
});

test('a recording without any sound still gets silence', async (t) => {
  const { fillSound } = await load();
  const written = [];
  openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  await time.pass(20000, 500);
  assert.ok(endedIn(written) >= 13500, `${endedIn(written)} ms`);
  assert.equal(written[0].timestamp, 0);
  sound.stop();
});

test('silence after a freeze is written at a bounded pace', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  const { now } = time;
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(100));
  await time.pass(1000);
  const from = now.at;
  now.at += 4 * 60000;
  send(chunksOf(100, now.at));
  const { at } = now;
  let last = endedIn(written);
  while (endedIn(written) < at) {
    await time.pass(500);
    const ahead = endedIn(written) - last;
    assert.ok(ahead > 0 && ahead <= 25000, `${ahead} ms in a step`);
    last = endedIn(written);
  }
  assert.ok(now.at - at <= 13000, `${now.at - at} ms`);
  const back = written.filter(({ data }) => data[0] !== 0);
  assert.ok(Math.abs(back[100].timestamp / 1000 - at) < 40);
  assert.ok(Math.abs(sound.lost - (at - from)) < 40, `${sound.lost} ms`);
  sound.stop();
});

test('a writer that takes no sound fails the recording', async (t) => {
  const { fillSound } = await load();
  const { promise: stuck } = Promise.withResolvers();
  const { send } = openTracks(t, () => stuck);
  const time = stopTimers(t);
  const { now } = time;
  const errors = [];
  let failedAt = 0;
  const sound = fillSound({}, (error) => {
    errors.push(error.code);
    failedAt = now.at;
  });
  sound.start();
  send(chunksOf(10));
  await time.pass(30000, 500);
  assert.deepEqual(errors, ['recording.error.recorderFailed']);
  assert.ok(failedAt >= 10000 && failedAt <= 12000, `${failedAt} ms`);
  await endOfSound(time, sound, 1500);
  sound.stop();
});

test('a writer that stops taking silence fails the recording', async (t) => {
  const { fillSound } = await load();
  const { promise: stuck } = Promise.withResolvers();
  const { send } = openTracks(t, ({ data }) => (data[0] ? undefined : stuck));
  const time = stopTimers(t);
  const errors = [];
  const sound = fillSound({}, ({ code }) => void errors.push(code));
  sound.start();
  send(chunksOf(10));
  await time.pass(4000, 500);
  assert.deepEqual(errors, []);
  await time.pass(15000, 500);
  assert.deepEqual(errors, ['recording.error.recorderFailed']);
  sound.stop();
});

test('a write that began before a freeze does not fail', async (t) => {
  const { fillSound } = await load();
  let isSlow = true;
  const written = [];
  const { send } = openTracks(t, async (chunk) => {
    const wait = isSlow ? 5000 : 0;
    isSlow = false;
    if (wait) await new Promise((resolve) => void setTimeout(resolve, wait));
    written.push(chunk);
  });
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(3));
  await time.pass(1500, 500);
  time.now.at += 60000;
  await time.pass(3000, 500);
  assert.equal(written.length, 0);
  await time.pass(1000, 500);
  assert.equal(written.length, 3);
  sound.stop();
});

test('sound that waits behind a busy page is not silence', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  const { now } = time;
  const sound = fillSound({}, assert.fail);
  sound.start();
  await time.pass(1000);
  send(chunksOf(100));
  await time.pass(4000);
  now.at += 8000;
  t.mock.timers.tick(1000);
  await settle();
  send(chunksOf(800, 5000));
  await settle();
  send(chunksOf(50, 13000));
  now.at += 500;
  await settle();
  const heardIn = written.filter(({ data }) => data[0] !== 0);
  assert.equal(heardIn.length, 950);
  sound.stop();
});

test('silence follows the clock of the sound', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const time = stopTimers(t);
  time.now.at = 900000;
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(100, 5000));
  await time.pass(12000, 500);
  const silent = written.filter(({ data }) => data[0] === 0);
  const length = silent.length * SPAN;
  assert.ok(length >= 4000 && length <= 11000, `${length} ms`);
  sound.stop();
});

const LONG = { numberOfFrames: 4800 };
const LONG_SPAN = spanOf(LONG);

const longChunks = (length, from = 0) =>
  Array.from({ length: length / LONG_SPAN }, (_, i) => from + i * LONG_SPAN);

const PACES = [
  { every: 1000, least: 10000, most: 12000 },
  { every: 60000, least: 60000, most: 180000 },
];

for (const { every, least, most } of PACES) {
  const name = `with a timer every ${every / 1000} s`;

  test(`silence is written ${name}`, async (t) => {
    const { fillSound } = await load();
    const written = [];
    const { send } = openTracks(t, (chunk) => void written.push(chunk));
    const time = stopTimers(t);
    const { now } = time;
    const sound = fillSound({}, assert.fail);
    sound.start();
    send(longChunks(1000), LONG);
    now.at += 1000;
    await settle();
    let behind = 0;
    for (let i = 0; i < 20; i++) {
      await time.slow(every);
      behind = Math.max(behind, now.at - endedIn(written));
    }
    assert.ok(behind <= 2 * every + 5500, `${behind} ms behind`);
    sound.stop();
  });

  test(`a stuck writer fails the recording ${name}`, async (t) => {
    const { fillSound } = await load();
    const { promise: stuck } = Promise.withResolvers();
    const { send } = openTracks(t, () => stuck);
    const time = stopTimers(t);
    const { now } = time;
    let failedAt = 0;
    const sound = fillSound({}, () => {
      failedAt ||= now.at;
    });
    sound.start();
    send(chunksOf(10));
    await settle();
    for (let i = 0; i < 30; i++) await time.slow(every);
    assert.ok(failedAt >= least && failedAt <= most, `${failedAt} ms`);
    sound.stop();
  });

  test(`sound that comes is only sound ${name}`, async (t) => {
    const { fillSound } = await load();
    const written = [];
    const { send } = openTracks(t, (chunk) => void written.push(chunk));
    const time = stopTimers(t);
    const { now } = time;
    const sound = fillSound({}, assert.fail);
    sound.start();
    for (let i = 0; i < 5; i++) {
      send(longChunks(every, now.at), LONG);
      await time.slow(every);
    }
    assert.equal(written.length, (5 * every) / LONG_SPAN);
    assert.ok(written.every(({ data }) => data[0] !== 0));
    sound.stop();
  });
}

for (const freeze of [10000, 59000]) {
  const name = `a stop of ${freeze / 1000} s between slow timers`;

  test(`${name} is no stuck writer`, async (t) => {
    const { fillSound } = await load();
    let write = Promise.resolve();
    const { send } = openTracks(t, () => write);
    const time = stopTimers(t);
    const sound = fillSound({}, assert.fail);
    sound.start();
    for (let i = 0; i < 3; i++) {
      send(longChunks(60000, time.now.at), LONG);
      await time.slow(60000);
    }
    for (const length of [60000 + freeze, 60000]) {
      const { promise, resolve } = Promise.withResolvers();
      const from = time.now.at;
      write = promise;
      send(longChunks(100, from), LONG);
      await settle();
      await time.slow(length);
      resolve();
      send(longChunks(length - 100, from + 100), LONG);
      await settle();
    }
    sound.stop();
  });
}

const settleOf = async (t, write = () => undefined) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => {
    written.push(chunk);
    return write();
  });
  const time = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  sound.start();
  send(chunksOf(100));
  time.now.at = 1000;
  await settle();
  const { signal } = new AbortController();
  const begin = () => {
    const from = time.now.at;
    const state = { waited: null, count: 0, error: null };
    const end = (error = null) => {
      state.waited = time.now.at - from;
      state.count = written.length;
      state.error = error;
    };
    sound.settle(signal).then(() => end(), end);
    return state;
  };
  return { written, send, time, sound, begin };
};

test('a range that ends in time waits for no sound', async (t) => {
  const { sound, begin } = await settleOf(t);
  const state = begin();
  await settle();
  assert.equal(state.waited, 0);
  sound.stop();
});

test('sound behind a busy page is written before a range ends', async (t) => {
  const { send, time, sound, begin } = await settleOf(t);
  time.now.at += 150;
  send(chunksOf(14, 1000));
  const state = begin();
  await time.pass(100, 5);
  assert.equal(state.waited, null);
  send(chunksOf(12, 1140));
  await time.pass(100, 5);
  assert.ok(state.waited >= 180 && state.waited <= 200, `${state.waited} ms`);
  assert.equal(state.count, 126);
  sound.stop();
});

test('silence of a long stop is written before a range ends', async (t) => {
  const { written, send, time, sound, begin } = await settleOf(t);
  time.now.at += 40000;
  send(chunksOf(30, 41000));
  const state = begin();
  await time.pass(5000, 25);
  assert.ok(state.waited >= 1000 && state.waited <= 4000, `${state.waited} ms`);
  assert.equal(state.count, 4130);
  assert.equal(written.length, state.count);
  sound.stop();
});

test('sound right behind a filled hole is written with it', async (t) => {
  const { written, send, time, sound, begin } = await settleOf(t);
  time.now.at += 15000;
  send(chunksOf(30, 16000));
  await time.pass(300, 5);
  send(chunksOf(30, 16300));
  await settle();
  const before = written.length;
  const state = begin();
  await settle();
  assert.equal(state.waited, null);
  await time.pass(2000, 5);
  assert.equal(state.error, null);
  assert.ok(state.waited >= 80 && state.waited <= 1100, `${state.waited} ms`);
  assert.ok(state.count >= before);
  sound.stop();
});

test('a range fails if its sound is not written in 30 s', async (t) => {
  const pause = { length: 0 };
  const wait = () =>
    new Promise((resolve) => {
      setTimeout(resolve, pause.length);
    });
  const write = () => (pause.length ? wait() : undefined);
  const { send, time, sound, begin } = await settleOf(t, write);
  pause.length = 1000;
  send(chunksOf(100, 1000));
  time.now.at += 1000;
  const state = begin();
  await time.pass(29500, 100);
  assert.equal(state.waited, null);
  await time.pass(1000, 100);
  assert.ok(state.waited >= 30000 && state.waited <= 30200);
  assert.equal(state.error?.code, 'recording.error.recorderFailed');
  sound.stop();
});

test('a range without any sound ends after half a second', async (t) => {
  const { time, sound, begin } = await settleOf(t);
  time.now.at += 5000;
  const state = begin();
  await time.pass(1000, 5);
  assert.ok(state.waited >= 500 && state.waited <= 600, `${state.waited} ms`);
  sound.stop();
});

test('a source that ends in a recording is a failure', async (t) => {
  const { fillSound } = await load();
  const { state, send } = openTracks(t, () => undefined);
  const failed = Promise.withResolvers();
  const sound = fillSound({}, failed.resolve);
  sound.start();
  send(chunksOf(10));
  await settle();
  state.sources[0].close();
  const late = setTimeout(failed.reject, 1000, new Error('no failure'));
  const error = await failed.promise;
  clearTimeout(late);
  assert.equal(error.code, 'recording.error.recorderFailed');
  sound.stop();
});

test('ten pauses add no drift and no silence', async (t) => {
  const { fillSound } = await load();
  const written = [];
  const { send } = openTracks(t, (chunk) => void written.push(chunk));
  const { now, pass } = stopTimers(t);
  const sound = fillSound({}, assert.fail);
  for (let i = 0; i < 10; i++) {
    const { at } = now;
    const before = written.length;
    sound.start();
    send(chunksOf(103, at + 4));
    now.at += 1027;
    await settle();
    const ended = sound.finish(now.at);
    send(chunksOf(5, at + 1034));
    await pass(100, 5);
    await ended;
    const part = written.slice(before);
    const frames = part.flatMap(({ data }) => Array.from(data.slice(0, 480)));
    const kept = frames.filter((value) => value !== 0).length;
    assert.ok(Math.abs(kept - 103 * 480) <= 103, `${kept} frames`);
    const away = part[0].timestamp / 1000 - at;
    assert.ok(Math.abs(away) <= 40, `${away} ms after ${i} pauses`);
    now.at += 3000 + i * 7;
  }
  assert.equal(sound.lost, 0);
  sound.stop();
});

test('a clock that is behind writes no sound of a pause', async () => {
  const { clock, pass } = await clockOf();
  const items = pass([...chunksOf(100), ...chunksOf(250, 1030)]);
  clock.finish(3530);
  items.push(...pass(chunksOf(20, 3530)), ...clock.end());
  assert.equal(heard(items).at(-1).planes, 3520);
  assert.ok(Math.abs(endOf(items.at(-1)) - 3530 - TAIL) <= SPAN);
});

const STEREO = { ...layout, numberOfChannels: 2 };
const waveAt = (frame, channel) => Math.sin(frame / 50 + channel);

const waveOf = (from, count) =>
  [0, 1].map((channel) =>
    Float32Array.from({ length: 480 }, (item, i) =>
      waveAt(from + (i * count) / 480, channel),
    ),
  );

const writtenBy = async (t, count, extras) => {
  const { SoundWriter } = await load();
  globalThis.AudioData = FakeAudioData;
  t.after(() => delete globalThis.AudioData);
  const written = [];
  const write = (chunk) => void written.push(chunk);
  const writer = new SoundWriter({ write });
  let frames = 0;
  for (let i = 0; i < count; i++) {
    const extra = extras[i % extras.length];
    const planes = waveOf(frames, 480 + extra);
    const item = { time: frames / 48, span: SPAN, layout: STEREO };
    await writer.write({ ...item, planes, extra });
    frames += 480 + extra;
  }
  return { written, frames };
};

for (const extras of [[1], [-1], [1, 0, -1, -1]]) {
  test(`chunks made longer by ${extras} leave in one size`, async (t) => {
    const { written, frames } = await writtenBy(t, 1000, extras);
    assert.equal(written.length, Math.floor(frames / 480));
    let worst = 0;
    for (const [i, chunk] of written.entries()) {
      assert.equal(chunk.numberOfFrames, 480);
      assert.equal(chunk.data.length, 960);
      assert.ok(Math.abs(chunk.timestamp - i * 10000) <= 1);
      for (let at = 0; at < 960; at++) {
        const channel = at < 480 ? 0 : 1;
        const expected = waveAt(i * 480 + (at % 480), channel);
        worst = Math.max(worst, Math.abs(chunk.data[at] - expected));
      }
    }
    assert.ok(worst < 0.03, `${worst}`);
  });
}
