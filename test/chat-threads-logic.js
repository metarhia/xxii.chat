'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/chat.js');
const loadWindow = () => import('../application/static/chat-window.js');

const ROOM = 'chat:open:RoomOneRoomOneRoomOneA';
const NEWS = 'chat:open:NewsOneNewsOneNewsOneA';

const entry = (seq, type, userId, body, extra = {}) => ({
  chat: ROOM,
  seq,
  period: 0,
  opId: `op${seq}`,
  type,
  target: '',
  userId,
  deviceId: 'device',
  body,
  status: 'confirmed',
  code: '',
  ...extra,
});

const say = (seq, userId, extra = {}) =>
  entry(seq, 'message', userId, {
    nick: userId,
    content: `text ${seq}`,
    mentions: [],
    timestamp: seq * 10,
    ...extra,
  });

const change = (seq, type, userId, target, body, extra = {}) =>
  entry(seq, type, userId, body, { target: `op${target}`, ...extra });

const windowOf = async (items, scope = ROOM, isFeed = false) => {
  const { ChatWindow } = await loadWindow();
  return ChatWindow.of(scope, items, isFeed);
};

const replica = () => {
  const values = new Map();
  const entities = new Map();
  const assign = (entity, id, fields) => {
    const current = values.get(id) ?? {};
    const next = { ...current, ...fields };
    values.set(id, next);
    const ids = entities.get(entity) ?? [];
    if (!ids.includes(id)) ids.push(id);
    entities.set(entity, ids);
    return next;
  };
  const keys = (entity) => {
    const ids = entities.get(entity);
    return ids === undefined ? [] : ids.slice();
  };
  const get = (id) => values.get(id) ?? null;
  return { assign, keys, get };
};

test('display names have one prefix flush against the name', async () => {
  const { userName, channelName } =
    await import('../application/static/names.js');
  assert.equal(userName('  @ @Марія Лу  '), '@Марія Лу');
  assert.equal(userName(''), '');
  assert.equal(channelName({ entity: 'feed', name: '# News' }), '#News');
  assert.equal(channelName({ entity: 'chat', name: '!! Design' }), '!Design');
});

test('a name taken from a contact or a member gets a mark', async () => {
  const { addName, markedName } =
    await import('../application/static/names.js');
  const alice = 'a'.repeat(64);
  const mallory = 'b'.repeat(64);
  const bob = 'c'.repeat(64);
  const trusted = new Set([alice]);
  const contacts = new Map();
  addName(contacts, 'Alice', alice);
  const members = new Map();
  addName(members, '@alice', mallory);
  addName(members, 'Bob', bob);
  const books = [contacts, members];
  assert.equal(markedName(alice, 'Alice', trusted, books), 'Alice');
  assert.equal(markedName(mallory, '@alice', trusted, books), '@alice ·bbbbbb');
  assert.equal(markedName(mallory, 'Аlice', trusted, books), 'Аlice ·bbbbbb');
  assert.equal(
    markedName(mallory, 'Ali\u200bce', trusted, books),
    'Ali\u200bce ·bbbbbb',
  );
  assert.equal(markedName(bob, 'Bob', trusted, books), 'Bob');
  const people = new Map();
  for (const name of ['Bob', 'Helen', 'Tom', 'Max', 'Kate', 'Zoe']) {
    addName(people, name, alice);
  }
  const lookalikes = [
    '\u0412ob',
    '\u041delen',
    '\u0422om',
    '\u041cax',
    '\u041aate',
    '\u0392ob',
    '\u0397elen',
    '\u03a4om',
    '\u039cax',
    '\u039aate',
    '\u0396oe',
  ];
  for (const name of lookalikes) {
    const shown = markedName(mallory, name, trusted, [people]);
    assert.equal(shown, `${name} ·bbbbbb`, name);
  }
  addName(members, 'Bob', mallory);
  assert.equal(markedName(bob, 'Bob', trusted, books), 'Bob ·cccccc');
  assert.equal(markedName(mallory, 'Bob', trusted, books), 'Bob ·bbbbbb');
});

