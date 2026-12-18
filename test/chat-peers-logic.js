'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const WAIT_MS = 20000;

const FAST = {
  set: (task) => setTimeout(task, 0),
  clear: (id) => clearTimeout(id),
};

const load = async () => ({
  lib: await build.load(),
  peers: await import(`${STATIC}chat-peers.js`),
  entry: await import(`${STATIC}chat-entry.js`),
  keys: await import(`${STATIC}list-keys.js`),
  ids: await import(`${STATIC}ids.js`),
});

const network = () => {
  const devices = new Map();
  const frames = [];
  const queue = [];
  let isPaused = false;
  let busy = 0;
  let stamp = performance.now();
  const deliver = (from, to, text) => {
    busy++;
    setImmediate(async () => {
      try {
        await devices.get(to)?.frame({ from, text });
      } finally {
        busy--;
        stamp = performance.now();
      }
    });
  };
  const sender = (from) => (to, text) => {
    frames.push({ from, to, frame: JSON.parse(text) });
    if (isPaused) queue.push([from, to, text]);
    else deliver(from, to, text);
    return true;
  };
  const link = async (...members) => {
    isPaused = true;
    for (const one of members) {
      const others = members.filter((other) => other !== one);
      const list = others.map(({ deviceId, userId }) => ({ deviceId, userId }));
      await one.peers.devices({ devices: list });
    }
    isPaused = false;
    for (const args of queue.splice(0)) deliver(...args);
  };
  const isBusy = (ms) => busy > 0 || performance.now() - stamp < ms;
  const quiet = async (ms = 60) => {
    const deadline = performance.now() + WAIT_MS;
    while (isBusy(ms)) {
      assert.ok(performance.now() < deadline, 'the exchange does not end');
      await delay(5);
    }
  };
  const until = async (check) => {
    const deadline = performance.now() + WAIT_MS;
    while (!check()) {
      assert.ok(performance.now() < deadline, 'never reached');
      await delay(5);
    }
    await quiet();
  };
  const offers = (to) =>
    frames.filter((item) => item.to === to && item.frame.t === 'offer');
  const close = () => {
    for (const item of devices.values()) item.peers.close();
  };
  return { devices, frames, sender, link, quiet, until, offers, close };
};

const world = async () => {
  const m = await load();
  const alice = await build.createUser(m.lib, 'peers-alice');
  await alice.add('b');
  await alice.add('c');
  const bob = await build.createUser(m.lib, 'peers-bob');
  const carol = await build.createUser(m.lib, 'peers-carol');
  const users = [alice, bob, carol];
  const accounts = new Map(users.map((user) => [user.userId, user]));
  return { m, alice, bob, carol, accounts, net: network(), shared: 0 };
};

const opOf = (text) => JSON.parse(text).opId;

const scopeOf = (text) => JSON.parse(text).scope;

const peerDeviceOf = (w) => async (userId, deviceId) => {
  const devices = w.accounts.get(userId)?.state().devices ?? [];
  const isPresent = (item) => item.deviceId === deviceId && item.removed === 0;
  const found = devices.find(isPresent);
  return found === undefined ? null : { userId, kind: found.kind };
};

const verifierOf = (w, verified) => async (parsed) => {
  verified.push(parsed.text);
  const account = w.accounts.get(parsed.header.userId);
  return w.m.entry.verifyListEntry(parsed, account.state());
};

const device = (w, user, label, extra = {}) => {
  const deviceId = user.devices[label].deviceId;
  const offered = [];
  const kept = new Map();
  const keeps = [];
  const roster = new Map();
  const blocked = new Set();
  const reached = [];
  const reported = [];
  const verified = [];
  const delivered = [];
  const lists = {
    offers: async () => offered.slice(),
    keep: async (from, items) => {
      keeps.push({ from, items });
      kept.set(from, items);
      return items.map((item) => item.opId);
    },
    delivered: async (chat, ops) => delivered.push({ chat, ops }),
    member: async (chat, userId) => roster.get(chat)?.get(userId) ?? null,
    verify: verifierOf(w, verified),
  };
  const peers = w.m.peers.createChatPeers({
    local: () => ({ userId: user.userId, deviceId }),
    peerDevice: peerDeviceOf(w),
    isBlocked: async (userId) => blocked.has(userId),
    lists,
    send: w.net.sender(deviceId),
    reach: (scope) => reached.push(scope),
    report: (error) => reported.push(error),
    timers: FAST,
    ...extra,
  });
  const offer = (text, keys = null) => {
    const item = { chat: scopeOf(text), opId: opOf(text), text, keys };
    offered.push({ ...item, shared: ++w.shared });
  };
  const withdraw = (text) => {
    const index = offered.findIndex((item) => item.text === text);
    offered.splice(index, 1);
  };
  const keptOf = (from) =>
    (kept.get(from.deviceId) ?? []).map((item) => item.text);
  const member = (chat, userId, role) => {
    const known = roster.get(chat) ?? new Map();
    known.set(userId, { role, since: 1 });
    roster.set(chat, known);
  };
  const self = {
    ...{ deviceId, userId: user.userId, peers, blocked, reached, reported },
    ...{ keeps, verified, offer, withdraw, keptOf, member, delivered, lists },
    frame: (args) => peers.frame(args),
  };
  w.net.devices.set(deviceId, self);
  return self;
};

