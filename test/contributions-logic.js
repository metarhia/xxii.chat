'use strict';

const { test } = require('node:test');
const { projection } = require('./fixtures/multi-device/replica.js');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);
const LEGACY = '00000000-0000-4000-8000-0000000000d1';

const load = async () => {
  const crdt = await import(`${STATIC}globalstorage.js`);
  const chat = await import(`${STATIC}chat.js`);
  const voting = await import(`${STATIC}voting.js`);
  return { chat, voting, replica: projection(crdt) };
};

const react = (lib, author, active = true, reaction = 'like') =>
  lib.chat.setReaction(lib.replica, {
    chat: 'general',
    message: 'm1',
    author,
    reaction,
    active,
  });

const vote = async (lib, author, occurrence = 0) => {
  const choice = { label: 'Yes', occurrence };
  const id = await lib.voting.voteIdOf('m1', author, choice);
  lib.chat.setVote(lib.replica, id, {
    chat: 'general',
    message: 'm1',
    author,
    ...choice,
    active: true,
  });
};

const countOf = (lib) => {
  const options = lib.voting.votesOf(lib.replica, 'general', ALICE);
  return options.get('m1')?.[0]?.count ?? 0;
};

test('two devices of one user write one reaction record', async () => {
  const lib = await load();
  react(lib, ALICE);
  react(lib, ALICE);
  react(lib, BOB);
  assert.equal([...lib.replica.keys('reaction')].length, 2);
  const found = lib.chat.reactionsOf(lib.replica, 'general');
  assert.equal(found.get('m1').get('like').size, 2);
});

test('votes from several devices of a user are one vote', async () => {
  const lib = await load();
  await vote(lib, ALICE);
  await vote(lib, ALICE);
  await vote(lib, BOB);
  assert.equal(countOf(lib), 2);
  const [tally] = lib.voting.votesOf(lib.replica, 'general', ALICE).get('m1');
  assert.equal(tally.checked, true);
});

test('equal vote labels keep distinct tallies in encounter order', async () => {
  const lib = await load();
  await vote(lib, BOB, 1);
  await vote(lib, ALICE);
  await vote(lib, BOB);
  const votes = lib.voting.votesOf(lib.replica, 'general', ALICE).get('m1');
  assert.deepEqual(
    votes.map((v) => [v.occurrence, v.count, v.checked]),
    [
      [1, 1, false],
      [0, 2, true],
    ],
  );
});

test('per replica counters never feed the totals', async () => {
  const lib = await load();
  react(lib, BOB);
  const counter = {
    id: 'c1',
    entity: 'message',
    target: 'm1',
    data: { reactions: { like: { $counter: { r1: 5, r2: 7 } } } },
  };
  lib.replica.merge([counter]);
  const found = lib.chat.reactionsOf(lib.replica, 'general');
  assert.equal(found.get('m1').get('like').size, 1);
});

test('unread counts skip records of the active identity', async () => {
  const lib = await load();
  const make = (id, author, timestamp) =>
    lib.chat.createMessage(lib.replica, {
      id,
      chat: 'general',
      author,
      nick: 'n',
      content: id,
      timestamp,
    });
  make('a', ALICE, 10);
  make('b', LEGACY, 11);
  make('c', BOB, 12);
  const readAt = () => 0;
  const plain = lib.chat.unreadOf(lib.replica, ALICE, readAt);
  assert.equal(plain.get('general'), 2);
});
