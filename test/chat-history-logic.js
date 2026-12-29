'use strict';

const { test } = require('node:test');
const { setTimeout: pause } = require('node:timers/promises');
const assert = require('node:assert/strict');
const { open } = require('globalstorage');

const STATIC = '../application/static/';
const direct = `direct:${'a'.repeat(64)}_${'b'.repeat(64)}`;
const other = direct.replaceAll('b', 'c');

const setup = async (t) => {
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  return storage;
};

const message = (seq, timestamp = seq, opId = String(seq)) => ({
  seq,
  opId,
  type: 'message',
  body: { timestamp },
});

test('direct pages merge waiting cards at both edges and around', async (t) => {
  const { createChatOrder } = await import(`${STATIC}chat-order.js`);
  const storage = await setup(t);
  const order = createChatOrder(storage, 'one');
  const waiting = [{ ...message(0, 2, 'B'), type: 'call' }];
  const items = [message(1, 3), message(2, 2, 'a'), message(3, 2, 'A')];
  for (const item of items) await order.put(direct, item);
  const check = async (args, ids, before, after) => {
    const page = await order.page(direct, { limit: 2, ...args }, waiting);
    assert.deepEqual(
      page.rows.map((row) => row.opId),
      ids,
    );
    assert.deepEqual(page.more, { before, after });
  };
  await check({}, ['a', '1'], true, false);
  await check({ before: 'a' }, ['A', 'B'], false, true);
  await check({ after: 'B' }, ['a', '1'], true, false);
  await check({ around: 'B', limit: 3 }, ['A', 'B', 'a'], false, true);
  await order.put(direct, { ...waiting[0], seq: 4 });
  await check({ before: 'a' }, ['A', 'B'], false, true);
  const another = createChatOrder(storage, 'two');
  assert.deepEqual((await another.page(direct, { limit: 1 })).rows, []);
});

test('50 rows cost one index range at 100 and 10000', async (t) => {
  const { createChatOrder } = await import(`${STATIC}chat-order.js`);
  const storage = await setup(t);
  const calls = [];
  const query = async (args) => {
    assert.ok(['oldest', 'newest'].includes(args.sort));
    assert.ok(!args.offset && !args.cursor);
    const result = await storage.query(args);
    assert.equal(result.truncated, false);
    calls.push(result.items.length);
    return result;
  };
  const order = createChatOrder(
    {
      query,
      set: storage.set.bind(storage),
      readRecord: storage.readRecord.bind(storage),
    },
    'one',
  );
  for (let i = 1; i <= 10000; i++) {
    await order.put(direct, message(i, 10001 - i));
    if (i !== 100 && i !== 10000) continue;
    const args = { limit: 50, after: String(i) };
    await order.page(direct, args);
    const times = [];
    const heap = [];
    for (let run = 0; run < 9; run++) {
      calls.length = 0;
      const before = process.memoryUsage().heapUsed;
      const start = performance.now();
      const page = await order.page(direct, args);
      times.push(performance.now() - start);
      heap.push(process.memoryUsage().heapUsed - before);
      assert.deepEqual(calls, [51]);
      assert.equal(page.rows.length, 50);
      assert.equal(page.rows[0].seq, i - 1);
      assert.equal(page.rows.at(-1).seq, i - 50);
    }
    const median = (numbers) => numbers.sort((a, b) => a - b)[4];
    const ms = median(times).toFixed(2);
    const kb = Math.round(median(heap) / 1024);
    t.diagnostic(`${i} entries, 51 rows, ${ms} ms, ${kb} KiB heap difference`);
  }
});

const historyOf = async (t, storage, load, options = {}) => {
  const { createChatHistory } = await import(`${STATIC}chat-history.js`);
  const history = createChatHistory({
    storage,
    userId: 'alice',
    replica: 'one',
    active: () => true,
    busy: () => false,
    load,
    report: assert.fail,
    notify: () => {},
    ...options,
  });
  t.after(history.close);
  return history;
};

