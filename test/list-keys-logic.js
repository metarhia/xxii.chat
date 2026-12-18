'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const loadLists = () => import('../application/static/list-keys.js');
const loadAccounts = () => import('../application/static/account-keys.js');
const loadSuite = () => import('../application/static/suite.js');
const loadHpke = () => import('../application/static/hpke.js');
const loadCanonical = () => import('../application/static/canonical.js');

const SCOPE = 'group:chat:team';
const OTHER_SCOPE = 'group:chat:other';

const codeOf = async (task) => {
  try {
    await task();
    return '';
  } catch (error) {
    return error.code ?? error.message;
  }
};

const setup = async () => {
  const lists = await loadLists();
  const accounts = await loadAccounts();
  const suite = await loadSuite();
  const hpke = await loadHpke();
  const canonical = await loadCanonical();
  const account = async (fill, number) => {
    const seed = suite.randomBytes(32);
    const userId = fill.repeat(64);
    const publicKey = await accounts.publicOfSeed(seed);
    const pairOf = async (named) => {
      if (named !== number) throw new Error('unknown number');
      return accounts.pairOfSeed(seed);
    };
    return { userId, number, public: publicKey, pairOf };
  };
  const members = [await account('c', 2), await account('a', 0)];
  members.push(await account('b', 5));
  return { lists, suite, hpke, canonical, members };
};

const openFor = (lists, body, member, scope = SCOPE) => {
  const options = { scope, userId: member.userId, pairOf: member.pairOf };
  return lists.openChatKey(body, options);
};

test('a chat key opens for every member account', async () => {
  const { lists, members } = await setup();
  const { body, key } = await lists.makeChatKey(SCOPE, members);
  const ids = body.envelopes.map((item) => item[0]);
  assert.deepEqual(ids, ids.toSorted());
  assert.equal(body.broken, '');
  assert.equal(body.commit, await lists.commitOf(SCOPE, key));
  for (const member of members) {
    assert.deepEqual(await openFor(lists, body, member), key);
  }
});

test('the accounts of a key are checked against the members', async () => {
  const { lists, members } = await setup();
  const { body } = await lists.makeChatKey(SCOPE, members);
  const ids = members.map((member) => member.userId);
  const numbers = new Map(members.map((item) => [item.userId, item.number]));
  const check = (value, options) =>
    codeOf(() => lists.checkKeys(value, options));
  assert.equal(await check(body, { members: ids }), '');
  assert.equal(await check(body, { members: ids, numbers }), '');
  const fewer = { members: ids.slice(1) };
  assert.equal(await check(body, fewer), 'keys/members');
  const newer = new Map(numbers).set(ids[0], 9);
  const stale = { members: ids, numbers: newer };
  assert.equal(await check(body, stale), 'keys/members');
  const reversed = { ...body, envelopes: body.envelopes.toReversed() };
  assert.equal(await check(reversed, { members: ids }), 'keys/shape');
  const extra = { ...body, more: true };
  assert.equal(await check(extra, { members: ids }), 'keys/shape');
  const broken = { ...body, broken: 'x' };
  assert.equal(await check(broken, { members: ids }), 'keys/shape');
  const empty = { ...body, envelopes: [] };
  assert.equal(await check(empty, { members: [] }), 'keys/shape');
});

test('an envelope opens only in its chat and under its commit', async () => {
  const { lists, members } = await setup();
  const first = await lists.makeChatKey(SCOPE, members);
  const second = await lists.makeChatKey(SCOPE, members);
  const member = members[1];
  assert.equal(await openFor(lists, first.body, member, OTHER_SCOPE), null);
  const swapped = { ...first.body, commit: second.body.commit };
  assert.equal(await openFor(lists, swapped, member), null);
  const index = first.body.envelopes.findIndex(
    (item) => item[0] === member.userId,
  );
  const envelopes = first.body.envelopes.with(
    index,
    second.body.envelopes[index],
  );
  const mixed = { ...first.body, envelopes };
  assert.equal(await openFor(lists, mixed, member), null);
});

test('a key that does not match its commit is not used', async () => {
  const { lists, suite, hpke, canonical, members } = await setup();
  const { body } = await lists.makeChatKey(SCOPE, members);
  const member = members[0];
  const wrong = suite.randomBytes(32);
  const { userId, number } = member;
  const fields = { scope: SCOPE, userId, number, commit: body.commit };
  const info = canonical.domainBytes('chat-key', canonical.canonical(fields));
  const target = canonical.unb64u(member.public, 32);
  const empty = new Uint8Array(0);
  const sealed = await hpke.sealBase(target, info, empty, wrong);
  const enc = canonical.b64u(sealed.enc);
  const ct = canonical.b64u(sealed.ct);
  const envelopes = body.envelopes.map((item) =>
    item[0] === userId ? [userId, number, enc, ct] : item,
  );
  const given = { ...body, envelopes };
  assert.equal(await openFor(lists, given, member), null);
});

test('an account without an envelope cannot open the key', async () => {
  const { lists, members } = await setup();
  const { body } = await lists.makeChatKey(SCOPE, members.slice(1));
  const code = await codeOf(() => openFor(lists, body, members[0]));
  assert.equal(code, 'keys/absent');
});

test('a declared broken key is named by its commit', async () => {
  const { lists, members } = await setup();
  const first = await lists.makeChatKey(SCOPE, members);
  const next = await lists.makeChatKey(SCOPE, members, first.body.commit);
  const ids = members.map((member) => member.userId);
  assert.equal(next.body.broken, first.body.commit);
  lists.checkKeys(next.body, { members: ids });
});

test('the fixed keys entries open with the fixed account seeds', async () => {
  const fixture = require('./fixtures/multi-device/chat-keys.json');
  const lists = await loadLists();
  const accounts = await loadAccounts();
  const canonical = await loadCanonical();
  const ids = fixture.accounts.map((item) => item.member.userId);
  for (const entry of fixture.keys) {
    lists.checkKeys(entry.body, { members: ids });
    const key = canonical.unb64u(entry.key, 32);
    assert.equal(entry.body.commit, await lists.commitOf(fixture.scope, key));
    for (const item of fixture.accounts) {
      const seed = canonical.unb64u(item.seed, 32);
      assert.equal(await accounts.publicOfSeed(seed), item.member.public);
      const pairOf = () => accounts.pairOfSeed(seed);
      const options = { scope: fixture.scope, userId: item.member.userId };
      const opened = await lists.openChatKey(entry.body, {
        ...options,
        pairOf,
      });
      assert.deepEqual(opened, key);
    }
  }
  assert.equal(fixture.keys[1].body.broken, fixture.keys[0].body.commit);
});

test('a key is made for every member or not at all', async () => {
  const { lists, members, canonical } = await setup();
  const zero = canonical.b64u(new Uint8Array(32));
  const given = members.concat({
    userId: 'd'.repeat(64),
    number: 0,
    public: zero,
  });
  const code = await codeOf(() => lists.makeChatKey(SCOPE, given));
  assert.equal(code, 'keys/public');
});
