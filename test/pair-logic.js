'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/pair.js');
const chat = () => import('../application/static/chat.js');

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';
const X = 'a'.repeat(64);
const Y = 'b'.repeat(64);
const Z = 'c'.repeat(64);

test('conversations use canonical account pairs', async () => {
  const pair = await load();
  assert.equal(pair.isPair(`${A}_${B}`), false);
  assert.equal(pair.isPair(`${X}_${Y}`), true);
  assert.deepEqual(pair.halvesOf(`${X}_${Y}`), [X, Y]);
});

test('anything else is not a pair', async () => {
  const pair = await load();
  const values = [
    '',
    'general',
    'my_room',
    'p-me_p-alex',
    `${A}_${A}`,
    `${B}_${A}`,
    `${A}_${B}_${C}`,
    `${A}_${X}`,
    `${A}_`,
    `_${B}`,
    `${A.toUpperCase()}_${B.toUpperCase()}`,
    `${X}_${'b'.repeat(63)}`,
    `${X}_${'g'.repeat(64)}`,
    `../${A}_${B}`,
    `${A}_${B}\n`,
    null,
    undefined,
    42,
    {},
  ];
  for (const value of values) {
    assert.equal(pair.isPair(value), false, String(value));
  }
});

test('pairOf orders ids and pairFor validates both', async () => {
  const pair = await load();
  assert.equal(pair.pairOf(Y, X), `${X}_${Y}`);
  assert.equal(pair.pairFor(B, A), '');
  assert.equal(pair.pairFor(Y, X), `${X}_${Y}`);
  assert.equal(pair.pairFor(A, A), '');
  assert.equal(pair.pairFor(A, X), '');
  assert.equal(pair.pairFor(A, 'a_b'), '');
  assert.equal(pair.pairFor(A, `${B}_${C}`), '');
  assert.equal(pair.pairFor(A, ''), '');
});

test('includes and otherOf use exact halves', async () => {
  const pair = await load();
  const value = `${X}_${Y}`;
  assert.equal(pair.includes(value, X), true);
  assert.equal(pair.includes(value, Y), true);
  assert.equal(pair.includes(value, Z), false);
  assert.equal(pair.includes(value, value), false);
  assert.equal(pair.includes('x_y', 'x'), false);
  assert.equal(pair.otherOf(value, X), Y);
  assert.equal(pair.otherOf(value, Y), X);
  assert.equal(pair.otherOf(value, Z), '');
  assert.equal(pair.otherOf('nope', A), '');
});

test('the chat module exposes the same validator', async () => {
  const [pair, records] = await Promise.all([load(), chat()]);
  assert.equal(records.isPair, pair.isPair);
  assert.equal(records.pairOf, pair.pairOf);
  assert.equal(records.isPair('my_room'), false);
});