test('resume one page per turn before taking new heads', async (t) => {
  const storage = await setup(t);
  const reads = [];
  let busy = true;
  const done = Promise.withResolvers();
  const load = async (chat, { before, limit }) => {
    reads.push([chat, before, limit]);
    if (reads.length === 2) {
      busy = true;
      done.resolve();
    }
    return before - limit;
  };
  const first = await historyOf(t, storage, load, { busy: () => busy });
  await first.add(direct, 120);
  await first.add(other, 60);
  assert.deepEqual(reads, []);
  busy = false;
  await done.promise;
  await first.close();
  const finished = Promise.withResolvers();
  const notify = ({ complete }) => {
    if (complete === 2) finished.resolve();
  };
  const next = await historyOf(t, storage, load, { notify });
  await next.add(direct, 123);
  await next.add(other, 60);
  await finished.promise;
  assert.deepEqual(reads, [
    [direct, 121, 50],
    [other, 61, 50],
    [direct, 71, 50],
    [other, 11, 10],
    [direct, 21, 20],
    [direct, 124, 3],
  ]);
  await next.add(direct, 123);
  assert.deepEqual(next.status(), { complete: 2, total: 2, problem: '' });
  const again = Promise.withResolvers();
  const replica = await historyOf(
    t,
    storage,
    async (chat, args) => {
      again.resolve(args);
      return 1;
    },
    { replica: 'two' },
  );
  await replica.add(direct, 40);
  assert.deepEqual(await again.promise, { before: 41, limit: 40 });
});

test('Retry after low space, stop the rewritten list', async (t) => {
  const storage = await setup(t);
  const low = Promise.withResolvers();
  const done = Promise.withResolvers();
  const reads = [];
  const load = async (chat, { before }) => {
    reads.push(before);
    if (reads.length === 2) throw new DOMException('', 'QuotaExceededError');
    if (chat === other) {
      throw Object.assign(new Error(), { code: 'EREWRITTEN' });
    }
    return before - 50;
  };
  const notify = (state) => {
    if (state.problem === 'space') low.resolve();
    if (state.problem === 'rewritten' && state.complete) done.resolve();
  };
  const history = await historyOf(t, storage, load, { notify });
  await history.add(direct, 100);
  await low.promise;
  await history.add(other, 20);
  assert.deepEqual(reads, [101, 51]);
  history.retry();
  await done.promise;
  assert.deepEqual(reads, [101, 51, 51, 21]);
  assert.equal(history.status().complete, 1);
});

test('only the winning changes wait for an unknown target', async () => {
  const { blankState } = await import(`${STATIC}chat-states.js`);
  const { settleDirect } = await import(`${STATIC}direct-changes.js`);
  const state = blankState('base', { userId: '', seq: 0, type: '' });
  const edit = (seq, edited, userId = 'a') => ({
    userId,
    seq,
    opId: String(seq),
    type: 'edit',
    edited,
    scope: direct,
  });
  for (let i = 1; i <= 10000; i++) {
    settleDirect(state, [edit(i, 10001 - i)]);
  }
  settleDirect(state, [edit(10001, 20000, 'b')]);
  assert.equal(state.held.length, 2);
  assert.deepEqual(state.edits, []);
  Object.assign(state, { userId: 'a', seq: 10002, type: 'message' });
  settleDirect(state, []);
  assert.deepEqual(state.edits, [1]);
  assert.deepEqual(state.held, []);
  const deletion = { type: 'delete', seq: 3, userId: 'b', scope: direct };
  settleDirect(state, [deletion]);
  assert.equal(state.deleted, 0);
  settleDirect(state, [{ ...deletion, userId: 'a' }]);
  assert.equal(state.deleted, 3);
});

test('unread mentions and replies use local positions', async (t) => {
  const { createChatOrder } = await import(`${STATIC}chat-order.js`);
  const order = createChatOrder(await setup(t), 'one');
  for (const seq of [3, 2, 1, 3]) {
    await order.put(direct, message(seq, 4 - seq), true, seq === 2);
  }
  assert.deepEqual(await order.unread(direct, 1), { mentions: 2, replies: 1 });
  assert.deepEqual(await order.unread(direct, 2), { mentions: 1, replies: 0 });
});

