'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/chat-window.js');

const ROOM = 'chat:open:RoomOneRoomOneRoomOneA';
const GROUP = 'chat:closed:GroupOneGroupOneGroupA';
const POST = 'PostOnePostOnePostOneA';

const message = (seq, extra = {}) => ({
  chat: ROOM,
  seq,
  period: 0,
  opId: `op${seq}`,
  type: 'message',
  target: '',
  userId: 'ada',
  deviceId: 'device',
  body: { nick: 'Ada', content: `text ${seq}`, mentions: [], timestamp: seq },
  status: 'confirmed',
  code: '',
  ...extra,
});

const changeOf = (seq, type, target, body, extra = {}) =>
  message(seq, { type, target: `op${target}`, body, ...extra });

const listOf = (count) =>
  Array.from({ length: count }, (_, index) => message(index + 1));

const unknown = () => {
  const error = new Error('Unknown entry');
  error.code = 'chat/unknown';
  return error;
};

const nodeOf = (entries) => {
  const calls = [];
  const pageOf = (items) => {
    const ids = new Set(items.map((item) => item.opId));
    const isRelated = (item) => !items.includes(item) && ids.has(item.target);
    const top = entries.at(-1)?.seq ?? 0;
    const first = items[0]?.seq ?? 0;
    const last = items.at(-1)?.seq ?? 0;
    return {
      chat: ROOM,
      items,
      related: entries.filter(isRelated),
      head: { seq: top, shown: entries.length, read: 0 },
      missing: [],
      more: { before: first > 1, after: last < top },
    };
  };
  const page = async (args) => {
    calls.push(args);
    const { before, after, around, limit = 50 } = args;
    if (around !== undefined) {
      const index = entries.findIndex((item) => item.opId === around);
      if (index === -1) throw unknown();
      const start = Math.max(0, index - limit / 2);
      return pageOf(entries.slice(start, start + limit));
    }
    if (after !== undefined) {
      const newer = entries.filter((item) => item.seq > after);
      return pageOf(newer.slice(0, limit));
    }
    const older =
      before === undefined
        ? entries
        : entries.filter((item) => item.seq < before);
    return pageOf(older.slice(-limit));
  };
  return { api: { page }, calls, entries };
};

const eventOf = (node, seqs, targets = [], pending = []) => {
  const top = node.entries.at(-1).seq;
  const head = { seq: top, shown: top, read: 0 };
  return { chat: ROOM, head, seqs, targets, pending };
};

const opened = async (node, scope = ROOM) => {
  const { ChatWindow } = await load();
  return new ChatWindow({ api: node.api, scope });
};

const rangeOf = (window) => ({
  first: window.first,
  last: window.last,
  more: window.more,
  size: window.size,
});

test('older pages keep the newest 500 and newer ones the oldest', async () => {
  const node = nodeOf(listOf(700));
  const window = await opened(node);
  assert.equal(await window.newest(), true);
  assert.equal(window.loaded, true);
  assert.deepEqual(rangeOf(window), {
    first: 601,
    last: 700,
    more: { before: true, after: false },
    size: 100,
  });
  for (let step = 0; step < 5; step++) await window.older();
  assert.deepEqual(rangeOf(window), {
    first: 101,
    last: 600,
    more: { before: true, after: true },
    size: 500,
  });
  assert.equal(window.has('op601'), false);
  await window.older();
  assert.deepEqual(rangeOf(window), {
    first: 1,
    last: 500,
    more: { before: false, after: true },
    size: 500,
  });
  assert.equal(await window.older(), false);
  await window.newer();
  assert.deepEqual(rangeOf(window), {
    first: 101,
    last: 600,
    more: { before: true, after: true },
    size: 500,
  });
  assert.equal(window.has('op100'), false);
  assert.equal(window.get('op600').content, 'text 600');
});

test('around loads the page of an entry unless it is shown', async () => {
  const node = nodeOf(listOf(300));
  const window = await opened(node);
  await window.newest();
  assert.equal(await window.around('op5'), true);
  assert.deepEqual(rangeOf(window), {
    first: 1,
    last: 100,
    more: { before: false, after: true },
    size: 100,
  });
  const count = node.calls.length;
  assert.equal(await window.around('op50'), true);
  assert.equal(node.calls.length, count);
  await assert.rejects(window.around('gone'), { code: 'chat/unknown' });
  assert.equal(window.has('op5'), true);
});

