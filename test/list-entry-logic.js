'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const CLOSED = 'chat:closed:abcdefghijklmnopqrstuA';
const ORDINARY = 'chat:ordinary:abcdefghijklmnopqrstuA';

const codeOf = async (task) => {
  try {
    await task();
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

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

const message = (content) => ({ content, nick: 'Alice', timestamp: 1 });

const author = (user, label) => ({
  userId: user.userId,
  deviceId: user.devices[label].deviceId,
  signPrivate: user.devices[label].keys.signPrivate,
});

const sealed = async (ctx, label = 'a') => {
  const { entry, lists, alice, bob } = ctx;
  const made = await lists.makeChatKey(CLOSED, [alice, bob].map(memberOf));
  const key = { commit: made.body.commit, material: made.key };
  const options = {
    ...author(alice, label),
    scope: CLOSED,
    type: 'message',
    body: message('hello'),
    key,
  };
  return { made, written: await entry.sealListEntry(options) };
};

test('a sealed list entry names its key by commit', async () => {
  const ctx = await setup();
  const { entry, lists, alice, bob } = ctx;
  const { made, written } = await sealed(ctx);
  const parsed = entry.readEntry(written.text);
  assert.equal(parsed.header.v, entry.LIST_VERSION);
  assert.equal(parsed.header.key, made.body.commit);
  assert.equal(Object.hasOwn(parsed.header, 'membershipHead'), false);
  const device = await entry.verifyListEntry(parsed, alice.state(), 1);
  assert.equal(device.deviceId, alice.devices.a.deviceId);
  const opened = await lists.openChatKey(made.body, {
    scope: CLOSED,
    userId: bob.userId,
    pairOf: bob.pairOf,
  });
  const body = await entry.openEntry(parsed, opened);
  assert.equal(body.content, 'hello');
});

test('a keys entry carries its envelopes in the clear', async () => {
  const ctx = await setup();
  const { entry, lists, alice, bob } = ctx;
  const made = await lists.makeChatKey(CLOSED, [alice, bob].map(memberOf));
  const options = { ...author(alice, 'a'), scope: CLOSED, type: 'keys' };
  const written = await entry.createListEntry({ ...options, body: made.body });
  const parsed = entry.readEntry(written.text);
  assert.deepEqual(parsed.body, made.body);
  const broken = { ...made.body, envelopes: [] };
  const code = await codeOf(() =>
    entry.createListEntry({ ...options, body: broken }),
  );
  assert.equal(code, 'keys/shape');
  const open = { ...options, scope: ORDINARY, body: made.body };
  assert.equal(await codeOf(() => entry.createListEntry(open)), 'entry/type');
});

test('a sealed entry names a key and a clear entry none', async () => {
  const ctx = await setup();
  const { entry, alice } = ctx;
  const { written } = await sealed(ctx);
  const record = JSON.parse(written.text);
  const unnamed = JSON.stringify({ ...record, key: '' });
  assert.equal(await codeOf(() => entry.readEntry(unnamed)), 'entry/key');
  const clear = await entry.createListEntry({
    ...author(alice, 'a'),
    scope: ORDINARY,
    type: 'message',
    body: message('plain'),
  });
  const plain = JSON.parse(clear.text);
  assert.equal(plain.key, '');
  const named = JSON.stringify({ ...plain, key: record.key });
  assert.equal(await codeOf(() => entry.readEntry(named)), 'entry/key');
  const { canonicalText } = ctx.lib.canonical;
  const old = canonicalText({ ...record, membershipHead: alice.userId });
  assert.equal(await codeOf(() => entry.readEntry(old)), 'entry/fields');
});

test('an entry counts while its device is a full device', async () => {
  const ctx = await setup();
  const { entry, alice } = ctx;
  await alice.add('b', 'full', 2);
  await alice.add('s', 'storage', 2);
  const { written } = await sealed(ctx, 'b');
  const parsed = entry.readEntry(written.text);
  await alice.remove('b', 5);
  const state = alice.state();
  assert.equal((await entry.verifyListEntry(parsed, state, 3)).kind, 'full');
  assert.equal((await entry.verifyListEntry(parsed, state, 5)).kind, 'full');
  const late = await codeOf(() => entry.verifyListEntry(parsed, state, 6));
  assert.equal(late, 'entry/denied');
  const now = await codeOf(() => entry.verifyListEntry(parsed, state));
  assert.equal(now, 'entry/denied');
  const early = await codeOf(() => entry.verifyListEntry(parsed, state, 1));
  assert.equal(early, 'entry/denied');
  const stored = await sealed(ctx, 's');
  const storage = entry.readEntry(stored.written.text);
  const code = await codeOf(() => entry.verifyListEntry(storage, state, 3));
  assert.equal(code, 'entry/denied');
});

test('the signature covers the header and the body', async () => {
  const ctx = await setup();
  const { entry, alice, bob } = ctx;
  const { written } = await sealed(ctx);
  const record = JSON.parse(written.text);
  const changed = entry.readEntry(JSON.stringify({ ...record, seen: 7 }));
  const state = alice.state();
  const code = await codeOf(() => entry.verifyListEntry(changed, state, 1));
  assert.equal(code, 'entry/signature');
  const parsed = entry.readEntry(written.text);
  const other = await codeOf(() =>
    entry.verifyListEntry(parsed, bob.state(), 1),
  );
  assert.equal(other, 'entry/unknown-sender');
  const none = await codeOf(() => entry.verifyListEntry(parsed, null, 1));
  assert.equal(none, 'entry/unknown-sender');
  const ref = { seq: 3, hash: 'ab'.repeat(32) };
  const { canonicalText } = ctx.lib.canonical;
  const moved = canonicalText({ ...record, record: ref });
  const unsigned = entry.readEntry(moved);
  const signed = await codeOf(() => entry.verifyListEntry(unsigned, state, 1));
  assert.equal(signed, 'entry/signature');
});

test('an entry names the node record its device checked', async () => {
  const ctx = await setup();
  const { entry, alice } = ctx;
  const { written } = await sealed(ctx);
  const record = JSON.parse(written.text);
  assert.equal(record.record, null);
  const ref = { seq: 12, hash: 'cd'.repeat(32) };
  const clear = await entry.createListEntry({
    ...author(alice, 'a'),
    scope: ORDINARY,
    type: 'message',
    body: message('plain'),
    record: ref,
  });
  const parsed = entry.readEntry(clear.text);
  assert.deepEqual(parsed.header.record, ref);
  await entry.verifyListEntry(parsed, alice.state(), 1);
  const plain = JSON.parse(clear.text);
  const wrong = [
    { seq: '12', hash: ref.hash },
    { seq: 12, hash: 'cd' },
    { seq: 12, hash: ref.hash, level: 'day' },
    'cd'.repeat(32),
  ];
  for (const item of wrong) {
    const text = ctx.lib.canonical.canonicalText({ ...plain, record: item });
    assert.equal(await codeOf(() => entry.readEntry(text)), 'entry/header');
  }
  const rest = { ...plain };
  delete rest.record;
  const missing = JSON.stringify(rest);
  assert.equal(await codeOf(() => entry.readEntry(missing)), 'entry/fields');
});

test('a file item names its own key and its details', async () => {
  const ctx = await setup();
  const { entry, lists, alice, bob } = ctx;
  const made = await lists.makeChatKey(CLOSED, [alice, bob].map(memberOf));
  const key = { commit: made.body.commit, material: made.key };
  const digest = (char) => char.repeat(64);
  const fileKey = ctx.lib.canonical.b64u(new Uint8Array(32).fill(7));
  const file = (extra) => ({
    blob: digest('a'),
    key: fileKey,
    details: digest('d'),
    name: 'a.mp4',
    mime: 'video/mp4',
    size: 10,
    ...extra,
  });
  const write = (scope, files, blobs, sealing = key) => {
    const options = {
      ...author(alice, 'a'),
      scope,
      type: 'message',
      body: { ...message('a file'), files },
      blobs,
    };
    if (sealing === null) return entry.createListEntry(options);
    return entry.sealListEntry({ ...options, key: sealing });
  };
  const both = [digest('a'), digest('d')];
  const written = await write(CLOSED, [file()], both);
  const parsed = entry.readEntry(written.text);
  const body = await entry.openEntry(parsed, made.key);
  assert.deepEqual(entry.filesOf(body), [file()]);
  const plain = file({ key: '', details: '' });
  const open = await write(ORDINARY, [plain], [digest('a')], null);
  assert.equal(entry.readEntry(open.text).body.files[0].key, '');
  const refused = async (scope, files, blobs, sealing, code) => {
    const task = () => write(scope, files, blobs, sealing);
    assert.equal(await codeOf(task), code);
  };
  await refused(CLOSED, [file({ key: '' })], both, key, 'entry/files');
  await refused(ORDINARY, [file()], both, null, 'entry/files');
  await refused(CLOSED, [file({ key: 'short' })], both, key, 'entry/files');
  await refused(CLOSED, [file({ details: 'x' })], both, key, 'entry/files');
  const bare = { ...file() };
  delete bare.details;
  await refused(CLOSED, [bare], both, key, 'entry/files');
  await refused(CLOSED, [file()], [digest('a')], key, 'entry/blobs');
});

test('the fixed list entries are read, checked and opened', async () => {
  const fixture = require('./fixtures/multi-device/list-entry.json');
  const lib = await build.load();
  const entry = await import(`${STATIC}chat-entry.js`);
  const lists = await import(`${STATIC}list-keys.js`);
  const alice = await lib.list.replay(
    fixture.alice.texts,
    fixture.alice.periods,
  );
  const bob = await lib.list.replay(fixture.bob.texts, fixture.bob.periods);
  const keys = entry.readEntry(fixture.keys);
  lists.checkKeys(keys.body, { members: [alice.userId, bob.userId] });
  await entry.verifyListEntry(keys, alice, 2);
  const parsed = entry.readEntry(fixture.message);
  assert.equal(parsed.header.key, keys.body.commit);
  assert.equal(keys.header.record, null);
  assert.equal(parsed.header.record.seq, 7);
  await entry.verifyListEntry(parsed, alice, 2);
  const material = lib.canonical.unb64u(fixture.key, 32);
  assert.equal(await lists.commitOf(fixture.scope, material), keys.body.commit);
  const body = await entry.openEntry(parsed, material);
  assert.equal(body.content, 'fixture');
  const profile = entry.readEntry(fixture.profile);
  assert.equal(profile.header.key, keys.body.commit);
  assert.equal(profile.header.parts, 3);
  await entry.verifyListEntry(profile, alice, 2);
  const shown = await entry.openEntry(profile, material);
  const names = [shown.picture.blob, shown.picture.details].sort();
  assert.deepEqual(profile.header.blobs, names);
});