test('history stops at gaps, proofs and invalid signatures', async () => {
  const { verifiedRange } = await import(`${STATIC}direct-pages.js`);
  const entry = (seq) => ({ seq, content: {} });
  const args = { before: 11, limit: 5 };
  const checked = [];
  const check = async (item) => {
    checked.push(item.seq);
    if (item.seq === 9) {
      throw Object.assign(new Error(), { code: 'entry/signature' });
    }
    return { header: { key: 'a', type: 'message' } };
  };
  const entries = [entry(6), { seq: 9 }, entry(10), entry(12)];
  assert.equal(await verifiedRange(entries, args, check), 10);
  assert.deepEqual(checked, [10]);
  entries[1] = entry(9);
  await assert.rejects(verifiedRange(entries, args, check), {
    code: 'entry/signature',
  });
  entries[1].erased = true;
  assert.equal(await verifiedRange(entries, args, check), 9);
});

test('a repeated head in flight never schedules an empty page', async (t) => {
  const storage = await setup(t);
  const seen = [];
  const first = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const done = Promise.withResolvers();
  const load = async (chat, { limit }) => {
    seen.push(limit);
    first.resolve();
    await resume.promise;
    return 1;
  };
  const notify = ({ complete }) => {
    if (complete) done.resolve();
  };
  const history = await historyOf(t, storage, load, { notify });
  await history.add(direct, 5);
  await first.promise;
  await history.add(direct, 5);
  resume.resolve();
  await done.promise;
  await pause(60);
  assert.deepEqual(seen, [5]);
});

test('a gap in one chat lets the next continue', async (t) => {
  const storage = await setup(t);
  const seen = [];
  const load = async (chat, { before }) => {
    seen.push(chat);
    return chat === direct ? before : 1;
  };
  const history = await historyOf(t, storage, load);
  await history.add(direct, 4);
  await history.add(other, 4);
  await pause(120);
  assert.deepEqual(seen, [direct, other]);
  assert.equal(history.status().complete, 1);
});

test('replayed losing reactions do not announce the same state', async () => {
  const { blankState } = await import(`${STATIC}chat-states.js`);
  const { settleDirect } = await import(`${STATIC}direct-changes.js`);
  const state = blankState('base', { userId: 'a', seq: 1, type: 'message' });
  const change = { type: 'react', userId: 'b', chat: direct, seen: 1 };
  const first = { ...change, opId: 'z', seq: 2 };
  const second = { ...change, opId: 'a', seq: 3 };
  assert.equal(settleDirect(state, [first, second]), true);
  assert.equal(settleDirect(state, [second]), false);
  assert.equal(state.react.b, 2);
  assert.equal(Object.hasOwn(state, 'past'), false);
});

test('erasing a target takes its old changes in small batches', async (t) => {
  const { createChatOrder } = await import(`${STATIC}chat-order.js`);
  const order = createChatOrder(await setup(t), 'one');
  const change = { type: 'edit', target: 'A' };
  for (let seq = 1; seq <= 70; seq++) {
    await order.change(direct, { ...change, seq });
  }
  await order.change(direct, { ...change, seq: 71, target: 'B' });
  const taken = [];
  const erase = async (seq) => {
    taken.push(seq);
  };
  assert.equal(await order.eraseChanges(direct, 'A', erase), false);
  assert.equal(taken.length, 64);
  assert.equal(await order.eraseChanges(direct, 'A', erase), true);
  assert.equal(new Set(taken).size, 70);
  assert.equal(await order.eraseChanges(direct, 'B', erase), true);
  assert.equal(taken.at(-1), 71);
});

test('a direct jump reads just its rows and their changes', async (t) => {
  const { createDirectPages } = await import(`${STATIC}direct-pages.js`);
  const { createChatOrder } = await import(`${STATIC}chat-order.js`);
  const order = createChatOrder(await setup(t), 'one');
  const entries = [message(1, 4), message(2), message(3), message(4, 1)];
  for (const item of entries) await order.put(direct, item);
  const waiting = message(0, 2, 'A');
  const edit = { type: 'edit', target: '2', body: { content: 'found' } };
  const removed = { type: 'delete', target: '3' };
  const read = [];
  const pages = createDirectPages({
    readHead: async () => ({ seq: 6, shown: 4, read: { seq: 0 } }),
    readPositions: async (chat, positions) => {
      read.push(...positions);
      return [...positions].map((seq) => entries[seq - 1]);
    },
    verifyItems: async (current, chat, items) => items,
    relatedOf: async () => [edit, removed],
    keepAllowed: async (chat, items) => items,
    pendingOf: async () => [waiting],
  });
  const args = { around: 'A', limit: 3 };
  const page = await pages.page({ order }, direct, args);
  assert.deepEqual(read, [2, 3]);
  assert.deepEqual(page.items, [
    entries[1],
    waiting,
    entries[2],
    edit,
    removed,
  ]);
  const items = await pages.searchable({ order }, direct, entries);
  assert.deepEqual(
    items.map((item) => item.opId),
    ['1', '2', '4'],
  );
  assert.equal(items[1].body.content, 'found');
});

