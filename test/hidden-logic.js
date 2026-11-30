'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStorage } = require('./fakes.js');

const hidden = import('../application/static/hidden.js');

const ME = 'p-me';
const OTHER = 'p-alex';

const createReplica = (records) => {
  const entries = new Map(Object.entries(records));
  return {
    keys: (entity) =>
      Array.from(entries.keys()).filter(
        (id) => entries.get(id).entity === entity,
      ),
    get: (id) => entries.get(id),
  };
};

test('hidden items parse, save, and ignore broken data', async () => {
  const { Hidden, parseHidden, HIDDEN_KEY } = await hidden;
  const broken = parseHidden('{oops');
  assert.equal(broken.chats.size, 0);
  const state = parseHidden(
    JSON.stringify({
      chats: ['c1', 'c1', '', 7, 'c2'],
      feeds: 'nope',
      contacts: [{ id: 'p1', at: 10 }, { id: 'p2' }, 'p3', null],
    }),
  );
  assert.deepEqual([...state.chats.keys()], ['c1', 'c2']);
  assert.equal(state.feeds.size, 0);
  assert.deepEqual(
    [...state.contacts],
    [
      ['p1', 10],
      ['p2', 0],
      ['p3', 0],
    ],
  );
  const storage = createStorage();
  const items = new Hidden(storage);
  assert.equal(items.hide('chats', 'c9'), true);
  assert.equal(items.hide('contacts', 'p9', 42), true);
  assert.equal(items.hide('feeds', ''), false);
  assert.equal(items.has('chats', 'c9'), true);
  assert.equal(items.hiddenAt('contacts', 'p9'), 42);
  const saved = JSON.parse(storage.map.get(HIDDEN_KEY));
  assert.deepEqual(saved, {
    chats: ['c9'],
    feeds: [],
    contacts: [{ id: 'p9', at: 42 }],
  });
  const other = new Hidden(storage);
  assert.equal(other.has('contacts', 'p9'), true);
  assert.equal(items.restore('chats', 'c9'), true);
  assert.equal(items.restore('chats', 'c9'), false);
  other.reload();
  assert.equal(other.has('chats', 'c9'), false);
});

test('a removed contact returns on a newer message from them', async () => {
  const { isReturning } = await hidden;
  const pair = `${ME}_${OTHER}`;
  const message = (author, timestamp, extra = {}) => ({
    entity: 'message',
    chat: pair,
    author,
    timestamp,
    ...extra,
  });
  const check = (records, at) =>
    isReturning(createReplica(records), pair, ME, at);
  assert.equal(check({ a: message(OTHER, 5) }, 10), false);
  assert.equal(check({ a: message(ME, 20) }, 10), false);
  assert.equal(check({ a: message(OTHER, 20, { deleted: 21 }) }, 10), false);
  assert.equal(check({ a: message(OTHER, 20) }, 10), true);
  const elsewhere = { a: message(OTHER, 20, { chat: 'other' }) };
  assert.equal(check(elsewhere, 10), false);
});

test('resetting settings keeps sidebar pins and hidden items', async () => {
  const { resetSettings } =
    await import('../application/static/settings-reset.js');
  const storage = {
    entries: new Map([
      ['xxii:sidebar-pins', '{}'],
      ['xxii:hidden', '{}'],
      ['xxii:settings', '{}'],
    ]),
    get length() {
      return this.entries.size;
    },
    key(index) {
      return Array.from(this.entries.keys())[index];
    },
    removeItem(key) {
      this.entries.delete(key);
    },
  };
  resetSettings(storage);
  assert.deepEqual(Array.from(storage.entries.keys()), [
    'xxii:sidebar-pins',
    'xxii:hidden',
  ]);
});