const message = (content) => ({ content, nick: 'nick', timestamp: 1 });

const authorOf = (user, label) => ({
  userId: user.userId,
  deviceId: user.devices[label].deviceId,
  signPrivate: user.devices[label].keys.signPrivate,
});

const write = async (w, user, label, scope, content, options = {}) => {
  const { type = 'message', key = null, opId } = options;
  const body = options.body ?? message(content);
  const args = { ...authorOf(user, label), scope, type, body, opId, key };
  const { createListEntry, sealListEntry } = w.m.entry;
  const made = key === null ? createListEntry(args) : sealListEntry(args);
  return (await made).text;
};

const memberOf = (user) => {
  const state = user.state();
  return { userId: user.userId, number: state.number, public: state.public };
};

const chatKey = async (w, scope, users) => {
  const made = await w.m.keys.makeChatKey(scope, users.map(memberOf));
  const key = { commit: made.body.commit, material: made.key };
  return { body: made.body, key };
};

const keysText = (w, user, scope, made) => {
  const options = { type: 'keys', body: made.body };
  return write(w, user, 'a', scope, '', options);
};

const directOf = (w, left, right) =>
  `direct:${w.m.ids.conversationIdOf(left.userId, right.userId)}`;

const chatIn = (w, mode) => `chat:${mode}:${w.m.ids.randomId()}`;

const offerText = (round, texts) => {
  const items = texts.map((entry) => ({ entry, keys: null }));
  return JSON.stringify({ t: 'offer', round, items, last: true });
};

const sorted = (list) => list.toSorted();

test('own entries go to own devices and to participants only', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const b = device(w, w.alice, 'b');
  const bob = device(w, w.bob, 'a');
  const carol = device(w, w.carol, 'a');
  const rostered = chatIn(w, 'ordinary');
  const open = chatIn(w, 'open');
  for (const one of [a, b, bob]) {
    one.member(rostered, w.alice.userId, 'member');
    one.member(rostered, w.bob.userId, 'member');
  }
  const toBob = directOf(w, w.alice, w.bob);
  const toCarol = directOf(w, w.alice, w.carol);
  const bobKey = (await chatKey(w, toBob, [w.alice, w.bob])).key;
  const carolKey = (await chatKey(w, toCarol, [w.alice, w.carol])).key;
  const texts = {
    bob: await write(w, w.alice, 'a', toBob, 'bob', { key: bobKey }),
    carol: await write(w, w.alice, 'a', toCarol, 'carol', { key: carolKey }),
    rostered: await write(w, w.alice, 'a', rostered, 'rostered'),
    open: await write(w, w.alice, 'a', open, 'open'),
  };
  for (const text of Object.values(texts)) a.offer(text);
  const fromB = await write(w, w.alice, 'b', open, 'from b');
  b.offer(fromB);
  await w.net.link(a, b, bob, carol);
  await w.net.until(
    () =>
      b.keptOf(a).length === 4 &&
      bob.keptOf(a).length === 2 &&
      carol.keptOf(a).length === 1 &&
      a.keptOf(b).length === 1,
  );
  assert.deepEqual(sorted(b.keptOf(a)), sorted(Object.values(texts)));
  assert.deepEqual(sorted(bob.keptOf(a)), sorted([texts.bob, texts.rostered]));
  assert.deepEqual(carol.keptOf(a), [texts.carol]);
  assert.deepEqual(a.keptOf(b), [fromB]);
  assert.deepEqual(bob.keptOf(b), []);
  const toOthers = [bob, carol].flatMap((one) => w.net.offers(one.deviceId));
  const given = toOthers.flatMap((item) =>
    item.frame.items.map((pair) => pair.entry),
  );
  assert.equal(given.includes(texts.open), false);
  assert.equal(given.includes(fromB), false);
  const reported = [a, b, bob, carol].flatMap((one) => one.reported);
  assert.deepEqual(reported, []);
});

