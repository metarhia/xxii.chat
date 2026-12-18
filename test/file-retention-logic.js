'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const MIB = 1024 * 1024;

test('the cache limit follows the setting or the quota', async () => {
  const { cacheLimit } = await import(`${STATIC}file-retention.js`);
  assert.equal(cacheLimit(5 * MIB, { quota: 64 * 1024 * MIB }), 5 * MIB);
  assert.equal(cacheLimit(0, null), 1024 * MIB);
  assert.equal(cacheLimit(0, { quota: 8 * 1024 * MIB }), 2048 * MIB);
  assert.equal(cacheLimit(0, { quota: 100 * MIB }), 256 * MIB);
  assert.equal(cacheLimit(0, { quota: 1025 * MIB + 3 }), 256.25 * MIB);
});

test('eviction frees enough, skips busy files and stops at a pin', async () => {
  const { PINNED, planEviction } = await import(`${STATIC}file-retention.js`);
  const items = [
    { name: 'a', size: 10, used: 1 },
    { name: 'b', size: 20, used: 2 },
    { name: 'c', size: 30, used: 3 },
    { name: 'd', size: 40, used: PINNED },
    { name: 'e', size: 50, used: PINNED },
  ];
  const names = ({ evict, freed }) => [evict.map(({ name }) => name), freed];
  assert.deepEqual(names(planEviction(items, 0)), [[], 0]);
  assert.deepEqual(names(planEviction(items, 25)), [['a', 'b'], 30]);
  const isBusy = ({ name }) => name === 'b';
  assert.deepEqual(names(planEviction(items, 25, isBusy)), [['a', 'c'], 40]);
  assert.deepEqual(names(planEviction(items, 1000)), [['a', 'b', 'c'], 60]);
  assert.deepEqual(names(planEviction(items.slice(3), 10)), [[], 0]);
});
