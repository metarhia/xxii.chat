'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const { codeOf } = require('./fakes.js');

const STATIC = '../application/static/';
const CHAT_ID = 'abcdefghijklmnopqrstuA';
const CLOSED = `chat:closed:${CHAT_ID}`;
const ORDINARY = `chat:ordinary:${CHAT_ID}`;

const setup = async () => {
  const lib = await build.load();
  const entry = await import(`${STATIC}chat-entry.js`);
  const lists = await import(`${STATIC}list-keys.js`);
  const alice = await build.createUser(lib, 'alice');
  const bob = await build.createUser(lib, 'bob');
  return { lib, entry, lists, alice, bob };
};

const memberOf = (user) => {
  const state = user.state();
  return { userId: user.userId, number: state.number, public: state.public };
};

const authorOf = (user) => ({
  userId: user.userId,
  deviceId: user.devices.a.deviceId,
  signPrivate: user.devices.a.keys.signPrivate,
});

const message = (content) => ({ content, nick: 'Alice', timestamp: 1 });

const create = async (ctx, options) =>
  ctx.entry.createListEntry({ ...authorOf(ctx.alice), ...options });

const seal = async (ctx, options) =>
  ctx.entry.sealListEntry({ ...authorOf(ctx.alice), ...options });

const closedKey = async (ctx) => {
  const members = [ctx.alice, ctx.bob].map(memberOf);
  const made = await ctx.lists.makeChatKey(CLOSED, members);
  return { commit: made.body.commit, material: made.key };
};

test('have uses the exact signed UTF-8 text', async () => {
  const { entry } = await setup();
  const text = 'a💬';
  const expected = require('node:crypto').hash('sha256', text);
  assert.equal(await entry.entryDigest(text), expected);
  assert.notEqual(await entry.entryDigest(`${text} `), expected);
});

test('a call end keeps each participant name intact and bounded', async () => {
  const ctx = await setup();
  const { CallBook } = await import(`${STATIC}call-book.js`);
  const book = new CallBook('c', ORDINARY, true, 'Ann', 'a');
  const participants = [
    { peer: 'a', nick: 'Ann' },
    { peer: 'b', nick: 'Smith, Anna' },
    { peer: 'c', nick: 'Ann' },
  ];
  book.noteRoster({ call: 'c', participants });
  book.noteRoster({ call: 'c', participants });
  book.end('c');
  const { peak, names } = book.close(true);
  assert.deepEqual(names, ['Ann', 'Smith, Anna', 'Ann']);
  const body = { at: 1, peak, names };
  const options = { scope: ORDINARY, type: 'end', target: CHAT_ID, body };
  const made = await create(ctx, options);
  const parsed = ctx.entry.readEntry(made.text);
  assert.deepEqual(parsed.body, body);
  await ctx.entry.verifyListEntry(parsed, ctx.alice.state());
  const long = 'x'.repeat(ctx.entry.MESSAGE_LENGTH);
  for (const bad of ['Ann, Bob', [''], [0], [long, 'x']]) {
    const task = () => ctx.entry.checkBody('end', { at: 1, names: bad });
    assert.throws(task, { code: 'entry/body' });
  }
});

test('a members change names each account once', async () => {
  const ctx = await setup();
  const { entry, alice, bob } = ctx;
  const joined = [{ userId: bob.userId, role: 'member' }];
  const refused = [
    { prior: 1, add: [], remove: [] },
    { prior: 1, add: joined, remove: [bob.userId] },
    { prior: 1, add: joined.concat(joined), remove: [] },
  ];
  for (const body of refused) {
    const task = () => entry.checkBody('members', body);
    assert.throws(task, { code: 'entry/body' });
  }
  const change = { prior: 1, add: joined, remove: [] };
  const options = { scope: ORDINARY, type: 'members', body: change };
  const made = await create(ctx, options);
  const parsed = entry.readEntry(made.text);
  assert.deepEqual(parsed.body, change);
  await entry.verifyListEntry(parsed, alice.state());
});

test('about takes a picture whose blob the header lists', async () => {
  const ctx = await setup();
  const blob = 'a'.repeat(64);
  const named = { blob, key: '', details: '' };
  const picture = { ...named, name: 'p.jpg', mime: 'image/jpeg', size: 10 };
  const body = { name: 'Team', picture };
  const about = { scope: ORDINARY, type: 'about', body };
  assert.equal(await codeOf(create(ctx, about)), 'entry/blobs');
  const made = await create(ctx, { ...about, blobs: [blob] });
  assert.equal(ctx.entry.readEntry(made.text).body.picture.blob, blob);
  const unnamed = { ...about, body: { name: '' } };
  assert.equal(await codeOf(create(ctx, unnamed)), 'entry/body');
  const prior = { ...about, blobs: [blob], target: made.opId };
  const next = ctx.entry.readEntry((await create(ctx, prior)).text);
  assert.equal(next.header.target, made.opId);
  const wrong = { ...prior, target: 'x' };
  assert.equal(await codeOf(create(ctx, wrong)), 'entry/target');
});