test('changes inside the range reload it, outside they wait', async () => {
  const entries = listOf(300);
  const node = nodeOf(entries);
  const window = await opened(node);
  await window.newest();
  entries.push(changeOf(301, 'edit', 250, { content: 'fixed', edited: 9 }));
  await window.apply(eventOf(node, [301], ['op250']));
  assert.equal(window.get('op250').content, 'fixed');
  assert.equal(window.get('op250').edited, 9);
  assert.equal(window.last, 301);

  const early = await opened(node);
  await early.around('op5');
  const count = node.calls.length;
  entries.push(changeOf(302, 'edit', 260, { content: 'again', edited: 10 }));
  await early.apply(eventOf(node, [302], ['op260']));
  assert.equal(node.calls.length, count);
  assert.equal(early.has('op260'), false);
});

test('changes far apart reload two ranges, not all between', async () => {
  const node = nodeOf(listOf(500));
  const window = await opened(node);
  await window.newest();
  await window.older();
  await window.older();
  const count = node.calls.length;
  await window.apply(eventOf(node, [310, 450, 455]));
  const reloads = node.calls.slice(count);
  assert.deepEqual(reloads, [
    { chat: ROOM, after: 309, limit: 1 },
    { chat: ROOM, after: 449, limit: 6 },
  ]);
});

test('accepting a group opens its history without a new entry', async () => {
  const node = nodeOf([]);
  const window = await opened(node);
  await window.newest();
  node.entries.push(...listOf(4));
  await window.apply(eventOf(node, []));
  assert.equal(window.first, 1);
  assert.equal(window.last, 4);
  assert.deepEqual([...window.keys('message')], ['op1', 'op2', 'op3', 'op4']);
});

test('a new entry far ahead loads the newest page again', async () => {
  const entries = listOf(100);
  const node = nodeOf(entries);
  const window = await opened(node);
  await window.newest();
  entries.push(...listOf(400).slice(100));
  const count = node.calls.length;
  await window.apply(eventOf(node, [400]));
  assert.deepEqual(node.calls.slice(count), [{ chat: ROOM, limit: 100 }]);
  assert.equal(window.first, 301);
  assert.equal(window.last, 400);
});

test('reactions and votes are sets per account', async () => {
  const { ChatWindow } = await load();
  const window = ChatWindow.of(ROOM, [
    message(1),
    changeOf(2, 'react', 1, { reactions: ['👍', '🎉'] }),
    changeOf(3, 'react', 1, { reactions: ['👍'] }, { userId: 'bob' }),
    changeOf(4, 'react', 1, { reactions: [] }),
    changeOf(5, 'vote', 1, { choices: [{ label: 'a', occurrence: 0 }] }),
  ]);
  assert.deepEqual([...window.keys('reaction')], ['op1/bob/👍']);
  assert.deepEqual([...window.keys('vote')], ['op1/ada/0/a']);
  const vote = window.get('op1/ada/0/a');
  assert.equal(vote.message, 'op1');
  assert.equal(vote.active, true);
});

test('files of a message are rows with the scope', async () => {
  const { ChatWindow } = await load();
  const file = { blob: 'b'.repeat(64), name: 'a.png', mime: 'image/png' };
  const body = { ...message(1).body, files: [{ ...file, size: 3, width: 2 }] };
  const window = ChatWindow.of(ROOM, [message(1, { body })]);
  assert.deepEqual([...window.keys('file')], ['op1/0']);
  const row = window.get('op1/0');
  assert.equal(row.scope, ROOM);
  assert.equal(row.message, 'op1');
  assert.equal(row.author, 'ada');
  assert.equal(row.width, 2);
  assert.equal(row.height, undefined);
});

test('an entry without its key is an unreadable message', async () => {
  const { ChatWindow } = await load();
  const window = ChatWindow.of(GROUP, [
    message(1, { chat: GROUP, body: null, period: 7200000 }),
    message(2, { chat: GROUP, body: null, code: 'chat/before-joining' }),
    changeOf(3, 'delete', 1, null, { chat: GROUP, period: 7300000 }),
  ]);
  const record = window.get('op1');
  assert.equal(record.unreadable, true);
  assert.equal(record.content, '');
  assert.equal(record.deleted, 7300000);
  assert.equal(window.get('op2').code, 'chat/before-joining');
  assert.deepEqual([...window.keys('message')], ['op1', 'op2']);
});