test('a receiver keeps checked entries of their author only', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const b = device(w, w.alice, 'b');
  const open = chatIn(w, 'open');
  const rostered = chatIn(w, 'ordinary');
  b.member(rostered, w.alice.userId, 'reader');
  const own = [];
  for (let i = 0; i < 70; i++) {
    own.push(await write(w, w.alice, 'a', open, `${i}`));
  }
  const carried = await write(w, w.alice, 'c', open, 'through a');
  const signed = JSON.parse(await write(w, w.alice, 'a', open, 'changed'));
  const body = { ...signed.body, nick: 'x' };
  const forged = JSON.stringify({ ...signed, body });
  const byReader = await write(w, w.alice, 'a', rostered, 'reader');
  const add = [{ userId: w.bob.userId, role: 'member' }];
  const change = { prior: 1, add, remove: [] };
  const options = { type: 'members', body: change };
  const roster = await write(w, w.alice, 'a', rostered, '', options);
  const texts = [carried, forged, byReader, roster].concat(own);
  const devices = [{ deviceId: a.deviceId, userId: a.userId }];
  await b.peers.devices({ devices });
  const text = offerText(1, texts);
  assert.equal(await b.frame({ from: a.deviceId, text }), true);
  const { PER_CHAT } = w.m.peers;
  assert.deepEqual(b.keptOf(a), own.slice(0, PER_CHAT));
  const kept = b.keeps.at(-1).items;
  assert.ok(kept.every((item) => item.userId === w.alice.userId));
  assert.ok(kept.every((item) => item.chat === open));
  const other = { from: w.bob.devices.a.deviceId, text };
  assert.equal(await b.frame(other), false);
});

test('an entry comes with the waiting key it names', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const bob = device(w, w.bob, 'a');
  const users = [w.alice, w.bob];
  const direct = directOf(w, w.alice, w.bob);
  const given = await chatKey(w, direct, users);
  const other = await chatKey(w, direct, users);
  const named = await keysText(w, w.alice, direct, given);
  const unnamed = await keysText(w, w.alice, direct, other);
  const { key } = given;
  const sealed = await write(w, w.alice, 'a', direct, 'sealed', { key });
  const wrong = await write(w, w.alice, 'a', direct, 'wrong', { key });
  const closed = chatIn(w, 'closed');
  for (const one of [a, bob]) {
    for (const user of users) one.member(closed, user.userId, 'member');
  }
  const shared = await chatKey(w, closed, users);
  const keys = await keysText(w, w.alice, closed, shared);
  const options = { key: shared.key };
  const inClosed = await write(w, w.alice, 'a', closed, 'closed', options);
  a.offer(sealed, named);
  a.offer(wrong, unnamed);
  a.offer(unnamed);
  a.offer(inClosed, keys);
  await w.net.link(a, bob);
  await w.net.until(() => bob.keeps.length > 0);
  assert.deepEqual(bob.keptOf(a), [named, sealed, keys, inClosed]);
  const ops = [opOf(named), opOf(sealed)];
  assert.deepEqual(a.delivered, [{ chat: direct, ops }]);
});

test('only receipts from the right contact count', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a', { now: () => 0 });
  const b = device(w, w.alice, 'b');
  const bob = device(w, w.bob, 'a');
  const carol = device(w, w.carol, 'a');
  await a.peers.devices({ devices: [b, bob, carol] });
  const chat = directOf(w, w.alice, w.bob);
  const { key } = await chatKey(w, chat, [w.alice, w.bob]);
  const text = await write(w, w.alice, 'a', chat, 'hello', { key });
  const opId = opOf(text);
  a.peers.direct({ chat, opId, text, keys: null });
  const answer = (from, ops) => {
    const text = JSON.stringify({ t: 'ack', ops });
    return a.frame({ from: from.deviceId, text });
  };
  await answer(b, [opId]);
  await answer(carol, [opId]);
  const unknown = () => w.m.ids.randomId();
  const many = Array.from({ length: w.m.peers.PER_CHAT }, unknown);
  assert.equal(await answer(bob, [...many, opId]), false);
  assert.equal(await answer(bob, ['bad', opId]), false);
  for (let i = 0; i < 100; i++) await answer(bob, many);
  const sent = w.net.frames.filter(({ frame }) => frame.t === 'direct');
  const targets = sent.map((item) => item.to);
  assert.deepEqual(sorted(targets), sorted([b.deviceId, bob.deviceId]));
  assert.deepEqual(a.delivered, []);
  await answer(bob, [unknown(), opId, opId]);
  await answer(bob, [opId]);
  assert.deepEqual(a.delivered, [{ chat, ops: [opId] }]);
  for (let i = 0; i < 20; i++) await answer(bob, many);
  assert.equal(await answer(bob, many), false);
  assert.deepEqual(a.reported, []);
});

