'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { installLive } = require('./fakes.js');

const load = () => import('../application/static/live-sound.js');

const SPAN = 10;
const TICK = 20;
const BEHIND_MS = 240;
const DEVICES = [
  { batch: 10, jitter: 0 },
  { batch: 10, jitter: 20 },
  { batch: 50, jitter: 20 },
  { batch: 85, jitter: 0 },
  { batch: 85, jitter: 20 },
];

class FakeAudioData {
  constructor(fields) {
    Object.assign(this, fields);
  }
}

const randomOf = (seed = 1) => {
  let state = seed;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
};

const isIn = (time, [from, until]) => time >= from && time < until;

const soundOf = ({ batch, jitter, length, hole = [0, 0] }) => {
  const random = randomOf();
  const chunks = [];
  let late = 0;
  for (let i = 0; i * SPAN < length; i++) {
    const real = i * SPAN;
    const sent = Math.floor(real / batch) * batch + batch;
    const isNext = !chunks.length || chunks.at(-1).sent !== sent;
    if (isNext) late = random() * jitter;
    const at = sent + late;
    if (!isIn(real, hole)) chunks.push({ at, sent, stamp: at });
  }
  return chunks;
};

const liveOf = async (t) => {
  const { LiveSound } = await load();
  globalThis.AudioData = FakeAudioData;
  t.after(() => delete globalThis.AudioData);
  const state = { now: 0, written: [], pushed: 0, closed: 0 };
  const write = (chunk) => void state.written.push(chunk);
  const live = new LiveSound(write, () => state.now);
  const send = (stamp) => {
    const layout = { sampleRate: 48000, numberOfFrames: 480 };
    const close = () => void state.closed++;
    const copyTo = (plane) => plane.fill(1);
    const timestamp = stamp * 1000;
    state.pushed++;
    live.push({ ...layout, numberOfChannels: 2, timestamp, copyTo, close });
  };
  const run = (chunks, until, onTick = () => undefined) => {
    const coming = chunks.filter(({ at }) => at >= state.now);
    for (; state.now < until; state.now++) {
      while (coming.length && coming[0].at <= state.now) {
        send(coming.shift().stamp);
      }
      if (state.now % TICK) continue;
      live.tick();
      onTick();
    }
  };
  const silent = () => state.written.filter(({ data }) => data[0] === 0);
  const lengthOf = (chunks) => chunks.length * SPAN;
  const behind = () => state.now - lengthOf(state.written);
  return { live, state, send, run, silent, lengthOf, behind };
};

const assertEven = ({ written }) => {
  const times = written.map(({ timestamp }) => timestamp / 1000);
  for (let i = 1; i < times.length; i++) {
    const step = times[i] - times[i - 1];
    assert.ok(Math.abs(step - SPAN) <= 0.01, `${step} ms at ${times[i]}`);
  }
};

for (const device of DEVICES) {
  const name = `batches of ${device.batch} ms, ${device.jitter} ms late`;

  test(`live sound without holes gets no silence: ${name}`, async (t) => {
    const { state, run, silent } = await liveOf(t);
    run(soundOf({ ...device, length: 60000 }), 60000);
    assert.equal(silent().length, 0);
    assert.equal(state.closed, state.pushed);
    const missing = state.pushed - state.written.length;
    assert.ok(missing * SPAN <= device.batch, `${missing} chunks`);
    assertEven(state);
  });

  test(`a hole in live sound is filled at once: ${name}`, async (t) => {
    const { state, run, silent, lengthOf, behind } = await liveOf(t);
    const hole = [1000, 3000];
    const chunks = soundOf({ ...device, length: 5000, hole });
    let most = 0;
    run(chunks, 5000, () => {
      if (isIn(state.now, [500, 5000])) most = Math.max(most, behind());
    });
    assert.ok(most <= BEHIND_MS + 2 * device.batch, `${most} ms behind`);
    const wrong = Math.abs(lengthOf(silent()) - 2000);
    assert.ok(wrong <= Math.max(40, device.batch), `${wrong} ms`);
    assertEven(state);
  });
}

