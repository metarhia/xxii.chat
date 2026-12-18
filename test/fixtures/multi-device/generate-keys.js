'use strict';

const fs = require('node:fs');
const path = require('node:path');

const accounts = require('./account-build.js');

const STATIC = '../../../application/static/';
const SCOPE = 'chat:ordinary:fixtureOrdinaryKeysAbA';
const CLOSED = 'chat:closed:fixtureChatKeysAbcdeAA';

const load = async () => ({
  lists: await import(`${STATIC}list-keys.js`),
  accounts: await import(`${STATIC}account-keys.js`),
  suite: await import(`${STATIC}suite.js`),
  canonical: await import(`${STATIC}canonical.js`),
  entry: await import(`${STATIC}chat-entry.js`),
});

const seedOf = async (lib, label) => {
  const text = lib.canonical.utf8(`chat-keys fixture ${label}`);
  return lib.suite.sha256(text);
};

const accountOf = async (lib, label, number) => {
  const seed = await seedOf(lib, label);
  const userId = lib.canonical.hex(await seedOf(lib, `user ${label}`));
  const publicKey = await lib.accounts.publicOfSeed(seed);
  const member = { userId, number, public: publicKey };
  return { member, seed: lib.canonical.b64u(seed) };
};

const write = (name, value) => {
  const file = path.join(__dirname, name);
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};

const memberOf = (user) => {
  const state = user.state();
  return { userId: user.userId, number: state.number, public: state.public };
};

const listEntries = async (lib) => {
  const base = await accounts.load();
  const alice = await accounts.createUser(base, 'alice');
  const bob = await accounts.createUser(base, 'bob');
  await alice.add('b', 'full', 2);
  const members = [alice, bob].map(memberOf);
  const made = await lib.lists.makeChatKey(CLOSED, members);
  const device = alice.devices.b;
  const author = {
    userId: alice.userId,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
    scope: CLOSED,
  };
  const keys = await lib.entry.createListEntry({
    ...author,
    type: 'keys',
    body: made.body,
  });
  const key = { commit: made.body.commit, material: made.key };
  const body = { content: 'fixture', nick: 'Alice', timestamp: 1 };
  const hash = await seedOf(lib, 'record');
  const record = { seq: 7, hash: lib.canonical.hex(hash) };
  const sealed = await lib.entry.sealListEntry({
    ...author,
    type: 'message',
    body,
    key,
    record,
  });
  const fileKey = lib.canonical.b64u(await seedOf(lib, 'profile file'));
  const picture = {
    blob: lib.canonical.hex(await seedOf(lib, 'profile blob')),
    key: fileKey,
    details: lib.canonical.hex(await seedOf(lib, 'profile details')),
    name: 'alice.jpg',
    mime: 'image/jpeg',
    size: 4096,
  };
  const profile = await lib.entry.sealListEntry({
    ...author,
    type: 'profile',
    body: { picture },
    blobs: [picture.blob, picture.details].sort(),
    parts: 3,
    key,
    record,
  });
  return {
    scope: CLOSED,
    alice: { texts: alice.texts(), periods: alice.periods() },
    bob: { texts: bob.texts(), periods: bob.periods() },
    key: lib.canonical.b64u(made.key),
    keys: keys.text,
    message: sealed.text,
    profile: profile.text,
  };
};

const main = async () => {
  const lib = await load();
  const accounts = [
    await accountOf(lib, 'a', 0),
    await accountOf(lib, 'b', 3),
    await accountOf(lib, 'c', 1),
  ];
  const members = accounts.map((item) => item.member);
  const first = await lib.lists.makeChatKey(SCOPE, members);
  const next = await lib.lists.makeChatKey(SCOPE, members, first.body.commit);
  const { b64u } = lib.canonical;
  const fixture = {
    scope: SCOPE,
    accounts,
    keys: [
      { body: first.body, key: b64u(first.key) },
      { body: next.body, key: b64u(next.key) },
    ],
  };
  write('chat-keys.json', fixture);
  write('list-entry.json', await listEntries(lib));
};

main();