test('a block after sending stops receipts and further sends', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const bob = device(w, w.bob, 'a');
  const chat = directOf(w, w.alice, w.bob);
  const { key } = await chatKey(w, chat, [w.alice, w.bob]);
  const text = await write(w, w.alice, 'a', chat, 'hello', { key });
  const opId = opOf(text);
  await a.peers.devices({ devices: [bob] });
  const item = { chat, opId, text, keys: null };
  a.peers.direct(item);
  await w.net.until(() => w.net.frames.some((f) => f.frame.t === 'direct'));
  a.blocked.add(bob.userId);
  const ack = JSON.stringify({ t: 'ack', ops: [opId] });
  await a.frame({ from: bob.deviceId, text: ack });
  assert.deepEqual(a.delivered, []);
  const count = w.net.frames.length;
  a.peers.direct(item);
  await w.net.quiet();
  assert.equal(w.net.frames.length, count);
});

test('a block during verification stops the entry and reply', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const bob = device(w, w.bob, 'a');
  const chat = directOf(w, w.alice, w.bob);
  const { key } = await chatKey(w, chat, [w.alice, w.bob]);
  const entry = await write(w, w.alice, 'a', chat, 'hello', { key });
  await bob.peers.devices({ devices: [a] });
  const give = (text) => bob.frame({ from: a.deviceId, text });
  const pair = { t: 'direct', entry, keys: null };
  const forged = JSON.stringify({ ...JSON.parse(entry), seen: 9 });
  await give(JSON.stringify({ ...pair, entry: forged }));
  assert.deepEqual(bob.keeps, []);
  bob.lists.keep = async () => [];
  await give(JSON.stringify(pair));
  await bob.peers.recheck();
  const verify = bob.lists.verify;
  const checking = Promise.withResolvers();
  const resume = Promise.withResolvers();
  bob.lists.verify = async (parsed) => {
    checking.resolve();
    await resume.promise;
    return verify(parsed);
  };
  const taking = give(JSON.stringify(pair));
  await checking.promise;
  bob.blocked.add(a.userId);
  await bob.peers.recheck();
  resume.resolve();
  await taking;
  assert.deepEqual(bob.keptOf(a), []);
  const sent = w.net.frames.length;
  await bob.peers.devices({ devices: [a] });
  await w.net.quiet();
  assert.equal(w.net.frames.length, sent);
  const answers = w.net.frames.filter(({ frame }) => frame.t === 'ack');
  assert.deepEqual(answers, []);
});

test('what the author no longer offers goes, a link gets all', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const b = device(w, w.alice, 'b');
  const bob = device(w, w.bob, 'a');
  const open = chatIn(w, 'open');
  const direct = directOf(w, w.alice, w.bob);
  const { key } = await chatKey(w, direct, [w.alice, w.bob]);
  const first = await write(w, w.alice, 'a', open, 'first');
  const second = await write(w, w.alice, 'a', open, 'second');
  const toBob = await write(w, w.alice, 'a', direct, 'bob', { key });
  for (const text of [first, second, toBob]) a.offer(text);
  await w.net.link(a, b, bob);
  await w.net.until(() => b.keptOf(a).length === 3);
  a.withdraw(first);
  a.peers.changed();
  await w.net.until(() => b.keptOf(a).length === 2);
  assert.deepEqual(b.keptOf(a), [second, toBob]);
  const sent = w.net.offers(b.deviceId).length;
  a.peers.changed(open);
  await w.net.quiet(100);
  assert.equal(w.net.offers(b.deviceId).length, sent);
  const again = device(w, w.alice, 'b');
  const devices = [{ deviceId: a.deviceId, userId: a.userId }];
  await again.peers.devices({ devices });
  await w.net.until(() => again.keptOf(a).length === 2);
  bob.blocked.add(w.alice.userId);
  await bob.peers.recheck();
  await w.net.until(() => bob.keptOf(a).length === 0);
  const late = offerText(99, [toBob]);
  assert.equal(await bob.frame({ from: a.deviceId, text: late }), false);
});

