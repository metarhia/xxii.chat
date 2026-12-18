'use strict';

// Loaded with --require in a node under test, in every thread: Date.now
// and timers follow an offset the test writes to XXII_TEST_CLOCK, and the
// system uptime one of its own: a jump moves only the first

const fs = require('node:fs');
const os = require('node:os');
const util = require('node:util');
const vm = require('node:vm');

const FILE = process.env.XXII_TEST_CLOCK ?? '';
const POLL_MS = 20;

if (FILE === '') throw new Error('XXII_TEST_CLOCK names no clock file');

const realNow = Date.now;
const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const createContext = vm.createContext;
const waiting = new Map();

const realUptime = os.uptime;

const readOffsets = (known) => {
  try {
    const values = fs.readFileSync(FILE, 'utf8').split(' ').map(Number);
    return values.length === 2 && values.every(Number.isSafeInteger)
      ? values
      : known;
  } catch {
    return known;
  }
};

let [offset, elapsedOffset] = readOffsets([0, 0]);

const now = () => realNow() + offset;

// The offset only grows; a timer whose time a jump passed fires at once
const follow = () => {
  const [next, elapsed] = readOffsets([offset, elapsedOffset]);
  elapsedOffset = Math.max(elapsedOffset, elapsed);
  if (next <= offset) return;
  offset = next;
  const time = now();
  for (const [timer, entry] of waiting) {
    if (entry.due > time) continue;
    waiting.delete(timer);
    if (timer._destroyed) continue;
    realClearTimeout(timer);
    setImmediate(entry.fire);
  }
};

const setTimeout = (callback, delay, ...args) => {
  if (typeof callback !== 'function') {
    return realSetTimeout(callback, delay, ...args);
  }
  const due = now() + Math.max(Number(delay) || 0, 1);
  const entry = { due, timer: null, fire: null };
  entry.fire = () => {
    waiting.delete(entry.timer);
    callback(...args);
  };
  entry.timer = realSetTimeout(entry.fire, delay);
  waiting.set(entry.timer, entry);
  return entry.timer;
};

setTimeout[util.promisify.custom] = realSetTimeout[util.promisify.custom];

const clearTimeout = (timer) => {
  if (timer) waiting.delete(timer);
  realClearTimeout(timer);
};

// Code of the application runs in contexts with their own Date
const followingContext = (...args) => {
  const context = createContext(...args);
  vm.runInContext('Date', context).now = now;
  return context;
};

Date.now = now;
os.uptime = () => realUptime() + elapsedOffset / 1000;
globalThis.setTimeout = setTimeout;
globalThis.clearTimeout = clearTimeout;
vm.createContext = followingContext;
setInterval(follow, POLL_MS).unref();