test('threadsOf places a call by position and feeds stay posts', async () => {
  const { threadsOf } = await load();
  const call = { call: 'c1', nick: 'Ada', title: 'Standup', timestamp: 20 };
  const room = await windowOf([
    say(1, 'bob'),
    entry(2, 'call', 'ada', call),
    say(3, 'bob'),
  ]);
  const thread = threadsOf(room, ROOM);
  assert.deepEqual(
    thread.items.map(({ id, kind }) => [id, kind]),
    [
      ['op1', undefined],
      ['op2', 'call'],
      ['op3', undefined],
    ],
  );
  const card = thread.records.get('op2');
  assert.equal(card.host, 'ada');
  assert.equal(card.title, 'Standup');
  assert.equal(card.chat, ROOM);
  assert.equal(thread.replies.has('op2'), false);

  const post = { nick: 'Ada', title: 'Hello', content: 'body', timestamp: 5 };
  const posts = await windowOf(
    [entry(1, 'message', 'ada', post, { chat: NEWS }), say(2, 'bob')],
    NEWS,
    true,
  );
  const shown = threadsOf(posts, NEWS);
  assert.deepEqual(
    shown.items.map((item) => item.id),
    ['op1', 'op2'],
  );
  assert.equal(shown.records.get('op1').feed, NEWS);
  assert.equal(shown.records.get('op1').title, 'Hello');
});

test('threadsOf keeps ties stable and skips unfinished drafts', async () => {
  const { threadsOf } = await load();
  const store = replica();
  const fields = { chat: 'room', timestamp: 10 };
  store.assign('recording', 'draft', { ...fields, call: '' });
  store.assign('recording', 'saved', { ...fields, call: '', stopped: 15 });
  store.assign('call', 'call', fields);
  store.assign('message', 'message', fields);
  const { items, records } = threadsOf(store, 'room');
  assert.deepEqual(
    items.map(({ id }) => id),
    ['message', 'call', 'saved'],
  );
  assert.equal(records.has('draft'), false);
});

test('lineageOf stops at a cycle or a missing ancestor', async () => {
  const { lineageOf } = await load();
  const records = new Map([
    ['a', { id: 'a', replyTo: 'b' }],
    ['b', { id: 'b', replyTo: 'a' }],
    ['c', { id: 'c', replyTo: 'b' }],
    ['d', { id: 'd', replyTo: 'c' }],
  ]);
  assert.deepEqual(lineageOf(records, 'a'), ['a', 'b']);
  assert.deepEqual(lineageOf(records, 'd'), ['d', 'c', 'b', 'a']);
  records.delete('a');
  assert.deepEqual(lineageOf(records, 'b'), ['b']);
  assert.deepEqual(lineageOf(records, 'a'), []);
});

test('an end sets ended, peak and names, only from the host', async () => {
  const call = { call: 'c1', nick: 'Ada', timestamp: 10 };
  const end = { at: 80, peak: 4, names: ['Smith, Ada', 'Bob'] };
  const ended = await windowOf([
    entry(1, 'call', 'ada', call),
    change(2, 'end', 'ada', 1, end),
  ]);
  const record = ended.get('op1');
  assert.equal(record.ended, 80);
  assert.equal(record.peak, 4);
  assert.deepEqual(record.names, ['Smith, Ada', 'Bob']);
  const { callCard } = await import('../application/static/call-card.js');
  const card = callCard(record, undefined, []);
  assert.ok(card.label.includes('@Smith, Ada'));
  assert.ok(card.label.includes('@Bob'));
  assert.equal(card.action, null);
  assert.equal(card.watch, null);
  const pending = { seq: 0, status: 'pending' };
  const foreign = await windowOf([
    entry(1, 'call', 'ada', call),
    change(2, 'end', 'bob', 1, end, pending),
  ]);
  assert.equal(foreign.get('op1').ended, undefined);
});

test('a recording shows in the timeline from start to stop', async () => {
  const { threadsOf } = await load();
  const call = { call: 'c1', nick: 'Bob', timestamp: 15 };
  const recording = { call: 'c1', nick: 'Ada', timestamp: 20 };
  const items = [
    say(1, 'bob'),
    entry(2, 'call', 'bob', call),
    entry(3, 'recording', 'ada', recording),
  ];
  const open = threadsOf(await windowOf(items), ROOM);
  assert.deepEqual(
    open.items.map((item) => item.id),
    ['op1', 'op2', 'op3'],
  );
  const card = open.records.get('op3');
  assert.equal(card.kind, 'recording');
  assert.equal(card.call, 'c1');
  assert.equal(card.stopped, undefined);
  assert.equal(open.replies.has('op3'), false);
  const stop = change(4, 'end', 'ada', 3, { at: 90 });
  const closed = threadsOf(await windowOf([...items, stop]), ROOM);
  assert.equal(closed.records.get('op3').stopped, 90);
  assert.equal(closed.records.get('op3').nick, 'Ada');
});