test('an offer is kept once and in the order of each chat', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const b = device(w, w.alice, 'b');
  const titled = (scope, content) => {
    const body = { ...message(content), title: 'post' };
    return write(w, w.alice, 'a', scope, content, { body });
  };
  const large = 'x'.repeat(65000);
  const feed = chatIn(w, 'open');
  const other = chatIn(w, 'open');
  const first = [];
  const second = [];
  for (let i = 0; i < 40; i++) first.push(await titled(feed, large));
  for (let i = 0; i < 25; i++) second.push(await titled(other, large));
  const late = await titled(other, 'small');
  const last = await titled(feed, 'small');
  for (const text of first.concat(second, late, last)) a.offer(text);
  await w.net.link(a, b);
  await w.net.until(() => b.keeps.length > 0);
  assert.ok(w.net.offers(b.deviceId).length > 1);
  const fromA = b.keeps.filter((item) => item.from === a.deviceId);
  assert.equal(fromA.length, 1);
  const kept = b.keptOf(a);
  const keptSecond = kept.filter((text) => scopeOf(text) === other);
  assert.ok(keptSecond.length < second.length);
  assert.deepEqual(keptSecond, second.slice(0, keptSecond.length));
  assert.equal(kept.includes(late), false);
  const keptFirst = kept.filter((text) => scopeOf(text) === feed);
  assert.deepEqual(keptFirst, first.concat(last));
});

test('a linked contact gets a common chat, not one it left', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const bob = device(w, w.bob, 'a');
  const common = chatIn(w, 'ordinary');
  const left = chatIn(w, 'ordinary');
  const gone = chatIn(w, 'ordinary');
  for (const one of [a, bob]) {
    for (const chat of [common, left, gone]) {
      one.member(chat, w.alice.userId, 'member');
    }
    one.member(common, w.bob.userId, 'member');
  }
  bob.member(left, w.bob.userId, 'member');
  a.member(gone, w.bob.userId, 'member');
  const texts = {
    common: await write(w, w.alice, 'a', common, 'common'),
    left: await write(w, w.alice, 'a', left, 'left'),
    gone: await write(w, w.alice, 'a', gone, 'gone'),
  };
  for (const text of Object.values(texts)) a.offer(text);
  bob.offer(await write(w, w.bob, 'a', left, 'after leaving'));
  await w.net.link(a, bob);
  await w.net.until(
    () =>
      bob.keptOf(a).length === 1 &&
      a.keeps.some((item) => item.from === bob.deviceId),
  );
  assert.deepEqual(bob.keptOf(a), [texts.common]);
  const given = w.net
    .offers(bob.deviceId)
    .flatMap((item) => item.frame.items.map((pair) => pair.entry));
  assert.equal(given.includes(texts.left), false);
  assert.equal(given.includes(texts.gone), true);
  assert.deepEqual(a.keptOf(bob), []);
});

test('only owners and admins name a rostered chat', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const bob = device(w, w.bob, 'a');
  const roles = ['member', 'admin', 'owner'];
  const options = { type: 'about', body: { name: 'Team' } };
  const chats = [];
  const texts = [];
  for (const role of roles) {
    const chat = chatIn(w, 'ordinary');
    for (const one of [a, bob]) one.member(chat, w.bob.userId, 'member');
    bob.member(chat, w.alice.userId, role);
    chats.push(chat);
    texts.push(await write(w, w.alice, 'a', chat, '', options));
  }
  const said = await write(w, w.alice, 'a', chats[0], 'said');
  for (const text of texts.concat(said)) a.offer(text);
  await w.net.link(a, bob);
  await w.net.until(() => bob.keeps.length > 0);
  assert.deepEqual(bob.keptOf(a), texts.slice(1).concat(said));
});

test('a text is verified again only when it changed', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const b = device(w, w.alice, 'b');
  const open = chatIn(w, 'open');
  const first = await write(w, w.alice, 'a', open, 'first');
  const second = await write(w, w.alice, 'a', open, 'second');
  const opId = opOf(first);
  const edited = await write(w, w.alice, 'a', open, 'edited', { opId });
  const devices = [{ deviceId: a.deviceId, userId: a.userId }];
  await b.peers.devices({ devices });
  const give = async (round, texts) => {
    const text = offerText(round, texts);
    assert.equal(await b.frame({ from: a.deviceId, text }), true);
  };
  await give(1, [first, second]);
  assert.deepEqual(b.verified, [first, second]);
  await give(2, [first, second]);
  assert.deepEqual(b.verified, [first, second]);
  await give(3, [edited, second]);
  assert.deepEqual(b.verified, [first, second, edited]);
  assert.deepEqual(b.keptOf(a), [edited, second]);
  await b.peers.recheck();
  await give(4, [edited, second]);
  const again = [first, second, edited, edited, second];
  assert.deepEqual(b.verified, again);
  await w.net.quiet();
});

