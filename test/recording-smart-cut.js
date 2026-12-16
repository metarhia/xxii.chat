'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  planCuts,
  cleanKeys,
  SmartCutError,
} = require('../application/static/recording-smart-cut.js');

const steady = (count, gop) =>
  Array.from({ length: count }, (_, i) => ({
    pts: i * 10,
    key: i % gop === 0,
  }));

test('smart cut re-encodes only the partial GOPs at cut edges', () => {
  const frames = steady(40, 10);
  const [plan] = planCuts(frames, [{ start: 25, end: 275, last: false }], 2.5);
  assert.deepEqual(plan, {
    first: 2,
    head: { from: 0, to: 10, low: 20, high: 100 },
    copy: [10, 20],
    tail: { from: 20, to: 30, low: 200, high: 272.5 },
  });
});

test('smart cut copies keyframe-aligned ranges to the end', () => {
  const frames = steady(40, 10);
  const [plan] = planCuts(frames, [{ start: 300, end: 400, last: true }], 2.5);
  assert.deepEqual(plan, { first: 30, head: null, copy: [30, 40], tail: null });
});

test('smart cut skips a frame shown for less than a sliver', () => {
  const frames = steady(40, 10);
  const [plan] = planCuts(frames, [{ start: 199, end: 300, last: false }], 2.5);
  assert.equal(plan.first, 20);
  assert.equal(plan.head, null);
  assert.deepEqual(plan.copy, [20, 30]);
});

test('smart cut re-encodes a range inside one GOP', () => {
  const frames = steady(40, 10);
  const [plan] = planCuts(frames, [{ start: 125, end: 165, last: false }], 2.5);
  assert.deepEqual(plan, {
    first: 12,
    whole: { from: 10, to: 20, low: 120, high: 162.5 },
  });
});

test('smart cut keeps B-frame GOPs whole', () => {
  const order = [0, 3, 1, 2, 4, 7, 5, 6, 8, 11, 9, 10, 12, 15, 13, 14];
  const frames = order.map((n, i) => ({ pts: n * 10, key: i % 4 === 0 }));
  const [plan] = planCuts(frames, [{ start: 55, end: 125, last: false }], 2.5);
  assert.deepEqual(plan, {
    first: 6,
    head: { from: 4, to: 8, low: 50, high: 80 },
    copy: [8, 12],
    tail: { from: 12, to: 16, low: 120, high: 122.5 },
  });
});

test('smart cut uses presentation order for uneven frame intervals', () => {
  const times = [0, 40, 2, 28, 60, 110, 90, 100];
  const frames = times.map((pts, i) => ({ pts, key: i % 4 === 0 }));
  const [plan] = planCuts(frames, [{ start: 0, end: 85, last: false }]);
  assert.deepEqual(plan, {
    first: 2,
    whole: { from: 0, to: 8, low: 2, high: 80 },
  });
});

test('short clips keep the exact cut without an estimated interval', () => {
  for (const count of [1, 2]) {
    const [plan] = planCuts(steady(count, 10), [{ start: 0, end: 9 }]);
    assert.equal(plan.whole.high, 9);
  }
});

test('open GOP keyframes cannot start a copy', () => {
  const order = [0, 2, 1, 4, 3, 6, 5, 8, 7];
  const frames = order.map((n, i) => ({ pts: n, key: [0, 3, 7].includes(i) }));
  assert.deepEqual(
    cleanKeys(frames)
      .map((clean, i) => (clean ? i : -1))
      .filter((i) => i >= 0),
    [0],
  );
  assert.throws(
    () => planCuts([{ pts: 0, key: false }], [{ start: 0, end: 1 }], 0),
    SmartCutError,
  );
});