test('a history page waits for only the absent commits', async () => {
  const { prepareHistory } = await import(`${STATIC}direct-pages.js`);
  const entry = (seq, key) => ({ seq, content: {}, key });
  const entries = [
    entry(3, 'given'),
    entry(4, 'given'),
    entry(5, 'known'),
    entry(6, 'missing'),
    entry(7, 'missing'),
  ];
  const asked = [];
  const known = new Set(['known']);
  const named = async (chat, commit) => ({ isKnown: known.has(commit) });
  const current = { chain: { named } };
  const args = { before: 8, limit: 5 };
  const verify = {
    async checkEntry(session, chat, { seq, key }) {
      const type = seq === 3 ? 'keys' : 'message';
      return { header: { type, key }, body: { commit: key } };
    },
    async fetchKeys(session, chat, commits) {
      asked.push({ chat, commits });
      if (asked.length === 2) known.add('missing');
    },
  };
  const run = () => prepareHistory(current, direct, entries, args, verify);
  assert.equal(await run(), args.before);
  assert.equal(await run(), 3);
  const request = { chat: direct, commits: ['missing'] };
  assert.deepEqual(asked, [request, request]);
  current.storageOnly = true;
  current.chain = null;
  assert.equal(await run(), 3);
  assert.equal(asked.length, 2);
});

test('a window keeps both latest pins behind a pending one', async () => {
  const { directChanges } = await import(`${STATIC}direct-changes.js`);
  const base = { opId: 'message', type: 'message', userId: 'a' };
  const pin = (opId, userId, seen, seq) => ({
    chat: direct,
    opId,
    userId,
    seen,
    seq,
    type: 'pin',
  });
  const known = [pin('z', 'a', 1, 2), pin('b', 'b', 1, 3), pin('c', 'a', 2, 4)];
  const pending = { ...pin('a', 'a', 3, 0), type: 'unpin' };
  const removed = [];
  const drop = (item) => removed.push(item.opId);
  const changes = directChanges(base, known.concat(pending), drop);
  assert.deepEqual(
    changes.map((item) => item.opId),
    ['b'],
  );
  assert.deepEqual(removed, ['z']);
  assert.deepEqual(directChanges(base, known), [known[2]]);
});

test('a time signed ahead counts from the period it was stored', async (t) => {
  const { createChatOrder } = await import(`${STATIC}chat-order.js`);
  const order = createChatOrder(await setup(t), 'one');
  const period = 1_765_000_000_000;
  const minute = 60_000;
  const stored = (seq, timestamp, opId, at = period) => ({
    ...message(seq, timestamp, opId),
    period: at,
  });
  const far = stored(1, Number.MAX_SAFE_INTEGER, 'far');
  await order.put(direct, far);
  await order.put(direct, stored(2, 0, 'old'));
  for (let i = 3; i < 12; i++) {
    const at = period + i * minute;
    await order.put(direct, stored(i, at, `m${i}`, at));
  }
  const ids = async (pending = []) => {
    const page = await order.page(direct, { limit: 20 }, pending);
    return page.rows.map((row) => row.opId);
  };
  const shown = ['old', 'm3', 'm4', 'far', 'm5', 'm6', 'm7'];
  const later = ['m8', 'm9', 'm10', 'm11'];
  assert.deepEqual(await ids(), shown.concat(later));
  const waiting = { ...message(0, Number.MAX_SAFE_INTEGER, 'own'), period: 0 };
  assert.deepEqual((await ids([waiting])).at(-1), 'own');
  const past = { ...waiting, body: { timestamp: period + 4 * minute } };
  const before = ['old', 'm3', 'm4', 'own', 'far'];
  assert.deepEqual((await ids([past])).slice(0, 5), before);
  await order.put(direct, stored(12, Number.MAX_SAFE_INTEGER, 'own'));
  assert.deepEqual((await ids([waiting])).slice(3, 6), ['far', 'm5', 'own']);
});