test('edit, delete, and forward write their fields', async () => {
  const forwarded = { op: 'x1', nick: 'Bob', chat: 'lobby' };
  const items = [
    say(1, 'ada'),
    change(2, 'edit', 'ada', 1, { content: 'fixed', edited: 20 }),
    say(3, 'ada', { mentions: ['bob'] }),
    change(4, 'pin', 'ada', 3, {}),
    { ...change(5, 'delete', 'ada', 3, { at: 30 }), period: 3_600_000 },
    say(6, 'ada', { forwarded }),
  ];
  const opened = await windowOf(items);
  assert.equal(opened.get('op1').content, 'fixed');
  assert.equal(opened.get('op1').edited, 20);
  const gone = opened.get('op3');
  assert.equal(gone.content, '');
  assert.equal(gone.mentions, '[]');
  assert.equal(gone.deleted, 30);
  assert.equal(gone.deletedBy, 'ada');
  assert.equal(gone.mark, 'op5');
  assert.equal(gone.due, 7_140_000);
  const copy = opened.get('op6');
  assert.equal(copy.forwarded, 'x1');
  assert.equal(copy.origin, 'Bob');
  assert.equal(copy.source, 'lobby');
  assert.equal(Object.hasOwn(opened.get('op1'), 'origin'), false);
  const restored = await windowOf([
    ...items,
    change(7, 'restore', 'ada', 3, { at: 40 }),
  ]);
  assert.equal(restored.get('op3').deleted, undefined);
  assert.equal(restored.get('op3').content, 'text 3');
});

test('waiting changes count only as the node would allow them', async () => {
  const waiting = { seq: 0, status: 'pending' };
  const deleted = async (scope, userId) => {
    const opened = await windowOf(
      [say(1, 'ada'), change(2, 'delete', userId, 1, { at: 30 }, waiting)].map(
        (item) => ({ ...item, chat: scope }),
      ),
      scope,
    );
    return opened.get('op1').deleted === 30;
  };
  const ordinary = 'chat:ordinary:GroupOneGroupOneGroupA';
  const closed = 'chat:closed:GroupOneGroupOneGroupA';
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  assert.equal(await deleted(ROOM, 'mod'), true);
  assert.equal(await deleted(ordinary, 'mod'), true);
  assert.equal(await deleted(closed, 'mod'), false);
  assert.equal(await deleted(`direct:${pair}`, 'mod'), false);
  assert.equal(await deleted(closed, 'ada'), true);
  const edit = { content: 'other', edited: 20 };
  const edited = await windowOf([
    say(1, 'ada'),
    change(2, 'edit', 'mod', 1, edit, waiting),
  ]);
  assert.equal(edited.get('op1').content, 'text 1');
  const removal = change(2, 'delete', 'mod', 1, { at: 30 });
  const restore = (userId) =>
    windowOf([
      say(1, 'ada'),
      removal,
      change(3, 'restore', userId, 1, { at: 40 }, waiting),
    ]);
  assert.equal((await restore('ada')).get('op1').deleted, 30);
  assert.equal((await restore('mod')).get('op1').deleted, undefined);
});

