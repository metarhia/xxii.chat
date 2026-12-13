'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { open } = require('globalstorage');
const { createHub } = require('./fixtures/uplink-hub.js');

const loadNotice = () => import('../application/static/stale-notice.js');

const loadUpstream = async () => {
  const scope = {
    location: { origin: 'https://chat.example' },
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.self = scope;
  try {
    return await import('../application/static/selected-upstream.js');
  } finally {
    delete globalThis.self;
  }
};

const selection = async () => {
  const { createSelectedUpstream } = await loadUpstream();
  const sent = [];
  const proxy = {
    register() {},
    broadcast: (name, state) => sent.push([name, state]),
  };
  const options = { proxy, onDesired() {}, report: assert.ifError };
  return { upstream: createSelectedUpstream(options), sent };
};

const pause = () => new Promise((resolve) => void setTimeout(resolve, 60));

test('a stale notice names the reason and unsent work', async () => {
  const { staleLines } = await loadNotice();
  assert.deepEqual(staleLines(null), []);
  assert.deepEqual(staleLines({ reason: 'absence', unsent: false }), [
    'This device was away longer than 30 days',
  ]);
  assert.deepEqual(staleLines({ reason: 'horizon', unsent: false }), [
    `This device missed the server's recent-change window`,
  ]);
  assert.deepEqual(staleLines({ reason: 'absence', unsent: true }), [
    'This device was away longer than 30 days',
    'Local changes are being reconciled',
  ]);
});

test('the watcher passes stale and recovered events on', async () => {
  const { watchStale } = await loadNotice();
  const storage = new EventEmitter();
  const seen = [];
  const stop = watchStale(storage, {
    stale: (state) => seen.push(['stale', state]),
    recovered: (event) => seen.push(['recovered', event.conflicts]),
  });
  storage.emit('stale', {
    replica: 'r',
    since: 5,
    reason: 'horizon',
    unsent: true,
  });
  storage.emit('recovered', { replica: 'r', conflicts: ['a'] });
  stop();
  storage.emit('stale', { replica: 'r', reason: 'absence' });
  assert.deepEqual(seen, [
    ['stale', { reason: 'horizon', since: 5, unsent: true }],
    ['recovered', ['a']],
  ]);
  assert.equal(storage.listenerCount('stale'), 0);
});

test('the node state carries the notice to the tabs', async () => {
  const { upstream, sent } = await selection();
  assert.equal(upstream.state().stale, null);
  const stale = { reason: 'absence', since: 7, unsent: false };
  upstream.markStale(stale);
  upstream.markStale({ ...stale });
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], 'uplink/changed');
  assert.deepEqual(sent[0][1].stale, stale);
  assert.deepEqual(upstream.state().stale, stale);
  upstream.markStale(null);
  assert.equal(sent.length, 2);
  assert.equal(sent[1][1].stale, null);
});

test('a replica away past the absence interval shows the notice', async (t) => {
  const { watchStale, staleLines } = await loadNotice();
  const { upstream, sent } = await selection();
  const hub = await createHub(t);
  const phone = await open({ memory: true, absence: 30 });
  t.after(() => phone.close());
  const stop = watchStale(phone, {
    stale: (state) => upstream.markStale(state),
    recovered: () => upstream.markStale(null),
  });
  t.after(stop);
  await hub.attach(phone, 'phone');
  await hub.storage.insert({ n: 0 });
  await phone.sync.sync();
  assert.equal(sent.length, 0);
  await pause();
  await phone.insert({ draft: 'unsent' });
  await phone.sync.sync();
  const notices = sent.map(([, state]) => state.stale);
  assert.equal(notices.length, 2);
  assert.equal(notices[0].reason, 'absence');
  assert.equal(notices[0].unsent, true);
  assert.deepEqual(staleLines(notices[0]), [
    'This device was away longer than 30 days',
    'Local changes are being reconciled',
  ]);
  assert.equal(notices[1], null);
});

test('a pull past the server journal shows the horizon notice', async (t) => {
  const { watchStale, staleLines } = await loadNotice();
  const { upstream, sent } = await selection();
  const hub = await createHub(t, { journalEntries: 2 });
  const phone = await open({ memory: true });
  t.after(() => phone.close());
  t.after(
    watchStale(phone, {
      stale: (state) => upstream.markStale(state),
      recovered: () => upstream.markStale(null),
    }),
  );
  await hub.attach(phone, 'phone');
  const id = await hub.storage.insert({ n: 0 });
  await phone.sync.sync();
  for (let n = 1; n < 6; n++) await hub.storage.update(id, { n });
  await phone.sync.sync();
  const [first] = sent.map(([, state]) => state.stale);
  assert.deepEqual(staleLines(first), [
    `This device missed the server's recent-change window`,
  ]);
  assert.equal(upstream.state().stale, null);
});
