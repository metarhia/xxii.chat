'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  Tempo,
  tempoSinkOf,
} = require('../application/static/recording-tempo.js');

const RATE = 48000;
const PACKET = 2880;
const LEVEL = 0.8;
const SPEEDS = [0.5, 0.75, 1.25, 1.5, 2];
const FARTHEST_MS = 8;
const TURN_S = 0.2137;
const TURNS = 30;

const toneOf = (count, pitchAt, rate = RATE) => {
  const samples = new Float32Array(count);
  let phase = 0;
  for (let i = 0; i < count; i++) {
    samples[i] = Math.sin(phase) * LEVEL;
    phase += (2 * Math.PI * pitchAt(i)) / rate;
  }
  return samples;
};

const levelOf = (samples, from, count, pitch, rate = RATE) => {
  let x = 0;
  let y = 0;
  for (let i = 0; i < count; i++) {
    const phase = (2 * Math.PI * pitch * i) / rate;
    x += samples[from + i] * Math.cos(phase);
    y += samples[from + i] * Math.sin(phase);
  }
  return (2 * Math.hypot(x, y)) / count;
};

const steepest = (samples) => {
  let most = 0;
  for (let i = 1; i < samples.length; i++) {
    most = Math.max(most, Math.abs(samples[i] - samples[i - 1]));
  }
  return most;
};

const paced = (samples, speed, need, options = {}) => {
  const { size = PACKET, rate = RATE, side = 1 } = options;
  const output = new Float32Array(need);
  const other = samples.map((sample) => sample * side);
  let at = 0;
  const sink = {
    push(planes, count) {
      const [left, right] = planes;
      assert.ok(left.every((sample, i) => right[i] === sample * side));
      output.set(planes[0].subarray(0, count), at);
      at += count;
    },
    silence(count) {
      at += count;
    },
  };
  const track = { sampleRate: rate, channels: 2 };
  const paces = tempoSinkOf(sink, track, speed, need);
  for (let from = 0; from < samples.length; from += size) {
    const part = samples.subarray(from, from + size);
    paces.push([part, other.subarray(from, from + size)], part.length);
  }
  paces.finish();
  paces.finish();
  assert.equal(at, need);
  return output;
};

const TRACKS = [
  { rate: 48000, side: 1 },
  { rate: 48000, side: -1 },
  { rate: 44100, side: 1 },
];

for (const speed of SPEEDS) {
  for (const track of TRACKS) {
    const { rate, side } = track;
    const name = `${speed}, ${rate} Hz, sides ${side}`;
    test(`sound keeps its pitch, level and place: ${name}`, (t) => {
      const [low, high] = [375, 750];
      const turn = Math.round(TURN_S * rate);
      const pitchAt = (i) => (Math.floor(i / turn) % 2 ? high : low);
      const samples = toneOf(turn * TURNS, pitchAt, rate);
      const need = Math.round(samples.length / speed);
      const output = paced(samples, speed, need, track);
      const size = Math.round(rate / 50);
      const step = Math.round(rate / 2000);
      const errors = [];
      let isHigh = false;
      for (let at = 0; at + size <= need; at += step) {
        const levels = [low, high].map((pitch) =>
          levelOf(output, at, size, pitch, rate),
        );
        if (levels[1] > levels[0] === isHigh) continue;
        isHigh = !isHigh;
        const wanted = ((errors.length + 1) * turn) / speed;
        errors.push(((at + size / 2 - wanted) * 1000) / rate);
      }
      assert.equal(errors.length, TURNS - 1);
      const farthest = Math.max(...errors.map(Math.abs));
      const mean = errors.reduce((sum, item) => sum + item, 0) / errors.length;
      t.diagnostic(JSON.stringify({ farthest, mean }));
      assert.ok(farthest <= FARTHEST_MS, `${farthest} ms`);
      assert.ok(Math.abs(mean) <= 2, `${mean} ms on average`);
      const window = Math.round(rate / 20);
      for (let i = 0; i < TURNS; i++) {
        const at = Math.round(((i + 0.5) * turn) / speed - window / 2);
        const pitch = i % 2 ? high : low;
        const level = levelOf(output, at, window, pitch, rate);
        assert.ok(Math.abs(level - LEVEL) < 0.03, `${level} in turn ${i}`);
      }
    });

    test(`sound has no click up to its end: ${name}`, () => {
      for (let i = 0; i < 40; i++) {
        const pitch = 97 + i * 17;
        const samples = toneOf(rate / 5 + i * 53, () => pitch, rate);
        const need = Math.round(samples.length / speed);
        const output = paced(samples, speed, need, track);
        const most = steepest(samples) * 1.2;
        const steep = steepest(output);
        assert.ok(steep <= most, `${steep} for ${most} at ${pitch} Hz`);
        const last = Math.round(rate / 100);
        const level = Math.max(...output.subarray(need - last).map(Math.abs));
        assert.ok(level > LEVEL * 0.95, `${level} at the end`);
      }
    });
  }
}

const comparisonsOf = (t, samples) => {
  const need = samples.length * 2;
  const { mock } = t.mock.method(Math, 'abs');
  paced(samples, 0.5, need);
  const count = mock.callCount();
  mock.restore();
  return count / (need / (RATE / 100));
};

test('silence is not searched for a likeness', (t) => {
  const length = RATE * 2;
  const tone = comparisonsOf(
    t,
    toneOf(length, () => 440),
  );
  const silence = comparisonsOf(t, new Float32Array(length));
  t.diagnostic(JSON.stringify({ tone, silence }));
  assert.ok(tone > 100, `${tone} comparisons for each step of a tone`);
  assert.ok(silence < 10, `${silence} for each step of silence`);
});

test('the size of the parts does not change the sound', () => {
  const samples = toneOf(RATE, (i) => 300 + i / 100);
  const need = Math.round(RATE / 1.5);
  const whole = paced(samples, 1.5, need, { size: RATE });
  assert.deepEqual(paced(samples, 1.5, need, { size: 100 }), whole);
});

test('silence and sound shorter than a step keep their length', () => {
  const need = 100;
  const output = paced(new Float32Array(200), 2, need);
  assert.ok(output.every((sample) => sample === 0));
  const short = paced(
    toneOf(200, () => 1000),
    2,
    need,
  );
  assert.ok(short.some((sample) => sample !== 0));
});

test('the memory does not grow with the length of the sound', () => {
  const tempo = new Tempo({ sampleRate: RATE, channels: 1 }, 0.5);
  const part = toneOf(PACKET, () => 440);
  let count = 0;
  for (let i = 0; i < 2000; i++) {
    for (const [plane] of tempo.push([part], PACKET)) count += plane.length;
  }
  assert.ok(Math.abs(count - 2000 * PACKET * 2) < RATE);
  assert.ok(tempo.capacity <= RATE * 2);
});
