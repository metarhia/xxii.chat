'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/rerunner.js');

const failure = (text) => new Error(text);

const turn = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

// Each run waits until the test ends it, with an error or without
const setup = async (isOpen) => {
  const { rerunner } = await load();
  const runs = [];
  const run = rerunner(() => {
    const ending = Promise.withResolvers();
    runs.push(ending);
    return ending.promise;
  }, isOpen);
  return { run, runs };
};

test('requests of one tick make one run', async () => {
  const { run, runs } = await setup();
  const first = run();
  assert.equal(run(), first);
  assert.equal(run(), first);
  assert.equal(run.isIdle(), false);
  await turn();
  assert.equal(runs.length, 1);
  runs[0].resolve();
  await first;
  assert.equal(runs.length, 1);
  assert.equal(run.isIdle(), true);
});

test('requests during a run make one more run', async () => {
  const { run, runs } = await setup();
  const first = run();
  await turn();
  assert.equal(run(), first);
  assert.equal(run(), first);
  runs[0].resolve();
  await turn();
  assert.equal(runs.length, 2);
  runs[1].resolve();
  await first;
  assert.equal(runs.length, 2);
});

test('a request during a failed run is carried out', async () => {
  const { run, runs } = await setup();
  const first = run();
  await turn();
  run();
  runs[0].reject(failure('first'));
  await turn();
  assert.equal(runs.length, 2);
  runs[1].resolve();
  await first;
  const next = run();
  await turn();
  run();
  runs[2].reject(failure('third'));
  await turn();
  runs[3].reject(failure('fourth'));
  await assert.rejects(next, { message: 'fourth' });
  assert.equal(runs.length, 4);
});

test('a failed run without a request is not repeated', async () => {
  const { run, runs } = await setup();
  const first = run();
  await turn();
  runs[0].reject(failure('first'));
  await assert.rejects(first, { message: 'first' });
  await turn();
  assert.equal(runs.length, 1);
  assert.equal(run.isIdle(), true);
});

test('a request at the very end of a run is not lost', async () => {
  const { run, runs } = await setup();
  for (let steps = 0; steps < 8; steps++) {
    run();
    await turn();
    const count = runs.length;
    runs.at(-1).resolve();
    for (let step = 0; step < steps; step++) await null;
    run();
    await turn();
    assert.equal(runs.length, count + 1, `after ${steps} steps`);
    runs.at(-1).resolve();
    await run.flush();
  }
});

test('an owner that closed gets no more runs', async () => {
  let isOpen = true;
  const { run, runs } = await setup(() => isOpen);
  const first = run();
  await turn();
  run();
  isOpen = false;
  runs[0].reject(failure('closed'));
  await first;
  assert.equal(runs.length, 1);
  await run();
  assert.equal(runs.length, 1);
});

test('flush waits for the runs and hides their outcome', async () => {
  const { run, runs } = await setup();
  await run.flush();
  const first = run();
  first.catch(() => {});
  await turn();
  let isFlushed = false;
  const flushed = run.flush().then(() => {
    isFlushed = true;
  });
  await turn();
  assert.equal(isFlushed, false);
  runs[0].reject(failure('first'));
  await flushed;
  assert.equal(isFlushed, true);
});