test('a chat no contact may read asks the mesh once a minute', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const clock = { now: 1, online: false };
  const timing = { now: () => clock.now, online: () => clock.online };
  const a = device(w, w.alice, 'a', timing);
  const own = device(w, w.alice, 'b');
  const bob = device(w, w.bob, 'a');
  const direct = directOf(w, w.alice, w.bob);
  const { key } = await chatKey(w, direct, [w.alice, w.bob]);
  const group = chatIn(w, 'ordinary');
  const open = chatIn(w, 'open');
  a.offer(await write(w, w.alice, 'a', direct, 'to bob', { key }));
  a.offer(await write(w, w.alice, 'a', group, 'to the group'));
  a.offer(await write(w, w.alice, 'a', open, 'to the open chat'));
  const asks = async (count) => {
    await w.net.until(() => a.reached.length >= count);
    await delay(50);
    assert.equal(a.reached.length, count);
  };
  await w.net.link(a, own);
  await asks(2);
  assert.deepEqual(sorted(a.reached), sorted([direct, group]));
  await a.peers.devices({ devices: [own] });
  await asks(2);
  clock.now += 60000;
  await a.peers.devices({ devices: [own] });
  await asks(4);
  for (const one of [a, bob]) {
    one.member(group, w.alice.userId, 'member');
    one.member(group, w.bob.userId, 'member');
  }
  clock.now += 60000;
  await w.net.link(a, own, bob);
  await asks(4);
  clock.now += 60000;
  clock.online = true;
  await a.peers.devices({ devices: [own] });
  await asks(4);
  assert.deepEqual(a.reported, []);
});

test('the mesh is asked for at most 8 chats at a time', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const clock = { now: 1 };
  const a = device(w, w.alice, 'a', { now: () => clock.now });
  const groups = Array.from({ length: 10 }, () => chatIn(w, 'ordinary'));
  for (const group of groups) {
    a.offer(await write(w, w.alice, 'a', group, 'waiting'));
  }
  await a.peers.devices({ devices: [] });
  await w.net.until(() => a.reached.length === 8);
  clock.now += 30000;
  await a.peers.devices({ devices: [] });
  await delay(50);
  assert.equal(a.reached.length, 8);
  clock.now += 30000;
  await a.peers.devices({ devices: [] });
  await w.net.until(() => a.reached.length === 16);
  assert.deepEqual(sorted(a.reached.slice(8, 10)), sorted(groups.slice(8)));
});

test('a device its account no longer lists is left out', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a');
  const c = device(w, w.alice, 'c');
  const open = chatIn(w, 'open');
  const text = await write(w, w.alice, 'c', open, 'from c');
  c.offer(text);
  await w.net.link(a, c);
  await w.net.until(() => a.keptOf(c).length === 1);
  await w.alice.remove('c');
  await a.peers.recheck();
  await w.net.until(() => a.keptOf(c).length === 0);
  const again = offerText(99, [text]);
  assert.equal(await a.frame({ from: c.deviceId, text: again }), false);
});

test('a storage device cannot get or acknowledge a direct text', async (t) => {
  const w = await world();
  t.after(w.net.close);
  const a = device(w, w.alice, 'a', {
    peerDevice: async (userId) => ({ userId, kind: 'storage' }),
  });
  const bob = device(w, w.bob, 'a');
  const chat = directOf(w, w.alice, w.bob);
  const { key } = await chatKey(w, chat, [w.alice, w.bob]);
  const text = await write(w, w.alice, 'a', chat, 'private', { key });
  const opId = opOf(text);
  await a.peers.devices({ devices: [bob] });
  a.peers.direct({ chat, opId, text, keys: null });
  await w.net.quiet();
  assert.equal(
    w.net.frames.some(({ frame }) => frame.entry === text),
    false,
  );
  const ack = JSON.stringify({ t: 'ack', ops: [opId] });
  await a.frame({ from: bob.deviceId, text: ack });
  assert.deepEqual(a.delivered, []);
});