test('members and about entries are notes of the group', async () => {
  const { ChatWindow } = await load();
  const add = [{ userId: 'ada', role: 'owner' }];
  const window = ChatWindow.of(GROUP, [
    message(1, { chat: GROUP, type: 'members', body: { add, remove: [] } }),
    message(2, { chat: GROUP, type: 'about', body: { name: 'Team' } }),
    message(3, { chat: GROUP, type: 'about', body: null }),
  ]);
  assert.deepEqual([...window.keys('note')], ['op1', 'op2', 'op3']);
  const members = window.get('op1');
  assert.equal(members.type, 'members');
  assert.equal(members.chat, GROUP);
  assert.deepEqual(members.add, add);
  assert.deepEqual(members.remove, []);
  assert.equal(window.get('op2').name, 'Team');
  assert.equal(window.get('op3').name, '');
  assert.equal(window.size, 3);
});

test('waiting items come last and go with the outbox', async () => {
  const node = nodeOf(listOf(3));
  const window = await opened(node);
  await window.newest();
  const waiting = message(0, { opId: 'wait', status: 'pending' });
  await window.apply(eventOf(node, [], [], [waiting]));
  assert.equal(window.get('wait').status, 'pending');
  assert.equal(window.get('wait').seq, 0);
  assert.equal(window.size, 3);
  await window.apply(eventOf(node, [], [], []));
  assert.equal(window.has('wait'), false);
});

test('a late pending event keeps confirmed direct delivery', async () => {
  const node = nodeOf([message(1, { delivered: true })]);
  const window = await opened(node);
  await window.newest();
  const pending = message(0, { opId: 'op1', status: 'pending' });
  await window.apply(eventOf(node, [], [], [pending]));
  assert.equal(window.get('op1').status, 'confirmed');
  assert.equal(window.get('op1').delivered, true);
  assert.equal(window.size, 1);
});

test('a rewritten history is reported, other errors are thrown', async () => {
  const { ChatWindow } = await load();
  const rewritten = Object.assign(new Error('rewritten'), {
    code: 'EREWRITTEN',
  });
  let failure = rewritten;
  const api = {
    page: async () => {
      throw failure;
    },
  };
  const window = new ChatWindow({ api, scope: ROOM });
  assert.equal(await window.newest(), false);
  assert.equal(window.problem, 'rewritten');
  failure = new Error('offline');
  await assert.rejects(window.newest(), { message: 'offline' });
});

test('a closed window loads nothing', async () => {
  const node = nodeOf(listOf(3));
  const window = await opened(node);
  window.close();
  assert.equal(await window.newest(), false);
  assert.equal(node.calls.length, 0);
});

test('a comment answers its post', async () => {
  const { ChatWindow, commentsOf } = await load();
  const scope = commentsOf(ROOM, POST);
  const window = ChatWindow.of(scope, [
    message(1, { chat: scope }),
    message(2, {
      chat: scope,
      body: { ...message(2).body, replyTo: 'op1' },
    }),
  ]);
  assert.equal(window.chat, ROOM);
  assert.equal(window.post, POST);
  assert.equal(window.get('op1').replyTo, POST);
  assert.equal(window.get('op2').replyTo, 'op1');
});

test('messages of a feed are posts with a title', async () => {
  const { ChatWindow, commentsOf } = await load();
  const body = { ...message(1).body, title: 'News' };
  const feed = ChatWindow.of(ROOM, [message(1, { body })], true);
  assert.equal(feed.get('op1').feed, ROOM);
  assert.equal(feed.get('op1').title, 'News');
  assert.equal(feed.get('op1').chat, undefined);
  const scope = commentsOf(ROOM, POST);
  const comments = ChatWindow.of(scope, [message(2, { chat: scope })], true);
  assert.equal(comments.get('op2').chat, ROOM);
  assert.equal(comments.get('op2').replyTo, POST);
});