for (const parts of [1, 2, 3]) {
  test(`live sound late in ${parts} parts replaces no silence`, async (t) => {
    const { state, run, silent, lengthOf } = await liveOf(t);
    const chunks = [];
    const step = 900 / parts;
    for (let stamp = 0; stamp < 4000; stamp += SPAN) {
      const isLate = isIn(stamp, [1000, 1900]);
      const part = Math.floor((stamp - 1000) / step);
      const at = isLate ? 1900 + part * 200 : Math.max(stamp, 0);
      const isBehind = stamp >= 1900 && stamp < 1900 + (parts - 1) * 200;
      chunks.push({ stamp, at: isBehind ? 1900 + (parts - 1) * 200 : at });
    }
    run(chunks, 4000);
    const wrong = Math.abs(lengthOf(state.written) - 4000);
    assert.ok(wrong <= 50, `${wrong} ms`);
    assert.ok(silent().length > 0);
    assertEven(state);
  });
}

test('live sound in small batches may still be late', async (t) => {
  const { state, run, silent } = await liveOf(t);
  const chunks = [];
  for (let stamp = 0; stamp < 6000; stamp += SPAN) {
    const isLate = stamp >= 2000 && isIn(stamp % 1000, [0, 120]);
    chunks.push({ stamp, at: isLate ? stamp - (stamp % 1000) + 120 : stamp });
  }
  run(chunks, 6000);
  assert.equal(silent().length, 0);
  assert.equal(state.written.length, state.pushed);
  assertEven(state);
});

test('live sound that changes its clock is filled too', async (t) => {
  const { state, run, silent, lengthOf } = await liveOf(t);
  const device = { batch: 20, jitter: 0 };
  const chunks = soundOf({ ...device, length: 5000, hole: [1000, 3000] });
  for (const chunk of chunks.slice(0, 5)) chunk.stamp += 1500;
  run(chunks, 5000);
  const wrong = Math.abs(lengthOf(silent()) - 2000);
  assert.ok(wrong <= 40, `${wrong} ms`);
  assert.equal(state.closed, state.pushed);
});

test('late ticks alone write no silence', async (t) => {
  const { live, state, send, silent } = await liveOf(t);
  send(0);
  live.tick();
  state.now = 500;
  live.tick();
  for (let time = SPAN; time < 500; time += SPAN) send(time);
  assert.equal(silent().length, 0);
  assert.equal(state.written.length, 50);
});

test('a long sleep writes a second of silence at most', async (t) => {
  const { state, run, silent, lengthOf } = await liveOf(t);
  const device = { batch: SPAN, jitter: 0 };
  run(soundOf({ ...device, length: 1000 }), 1000);
  state.now += 3600000;
  const before = state.written.length;
  const later = soundOf({ ...device, length: 1000 });
  const back = state.now + 500;
  const chunks = later.map(({ at }) => ({ at: at + back, stamp: at + back }));
  run(chunks, back + 1200);
  assert.ok(lengthOf(silent()) <= 1600, `${lengthOf(silent())} ms`);
  assert.ok(state.written.length - before - silent().length >= 95);
});

test('without access to samples the live track is as it is', async () => {
  const { fillLive } = await load();
  const source = {};
  const sound = fillLive(source, assert.fail);
  assert.equal(sound.track, source);
  sound.stop();
});

test('a failure of the copy gives the plain track back', async (t) => {
  const { fillLive } = await load();
  const { workers } = installLive(t);
  const source = {};
  const given = [];
  const { track } = fillLive(source, (plain) => given.push(plain));
  assert.notEqual(track, source);
  workers[0].onmessage();
  assert.deepEqual(given, [source]);
  assert.ok(track.isStopped && workers[0].isEnded);
});

const refuse = () => {
  throw new Error('refused');
};

for (const name of ['MediaStreamTrackProcessor', 'Worker']) {
  test(`without a ${name} the live track is as it is`, async (t) => {
    const { fillLive } = await load();
    const refused = class {
      constructor() {
        refuse();
      }
    };
    const { tracks } = installLive(t, { [name]: refused });
    const source = {};
    const { track, stop } = fillLive(source, assert.fail);
    assert.equal(track, source);
    assert.ok(tracks[0].isStopped);
    stop();
  });
}

test('a worker that takes no message leaves the plain track', async (t) => {
  const { fillLive } = await load();
  const terminated = [];
  const Worker = class {
    constructor() {
      this.postMessage = refuse;
    }

    terminate() {
      terminated.push(this);
    }
  };
  const { tracks } = installLive(t, { Worker });
  const source = {};
  assert.equal(fillLive(source, assert.fail).track, source);
  assert.ok(tracks[0].isStopped);
  assert.equal(terminated.length, 1);
});