test('a closed chat seals its about but not its members', async () => {
  const ctx = await setup();
  const { entry, alice, bob } = ctx;
  const key = await closedKey(ctx);
  const blob = 'a'.repeat(64);
  const fileKey = ctx.lib.canonical.b64u(new Uint8Array(32).fill(7));
  const named = { blob, key: fileKey, details: '' };
  const picture = { ...named, name: 'p.jpg', mime: 'image/jpeg', size: 10 };
  const body = { name: 'Team', picture };
  const about = { scope: CLOSED, type: 'about', body, blobs: [blob] };
  assert.equal(await codeOf(create(ctx, about)), 'entry/key');
  const sealed = await seal(ctx, { ...about, key });
  const parsed = entry.readEntry(sealed.text);
  assert.equal(parsed.body, null);
  await entry.verifyListEntry(parsed, alice.state());
  assert.deepEqual(await entry.openEntry(parsed, key.material), body);
  const add = [{ userId: bob.userId, role: 'member' }];
  const change = { prior: 1, add, remove: [] };
  const members = { scope: CLOSED, type: 'members', body: change };
  assert.equal(await codeOf(seal(ctx, { ...members, key })), 'entry/key');
  const clear = await create(ctx, members);
  assert.deepEqual(entry.readEntry(clear.text).body, change);
});

test('a profile names a picture or none and is never shown', async () => {
  const ctx = await setup();
  const { entry, alice } = ctx;
  const blob = 'b'.repeat(64);
  const details = 'c'.repeat(64);
  const named = { blob, key: '', details };
  const picture = { ...named, name: 'me.jpg', mime: 'image/jpeg', size: 9 };
  const open = { scope: ORDINARY, type: 'profile', body: { picture } };
  assert.equal(await codeOf(create(ctx, open)), 'entry/blobs');
  const made = await create(ctx, { ...open, blobs: [blob, details] });
  const parsed = entry.readEntry(made.text);
  assert.deepEqual(parsed.body.picture, picture);
  assert.equal(parsed.header.parts, 2);
  const none = { scope: ORDINARY, type: 'profile', body: { picture: null } };
  const removed = await create(ctx, none);
  assert.deepEqual(entry.readEntry(removed.text).body, { picture: null });
  assert.equal(await codeOf(create(ctx, { ...none, body: {} })), 'entry/body');
  const thread = { ...none, scope: `chat:ordinary:${CHAT_ID}/${CHAT_ID}` };
  const commented = entry.readEntry((await create(ctx, thread)).text);
  assert.equal(commented.header.type, 'profile');
  assert.equal(entry.isShown('profile'), false);
  const key = await closedKey(ctx);
  const fileKey = ctx.lib.canonical.b64u(new Uint8Array(32).fill(5));
  const own = { ...picture, key: fileKey };
  const closed = { scope: CLOSED, type: 'profile', body: { picture: own } };
  const blobs = [blob, details];
  assert.equal(await codeOf(create(ctx, { ...closed, blobs })), 'entry/key');
  const sealed = await seal(ctx, { ...closed, blobs, key });
  const hidden = entry.readEntry(sealed.text);
  assert.equal(hidden.body, null);
  await entry.verifyListEntry(hidden, alice.state());
  assert.deepEqual(await entry.openEntry(hidden, key.material), closed.body);
});

test('parts count one per blob by default and at most 65,536', async () => {
  const ctx = await setup();
  const { entry, alice } = ctx;
  const blob = 'a'.repeat(64);
  const details = 'd'.repeat(64);
  const named = { blob, key: '', details };
  const file = { ...named, name: 'a.mp4', mime: 'video/mp4', size: 10 };
  const body = { ...message('a file'), files: [file] };
  const blobs = [blob, details];
  const written = { scope: ORDINARY, type: 'message', body, blobs };
  const write = (extra) => create(ctx, { ...written, ...extra });
  const plain = message('text');
  const bare = await write({ body: plain, blobs: [] });
  assert.equal(entry.readEntry(bare.text).header.parts, 0);
  const counted = await write({});
  const record = JSON.parse(counted.text);
  assert.equal(record.parts, blobs.length);
  const refused = [
    { parts: 1 },
    { body: plain, blobs: [], parts: 3 },
    { parts: 0 },
    { parts: entry.MAX_PARTS + 1 },
  ];
  for (const extra of refused) {
    assert.equal(await codeOf(write(extra)), 'entry/header');
  }
  const fewer = JSON.stringify({ ...record, parts: 1 });
  const read = async () => entry.readEntry(fewer);
  assert.equal(await codeOf(read()), 'entry/header');
  for (const parts of [blobs.length + 1, entry.MAX_PARTS]) {
    const made = await write({ parts });
    const parsed = entry.readEntry(made.text);
    assert.equal(parsed.header.parts, parts);
    await entry.verifyListEntry(parsed, alice.state());
  }
});