test('scopes and places of chats, feeds, pairs and groups', async () => {
  const { scopeOf, placeOf, commentsOf, dueOf } = await load();
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const place = (kind, chat, post = '') => ({
    kind,
    chat,
    post,
    isFeed: false,
  });
  assert.equal(scopeOf(ROOM), ROOM);
  assert.equal(scopeOf(pair), `direct:${pair}`);
  assert.deepEqual(placeOf(GROUP), place('chat', GROUP));
  assert.deepEqual(placeOf(`direct:${pair}`), place('direct', pair));
  const comments = commentsOf(ROOM, POST);
  assert.deepEqual(placeOf(comments), place('comments', ROOM, POST));
  assert.equal(placeOf('hosted:chat:general'), null);
  assert.equal(placeOf('chat:open:Bad Name'), null);
  const hour = 3_600_000;
  assert.equal(dueOf(0), 0);
  assert.equal(dueOf(hour * 5 + 300_000), hour * 6 + 240_000);
});

test('a replaced copy removes rows at old positions', async () => {
  const node = nodeOf(listOf(3));
  const window = await opened(node);
  await window.newest();
  node.entries.splice(1, 2, message(2, { opId: 'other' }));
  await window.apply({ ...eventOf(node, [2]), reset: true });
  assert.ok(window.itemOf('other'));
  assert.equal(window.itemOf('op2'), null);
  assert.equal(window.itemOf('op3'), null);
});

test('a late arrival moves the read position', async () => {
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const scope = `direct:${pair}`;
  const entries = [message(1), message(2)];
  const node = nodeOf(entries);
  const window = await opened(node, scope);
  await window.newest();
  const late = message(3);
  late.body.timestamp = 0;
  entries.push(late);
  await window.apply(eventOf(node, [3]));
  assert.equal(window.last, 3);
  const { threadsOf } = await import('../application/static/chat.js');
  const rows = () => threadsOf(window, pair).items.map((item) => item.id);
  assert.deepEqual(rows(), ['op3', 'op1', 'op2']);
  const pending = message(0, { opId: 'Z', status: 'pending' });
  pending.body.timestamp = 1;
  await window.apply(eventOf(node, [], [], [pending]));
  assert.deepEqual(rows(), ['op3', 'Z', 'op1', 'op2']);
  entries.push({ ...pending, seq: 4, status: 'confirmed' });
  await window.apply(eventOf(node, [4]));
  assert.equal(window.last, 4);
  assert.deepEqual(rows(), ['op3', 'Z', 'op1', 'op2']);
});

test('read marks use the highest shown position', async () => {
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const scope = `direct:${pair}`;
  const recent = message(2);
  const late = message(10);
  late.body.timestamp = 1;
  const node = nodeOf([late, recent]);
  const window = await opened(node, scope);
  await window.newest();
  assert.equal(window.last, 10);
});

test('direct paging and trimming use the time edges', async () => {
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const scope = `direct:${pair}`;
  const entries = listOf(700);
  for (const item of entries) item.body.timestamp = 701 - item.seq;
  entries.reverse();
  const calls = [];
  const page = async ({ after, before, limit }) => {
    const cursor = after ?? before;
    if (cursor !== undefined) calls.push(cursor);
    const anchor = entries.findIndex((item) => item.opId === cursor);
    const end = before ? anchor : entries.length;
    const start = after ? anchor + 1 : Math.max(0, end - limit);
    const items = entries.slice(start, start + limit);
    const more = { before: start > 0, after: start + limit < entries.length };
    const head = { seq: 700, read: 0, shown: 700 };
    return { chat: scope, items, related: [], head, missing: [], more };
  };
  const window = await opened({ api: { page } }, scope);
  await window.newest();
  for (let i = 0; i < 5; i++) await window.older();
  assert.deepEqual(calls, ['op100', 'op200', 'op300', 'op400', 'op500']);
  assert.equal(window.size, 500);
  assert.equal(window.last, 600);
  assert.equal(window.has('op101'), true);
  assert.equal(window.has('op100'), false);
  await window.newer();
  assert.equal(calls.at(-1), 'op101');
  assert.equal(window.size, 500);
  assert.equal(window.last, 500);
  assert.equal(window.has('op501'), false);
});
