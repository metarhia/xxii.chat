'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/chat.js');

const lww = (value) => ({ $lww: { value } });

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

test('a first load cut short by a reconnect runs again', async () => {
  const { ChatProjection } =
    await import('../application/static/chat-projection.js');
  const item = { id: 'one', entity: 'chat', revision: 'r', value: {} };
  const connect = async (failures, report) => {
    let left = failures;
    const chat = {
      on: () => {},
      async query({ entity }) {
        if (entity === 'feed' && left-- > 0) throw new Error('aborted');
        return { items: entity === 'chat' ? [item] : [], next: null };
      },
    };
    const projection = new ChatProjection(report);
    await projection.bind({ load: async () => {}, api: { chat } });
    return projection;
  };
  const projection = await connect(2, assert.fail);
  assert.deepEqual(projection.get('one'), {});
  const reports = [];
  const report = (error) => void reports.push(error.message);
  await assert.rejects(connect(Infinity, report), { message: 'aborted' });
  assert.deepEqual(reports, ['aborted']);
});

test('hosted reloads keep chats and feeds visible', async () => {
  const { ChatProjection } =
    await import('../application/static/chat-projection.js');
  const projection = new ChatProjection(assert.fail);
  const rows = new Map();
  const started = Promise.withResolvers();
  const proceed = Promise.withResolvers();
  let onView;
  let reloading = false;
  const chat = {
    flush: async () => true,
    on: (name, listener) => {
      onView = listener;
    },
    async query({ entity }) {
      if (reloading && entity === 'chat') {
        started.resolve();
        await proceed.promise;
      }
      const items = [...rows.values()].filter((item) => item.entity === entity);
      return { items, next: null };
    },
    async assign({ entity, target, fields }) {
      const item = { id: target, entity, revision: target, value: fields };
      rows.set(target, item);
      return item;
    },
  };
  await projection.bind({ load: async () => {}, api: { chat } });
  await projection.assign('chat', 'new-chat', { name: 'New chat' });
  await projection.assign('feed', 'new-feed', { name: 'New feed' });

  reloading = true;
  rows.delete('new-chat');
  onView({ reload: true });
  await started.promise;
  try {
    assert.equal(projection.get('new-chat')?.name, 'New chat');
    assert.equal(projection.get('new-feed')?.name, 'New feed');
  } finally {
    proceed.resolve();
    await projection.flush();
  }
  assert.equal(projection.get('new-chat'), null);
  assert.equal(projection.get('new-feed')?.name, 'New feed');
});

test('validate accepts a call delta and rejects a bad peak', async () => {
  const { validate } = await load();
  const data = {
    chat: lww('room'),
    host: lww('ada'),
    nick: lww('Ada'),
    timestamp: lww(10),
  };
  assert.equal(validate({ entity: 'call', data }), true);
  const peak = lww('many');
  const invalid = { entity: 'call', data: { ...data, peak } };
  assert.equal(validate(invalid), false);
});

