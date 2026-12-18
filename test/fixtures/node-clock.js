'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');

const PRELOAD = path.join(__dirname, 'node-clock-preload.js');
const SETTLE_MS = 200;

// A clock for a node started with `environment`: `Date.now` and timers of
// every thread move forward when the test moves it, never back. `to` and
// `by` let the time pass, `jump` moves the clock alone
const createClock = async (dir) => {
  const file = path.join(dir, 'node-clock');
  let offset = 0;
  let elapsed = 0;
  await fs.writeFile(file, '0 0');
  const environment = {
    NODE_OPTIONS: `--require ${JSON.stringify(PRELOAD)}`,
    XXII_TEST_CLOCK: file,
  };
  const now = () => Date.now() + offset;
  const move = async (time, isPassed) => {
    const next = time - Date.now();
    if (next <= offset) throw new Error('The node clock only goes forward');
    if (isPassed) elapsed += next - offset;
    offset = next;
    const temporary = `${file}.${process.pid}`;
    await fs.writeFile(temporary, `${offset} ${elapsed}`);
    await fs.rename(temporary, file);
    await delay(SETTLE_MS);
  };
  const to = (time) => move(time, true);
  const by = (ms) => to(now() + ms);
  const jump = (ms) => move(now() + ms, false);
  return { environment, now, to, by, jump };
};

module.exports = { createClock };
