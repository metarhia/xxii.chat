'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const BOB = 'b'.repeat(64);

const load = () => import(STATIC + 'contact-identity.js');

const see = (lib, book, deviceId, continuity, head = 'h1') =>
  lib.observe(book, { userId: BOB, deviceId, head, continuity, nick: 'Bob' });

test('a device added by a valid event is not a new contact', async () => {
  const lib = await load();
  let { book } = see(lib, lib.emptyBook(), 'd1', 'same');
  let step = see(lib, book, 'd2', 'extends', 'h2');
  book = step.book;
  assert.equal(step.notice, null);
  step = see(lib, book, 'd2', 'same', 'h2');
  const list = lib.contactsOf(step.book);
  assert.equal(list.length, 1);
  assert.equal(list[0].devices, 2);
  assert.equal(list[0].userId, BOB);
  assert.equal(lib.trustOf(step.book, BOB), 'new');
});

test('a fork requires explicit verification and says so once', async () => {
  const lib = await load();
  let { book } = see(lib, lib.emptyBook(), 'd1', 'same');
  let step = see(lib, book, 'd3', 'fork', 'h9');
  assert.equal(step.notice.kind, 'changed');
  assert.equal(step.notice.userId, BOB);
  book = step.book;
  assert.equal(lib.needsVerification(book, BOB), true);
  step = see(lib, book, 'd4', 'extends', 'h10');
  assert.equal(step.notice, null);
  assert.equal(lib.needsVerification(step.book, BOB), true);
  assert.equal(step.book.users[BOB].head, 'h1');
  const done = lib.verify(step.book, BOB);
  assert.equal(lib.needsVerification(done, BOB), false);
  assert.equal(lib.trustOf(done, BOB), 'verified');
  assert.equal(done.users[BOB].head, 'h9');
});

test('unknown continuity values and a full book change nothing', async () => {
  const lib = await load();
  const book = lib.emptyBook();
  const bad = lib.observe(book, {
    userId: BOB,
    deviceId: 'd1',
    head: 'h',
    continuity: 'bogus',
  });
  assert.equal(bad.book, book);
  let full = book;
  for (let i = 0; i < lib.MAX_CONTACTS; i++) {
    const userId = i.toString(16).padStart(64, '0');
    const event = { userId, deviceId: 'd', head: 'h', continuity: 'same' };
    full = lib.observe(full, event).book;
  }
  const extra = lib.observe(full, {
    userId: BOB,
    deviceId: 'd1',
    head: 'h',
    continuity: 'same',
  });
  assert.equal(extra.book, full);
});

test('device lists stay bounded', async () => {
  const lib = await load();
  let book = lib.emptyBook();
  for (let i = 0; i < lib.MAX_DEVICES + 10; i++) {
    book = see(lib, book, `d${i}`, 'extends').book;
  }
  assert.equal(lib.contactsOf(book)[0].devices, lib.MAX_DEVICES);
});