test('threadsOf places a call by time and feeds stay posts', async () => {
  const { startCall, createMessage, createPost, threadsOf } = await load();
  const store = replica();
  createMessage(store, {
    id: 'm1',
    chat: 'room',
    author: 'bob',
    nick: 'Bob',
    content: 'before',
    timestamp: 10,
  });
  startCall(store, {
    id: 'c1',
    chat: 'room',
    host: 'ada',
    nick: 'Ada',
    title: 'Standup',
    timestamp: 20,
  });
  createMessage(store, {
    id: 'm2',
    chat: 'room',
    author: 'bob',
    nick: 'Bob',
    content: 'after',
    timestamp: 30,
  });
  startCall(store, {
    id: 'c-other',
    chat: 'lobby',
    host: 'ada',
    nick: 'Ada',
    timestamp: 15,
  });
  store.assign('call', 'c-text', {
    chat: 'room',
    host: 'ada',
    nick: 'Ada',
    timestamp: '25',
  });
  const thread = threadsOf(store, 'room');
  const call = {
    id: 'c1',
    kind: 'call',
    chat: 'room',
    host: 'ada',
    nick: 'Ada',
    title: 'Standup',
    timestamp: 20,
  };
  assert.deepEqual(thread.items, [
    {
      id: 'm1',
      chat: 'room',
      author: 'bob',
      nick: 'Bob',
      content: 'before',
      timestamp: 10,
    },
    call,
    {
      id: 'm2',
      chat: 'room',
      author: 'bob',
      nick: 'Bob',
      content: 'after',
      timestamp: 30,
    },
  ]);
  assert.deepEqual(thread.records.get('c1'), call);
  assert.equal(thread.replies.has('c1'), false);

  const feed = replica();
  feed.assign('feed', 'news', { name: 'News' });
  createPost(feed, {
    id: 'p1',
    feed: 'news',
    author: 'ada',
    nick: 'Ada',
    title: 'Hello',
    content: 'body',
    timestamp: 5,
  });
  startCall(feed, {
    id: 'c1',
    chat: 'news',
    host: 'ada',
    nick: 'Ada',
    timestamp: 6,
  });
  const posts = threadsOf(feed, 'news');
  assert.deepEqual(
    posts.items.map((item) => item.id),
    ['p1'],
  );
  assert.equal(posts.records.has('c1'), false);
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

test('endCall sets ended, peak, and clips names', async () => {
  const { startCall, endCall, MAX_LENGTH } = await load();
  const store = replica();
  startCall(store, {
    id: 'c1',
    chat: 'room',
    host: 'ada',
    nick: 'Ada',
    timestamp: 10,
  });
  const names = 'n'.repeat(MAX_LENGTH + 24);
  endCall(store, 'c1', { ended: 80, peak: 4, names });
  const record = store.get('c1');
  assert.equal(record.ended, 80);
  assert.equal(record.peak, 4);
  assert.equal(record.names, names.slice(0, MAX_LENGTH));
  assert.equal(record.chat, 'room');
});

test('unreadOf counts a call hosted by someone else', async () => {
  const { startCall, unreadOf } = await load();
  const store = replica();
  const readAt = () => 100;
  startCall(store, {
    id: 'c-old',
    chat: 'room',
    host: 'bob',
    nick: 'Bob',
    timestamp: 90,
  });
  startCall(store, {
    id: 'c-bob',
    chat: 'room',
    host: 'bob',
    nick: 'Bob',
    timestamp: 150,
  });
  startCall(store, {
    id: 'c-ada',
    chat: 'room',
    host: 'ada',
    nick: 'Ada',
    timestamp: 160,
  });
  const unread = unreadOf(store, 'ada', readAt);
  assert.equal(unread.get('room'), 1);
});

test('activityOf uses the call timestamp', async () => {
  const { startCall, createMessage, activityOf } = await load();
  const store = replica();
  createMessage(store, {
    id: 'm1',
    chat: 'room',
    author: 'bob',
    nick: 'Bob',
    content: 'hi',
    timestamp: 10,
  });
  startCall(store, {
    id: 'c1',
    chat: 'room',
    host: 'ada',
    nick: 'Ada',
    timestamp: 40,
  });
  createMessage(store, {
    id: 'm2',
    chat: 'lobby',
    author: 'bob',
    nick: 'Bob',
    content: 'yo',
    timestamp: 70,
  });
  const activity = activityOf(store);
  assert.equal(activity.get('room'), 40);
  assert.equal(activity.get('lobby'), 70);
});

test('validate accepts quote only with replyTo, 300 chars', async () => {
  const { validate, createMessage } = await load();
  const base = {
    chat: lww('room'),
    author: lww('ada'),
    nick: lww('Ada'),
    content: lww('hi'),
    timestamp: lww(10),
  };
  const check = (data) => validate({ entity: 'message', data });
  const replyTo = lww('m1');
  assert.equal(check({ ...base, replyTo, quote: lww('part') }), true);
  assert.equal(check({ ...base, quote: lww('part') }), false);
  assert.equal(check({ ...base, replyTo, quote: lww('x'.repeat(300)) }), true);
  assert.equal(check({ ...base, replyTo, quote: lww('x'.repeat(301)) }), false);
  assert.equal(check({ ...base, replyTo }), true);
  const store = replica();
  const message = { id: 'm2', chat: 'room', author: 'a', nick: 'A' };
  const fields = { ...message, content: 'x', timestamp: 1, replyTo: 'm1' };
  createMessage(store, fields);
  assert.equal(Object.hasOwn(store.get('m2'), 'quote'), false);
  createMessage(store, { ...fields, id: 'm3', quote: 'part' });
  assert.equal(store.get('m3').quote, 'part');
  createMessage(store, { ...fields, id: 'm4', replyTo: '', quote: 'part' });
  assert.equal(Object.hasOwn(store.get('m4'), 'quote'), false);
});

test('validate accepts recording deltas and rejects bad fields', async () => {
  const { validate } = await load();
  const data = {
    chat: lww('room'),
    call: lww('call-1'),
    author: lww('ada'),
    nick: lww('Ada'),
    timestamp: lww(10),
  };
  assert.equal(validate({ entity: 'recording', data }), true);
  const stopped = { stopped: lww(20) };
  assert.equal(validate({ entity: 'recording', data: stopped }), true);
  const bad = { ...data, stopped: lww('late') };
  assert.equal(validate({ entity: 'recording', data: bad }), false);
  const unknown = { ...data, size: lww(5) };
  assert.equal(validate({ entity: 'recording', data: unknown }), false);
});

test('a recording shows in the timeline from start to stop', async () => {
  const { startRecording, stopRecording, startCall, threadsOf } = await load();
  const { createMessage, unreadOf, activityOf } = await load();
  const store = replica();
  createMessage(store, {
    id: 'm1',
    chat: 'room',
    author: 'bob',
    nick: 'Bob',
    content: 'before',
    timestamp: 10,
  });
  startCall(store, {
    id: 'c1',
    chat: 'room',
    host: 'bob',
    nick: 'Bob',
    timestamp: 15,
  });
  const record = {
    id: 'r1',
    chat: 'room',
    call: 'c1',
    author: 'ada',
    nick: 'Ada',
    timestamp: 20,
  };
  startRecording(store, record);
  startRecording(store, { ...record, id: 'r-other', chat: 'lobby' });
  const open = threadsOf(store, 'room');
  const found = open.items.find((item) => item.id === 'r1');
  assert.deepEqual(found, { ...record, kind: 'recording' });
  assert.deepEqual(
    open.items.map((item) => item.id),
    ['m1', 'c1', 'r1'],
  );
  assert.equal(open.replies.has('r1'), false);
  stopRecording(store, 'r1', { stopped: 90 });
  const closed = threadsOf(store, 'room').records.get('r1');
  assert.equal(closed.stopped, 90);
  assert.equal(closed.nick, 'Ada');
  const readAt = () => 5;
  assert.equal(unreadOf(store, 'ada', readAt).get('room'), 2);
  assert.equal(unreadOf(store, 'bob', readAt).get('room'), 1);
  assert.equal(unreadOf(store, 'bob', () => 50).get('room'), undefined);
  assert.equal(activityOf(store).get('room'), 20);
  assert.equal(activityOf(store).get('lobby'), 20);
  store.assign('recording', 'r-text', { chat: 'room', timestamp: '25' });
  assert.equal(threadsOf(store, 'room').records.has('r-text'), false);
});

test('feeds have no recordings', async () => {
  const { startRecording, threadsOf } = await load();
  const store = replica();
  store.assign('feed', 'news', { name: 'News' });
  startRecording(store, {
    id: 'r1',
    chat: 'news',
    call: 'c1',
    author: 'ada',
    nick: 'Ada',
    timestamp: 20,
  });
  assert.equal(threadsOf(store, 'news').items.length, 0);
});

const say = (store, createMessage, id, author, extra = {}) =>
  createMessage(store, {
    id,
    chat: 'room',
    author,
    nick: author,
    content: `text ${id}`,
    timestamp: Number(id.slice(1)),
    ...extra,
  });

test('validate accepts edits, deletes, and forwards', async () => {
  const { validate } = await load();
  const base = {
    chat: lww('room'),
    author: lww('ada'),
    nick: lww('Ada'),
    content: lww('hi'),
    timestamp: lww(10),
  };
  const check = (data) => validate({ entity: 'message', data });
  const forwarded = lww('m1');
  assert.equal(check({ ...base, forwarded, origin: lww('Bob') }), true);
  assert.equal(check({ ...base, forwarded }), true);
  assert.equal(check({ ...base, origin: lww('Bob') }), false);
  assert.equal(check({ forwarded: lww(1) }), false);
  assert.equal(check({ content: lww('fixed'), edited: lww(20) }), true);
  assert.equal(check({ content: lww('fixed'), edited: lww('20') }), false);
  assert.equal(check({ content: lww(''), deleted: lww(30) }), true);
  assert.equal(check({ deleted: lww(true) }), false);
});

test('edit, delete, and forward write their fields', async () => {
  const { createMessage, editMessage, deleteMessage } = await load();
  const store = replica();
  say(store, createMessage, 'm1', 'ada');
  editMessage(store, 'm1', { content: 'fixed', edited: 20 });
  assert.equal(store.get('m1').content, 'fixed');
  assert.equal(store.get('m1').edited, 20);
  say(store, createMessage, 'm2', 'ada');
  store.assign('message', 'm2', { pinned: true });
  deleteMessage(store, { id: 'm2', pinned: true }, 30);
  assert.equal(store.get('m2').content, '');
  assert.equal(store.get('m2').deleted, 30);
  assert.equal(store.get('m2').pinned, false);
  deleteMessage(store, { id: 'm1' }, 40);
  assert.equal(Object.hasOwn(store.get('m1'), 'pinned'), false);
  const forwarded = { forwarded: 'x1', origin: 'Bob' };
  say(store, createMessage, 'm3', 'ada', forwarded);
  assert.equal(store.get('m3').forwarded, 'x1');
  assert.equal(store.get('m3').origin, 'Bob');
  say(store, createMessage, 'm4', 'ada', { origin: 'Bob' });
  assert.equal(Object.hasOwn(store.get('m4'), 'origin'), false);
});

test('threadsOf keeps a deleted message only for its replies', async () => {
  const { createMessage, deleteMessage, threadsOf } = await load();
  const store = replica();
  say(store, createMessage, 'm1', 'ada');
  say(store, createMessage, 'm2', 'bob', { replyTo: 'm1' });
  say(store, createMessage, 'm3', 'ada');
  say(store, createMessage, 'm4', 'ada');
  say(store, createMessage, 'm5', 'bob', { replyTo: 'm4' });
  say(store, createMessage, 'm6', 'ada', { replyTo: 'm5' });
  deleteMessage(store, { id: 'm1' }, 90);
  deleteMessage(store, { id: 'm3' }, 90);
  deleteMessage(store, { id: 'm5' }, 90);
  deleteMessage(store, { id: 'm6' }, 90);
  const view = threadsOf(store, 'room');
  const ids = view.items.map((item) => item.id);
  assert.deepEqual(ids, ['m1', 'm2', 'm4']);
  assert.equal(view.records.has('m3'), false);
  assert.equal(view.records.has('m5'), false);
  assert.equal(view.replies.has('m4'), false);
  assert.equal(view.replies.has('m5'), false);
  assert.deepEqual(
    view.replies.get('m1').map((reply) => reply.id),
    ['m2'],
  );
  say(store, createMessage, 'm7', 'bob', { replyTo: 'm6' });
  const kept = threadsOf(store, 'room').items.map((item) => item.id);
  assert.deepEqual(kept, ['m1', 'm2', 'm4', 'm5', 'm6', 'm7']);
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

test('unreadOf skips deleted messages', async () => {
  const { createMessage, deleteMessage, unreadOf } = await load();
  const store = replica();
  say(store, createMessage, 'm150', 'bob');
  say(store, createMessage, 'm160', 'bob');
  deleteMessage(store, { id: 'm160' }, 170);
  const unread = unreadOf(store, 'ada', () => 100);
  assert.equal(unread.get('room'), 1);
});

test('validateValue bounds the target to 128 characters', async () => {
  const { validateValue } = await load();
  const data = { author: 'a'.repeat(64), chat: 'general', content: 'hi' };
  assert.equal(validateValue('message', 'm'.repeat(128), data), true);
  for (const target of ['', 'm'.repeat(129), 'm'.repeat(2048), null]) {
    assert.equal(validateValue('message', target, data), false);
  }
});