test('threadsOf keeps a deleted message only for its replies', async () => {
  const { threadsOf } = await load();
  const removal = (seq, target) =>
    change(seq, 'delete', 'ada', target, { at: 90 });
  const items = [
    say(1, 'ada'),
    say(2, 'bob', { replyTo: 'op1' }),
    say(3, 'ada'),
    say(4, 'ada'),
    say(5, 'bob', { replyTo: 'op4' }),
    say(6, 'ada', { replyTo: 'op5' }),
    removal(7, 1),
    removal(8, 3),
    removal(9, 5),
    removal(10, 6),
  ];
  const view = threadsOf(await windowOf(items), ROOM);
  const ids = view.items.map((item) => item.id);
  assert.deepEqual(ids, ['op1', 'op2', 'op4']);
  assert.equal(view.records.has('op3'), false);
  assert.equal(view.records.has('op5'), false);
  assert.equal(view.replies.has('op4'), false);
  assert.equal(view.replies.has('op5'), false);
  assert.deepEqual(
    view.replies.get('op1').map((reply) => reply.id),
    ['op2'],
  );
  const reply = say(11, 'bob', { replyTo: 'op6' });
  const kept = threadsOf(await windowOf([...items, reply]), ROOM);
  assert.deepEqual(
    kept.items.map((item) => item.id),
    ['op1', 'op2', 'op4', 'op5', 'op6', 'op11'],
  );
});

test('a deep deleted thread stays only while it has a live reply', async () => {
  const { threadsOf } = await load();
  const ids = Array.from({ length: 10000 }, (_, i) => String(i));
  const keys = (entity) => (entity === 'message' ? ids : []);
  const rows = ids.map((id, i) => ({
    chat: 'room',
    timestamp: i,
    replyTo: ids[i - 1],
    deleted: ids.length,
  }));
  const store = { keys, get: (id) => rows[id] };
  assert.equal(threadsOf(store, 'room').items.length, 0);
  delete rows.at(-1).deleted;
  const view = threadsOf(store, 'room');
  assert.equal(view.items.length, ids.length);
  assert.equal(view.replies.get('0')[0].id, '1');
});

test('two lists agree even with a waiting card', async () => {
  const { threadsOf } = await load();
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  const chat = `direct:${pair}`;
  const call = { call: 'c', nick: 'bob', timestamp: 90 };
  const waiting = { opId: 'B', status: 'pending' };
  const changed = (type, who, body, seen, opId) =>
    change(1, type, who, 1, body, { opId, seen });
  const entries = [
    say(1, 'ada', { timestamp: 50 }),
    say(2, 'bob', { timestamp: 90, replyTo: 'op1' }),
    entry(3, 'call', 'bob', call),
    change(4, 'end', 'bob', 3, { at: 120, peak: 4 }),
    change(5, 'end', 'bob', 3, { at: 120, peak: 5 }),
    change(6, 'end', 'bob', 3, { at: 100, peak: 3 }),
    change(7, 'edit', 'ada', 1, { edited: 20, content: 'same' }),
    change(8, 'edit', 'ada', 1, { edited: 20, content: 'winner' }),
    change(9, 'edit', 'ada', 1, { edited: 10, content: 'old' }),
    changed('edit', 'bob', { edited: 30, content: 'forged' }, 30, 'x'),
    changed('react', 'bob', { reactions: [] }, 3, 'r'),
    changed('react', 'bob', { reactions: ['like'] }, 2, 's'),
    changed('vote', 'bob', { choices: [] }, 4, 'v'),
    changed(
      'vote',
      'bob',
      { choices: [{ label: 'A', occurrence: 1 }] },
      4,
      'u',
    ),
    changed('pin', 'ada', {}, 4, 'p'),
    changed('unpin', 'ada', {}, 3, 'z'),
    changed('unpin', 'bob', {}, 8, 'a'),
    entry(0, 'recording', 'bob', call, waiting),
  ];
  const view = async (list) => {
    const items = list.map((item, i) => ({
      ...item,
      chat,
      seq: item.seq === 0 ? 0 : i + 1,
    }));
    const opened = await windowOf(items, chat);
    const { items: rows } = threadsOf(opened, pair);
    return {
      ids: rows.map((row) => row.id),
      content: opened.get('op1').content,
      pinned: opened.get('op1').pinned,
      peak: opened.get('op3').peak,
      reactions: [...opened.keys('reaction')],
      votes: [...opened.keys('vote')],
    };
  };
  const expected = {
    ids: ['op1', 'B', 'op2', 'op3'],
    content: 'winner',
    pinned: true,
    peak: 5,
    reactions: [],
    votes: [],
  };
  assert.deepEqual(await view(entries), expected);
  assert.deepEqual(await view(entries.toReversed()), expected);
  const shuffled = entries.map((_, i) => entries[(i * 7) % entries.length]);
  assert.deepEqual(await view(shuffled), expected);
});
