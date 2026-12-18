'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const CHAT = 'chat:open:GeneralGeneralGeneralA';

const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);

const load = async () => {
  const chat = await import(`${STATIC}chat.js`);
  const voting = await import(`${STATIC}voting.js`);
  const { ChatWindow } = await import(`${STATIC}chat-window.js`);
  return { chat, voting, ChatWindow };
};

const entry = (seq, type, userId, body, target = '') => ({
  chat: CHAT,
  seq,
  period: 0,
  opId: `op${seq}`,
  type,
  target,
  userId,
  deviceId: `device${seq}`,
  body,
  status: 'confirmed',
  code: '',
});

const message = entry(1, 'message', ALICE, {
  nick: 'Alice',
  content: '- [ ] Yes',
  mentions: [],
  timestamp: 1,
});

const react = (seq, userId, reactions) =>
  entry(seq, 'react', userId, { reactions }, 'op1');

const vote = (seq, userId, occurrences) => {
  const choices = occurrences.map((occurrence) => ({
    label: 'Yes',
    occurrence,
  }));
  return entry(seq, 'vote', userId, { choices }, 'op1');
};

const windowOf = (lib, changes) =>
  lib.ChatWindow.of(CHAT, [message, ...changes]);

test('two devices of one account make one reaction', async () => {
  const lib = await load();
  const window = windowOf(lib, [
    react(2, ALICE, ['like']),
    react(3, ALICE, ['like']),
    react(4, BOB, ['like']),
  ]);
  assert.equal([...window.keys('reaction')].length, 2);
  const found = lib.chat.reactionsOf(window, CHAT);
  assert.equal(found.get('op1').get('like').size, 2);
});

test('a later reaction set of an account replaces the earlier', async () => {
  const lib = await load();
  const window = windowOf(lib, [
    react(2, ALICE, ['like', 'fire']),
    react(3, BOB, ['fire']),
    react(4, ALICE, []),
  ]);
  const found = lib.chat.reactionsOf(window, CHAT).get('op1');
  assert.equal(found.has('like'), false);
  assert.deepEqual([...found.get('fire')], [BOB]);
});

test('votes from several devices of an account are one vote', async () => {
  const lib = await load();
  const window = windowOf(lib, [
    vote(2, ALICE, [0]),
    vote(3, ALICE, [0]),
    vote(4, BOB, [0]),
  ]);
  const tallies = lib.voting.votesOf(window, CHAT, ALICE).get('op1');
  assert.equal(tallies.length, 1);
  assert.equal(tallies[0].count, 2);
  assert.equal(tallies[0].checked, true);
});

test('equal vote labels keep distinct tallies in encounter order', async () => {
  const lib = await load();
  const window = windowOf(lib, [
    vote(2, BOB, [1]),
    vote(3, ALICE, [0]),
    vote(4, BOB, [1, 0]),
  ]);
  const votes = lib.voting.votesOf(window, CHAT, ALICE).get('op1');
  assert.deepEqual(
    votes.map((item) => [item.occurrence, item.count, item.checked]),
    [
      [1, 1, false],
      [0, 2, true],
    ],
  );
});
