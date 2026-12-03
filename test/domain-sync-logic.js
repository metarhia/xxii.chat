'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStorage } = require('./fakes.js');
const fx = require('./fixtures/multi-device/personal-state-fixture.js');

const STATIC = '../application/static/';
const sync = import(`${STATIC}domain-sync.js`);
const hubs = import(`${STATIC}personal-hub.js`);

const createClock = () => {
  const queue = [];
  return {
    timers: {
      set: (run) => queue.push({ run, live: true }) - 1,
      clear: (index) => {
        if (queue[index]) queue[index].live = false;
      },
    },
    fire: () => {
      for (const item of queue.splice(0)) if (item.live) item.run();
    },
  };
};

const start = async (lib, name, extra = {}) => {
  const { createDomainSync } = await sync;
  const { createPersonalHub } = await hubs;
  const storage = createStorage();
  const hub = createPersonalHub({ storage });
  const clock = createClock();
  const applied = [];
  const draftViews = [];
  const domain = createDomainSync({
    hub,
    localDrafts: () => ({ drafts: new Map(), mentions: new Map() }),
    scope: () => 'personal:test',
    timers: clock.timers,
    onProfile: (profile) => applied.push(profile),
    onApply: ({ drafts }) => draftViews.push(drafts),
    canApply: extra.canApply,
  });
  const unit = fx.createUnit(lib, name);
  await hub.bind(unit);
  await fx.settle();
  return { storage, hub, clock, domain, unit, applied, draftViews };
};

const deliver = async (from, to) => {
  const deltas = from.unit.device.replica.since(0).deltas;
  const fresh = to.unit.device.replica.merge(deltas, 'peer');
  const entities = [...new Set(fresh.map((delta) => delta.entity))];
  to.unit.events.emit('personal/changed', { entities, origin: 'peer' });
  await fx.settle();
  await fx.settle();
};

test('marks, pins and profile edits sync to another device', async () => {
  const lib = await fx.load();
  const a = await start(lib, 'devA');
  const replica = a.unit.device.replica;
  await a.hub.act('read-marks', { type: 'mark', key: 'general', t: 100 });
  await a.hub.act('sidebar-pins', {
    type: 'pin',
    key: 'chat:general',
    pinned: true,
  });
  await a.hub.act('profile', { type: 'set', fields: { nick: 'ann' } });
  assert.equal(replica.get('read-marks:general')['w-devA'].t, 100);
  assert.equal(replica.get('sidebar-pins:chat:general').on, true);
  assert.equal(replica.get('profile:main').nick, 'ann');
  await a.hub.act('read-marks', { type: 'mark', key: 'general', t: 250 });
  assert.equal(a.storage.getItem('xxii:read'), null);
  assert.equal(replica.get('read-marks:general')['w-devA'].t, 250);
  await a.hub.act('sidebar-pins', {
    type: 'pin',
    key: 'chat:general',
    pinned: false,
  });
  assert.equal(replica.get('sidebar-pins:chat:general').on, false);
  assert.equal(a.storage.getItem('xxii:sidebar-pins'), null);
  const avatar = 'AAAAAAAAAAAAAAAAAAAAAA';
  await a.hub.act('profile', { type: 'set', fields: { avatar } });
  await a.hub.act('profile', {
    type: 'set',
    fields: { avatar: 'data:image/png;base64,AAAA' },
  });
  assert.equal(replica.get('profile:main').avatar, avatar);

  const b = await start(lib, 'devB');
  await deliver(a, b);
  await b.hub.refresh('read-marks');
  await b.hub.refresh('sidebar-pins');
  assert.equal(b.hub.read('read-marks').get('general').floor, 250);
  assert.equal(b.storage.getItem('xxii:read'), null);
  assert.deepEqual(b.hub.read('profile'), { nick: 'ann', avatar });
  assert.equal(b.hub.read('sidebar-pins').length, 0);
  assert.equal(b.storage.getItem('xxii:sidebar-pins'), null);
  assert.deepEqual(b.applied.at(-1), { nick: 'ann', avatar });
  await a.hub.act('profile', { type: 'set', fields: { avatar: '' } });
  await deliver(a, b);
  assert.deepEqual(b.applied.at(-1), { nick: 'ann', avatar: '' });
  await b.hub.act('read-marks', { type: 'mark', key: 'general', t: 300 });
  await deliver(b, a);
  assert.equal(a.hub.read('read-marks').get('general').floor, 300);
  assert.equal(a.storage.getItem('xxii:read'), null);
  a.domain.stop();
  b.domain.stop();
  a.hub.dispose();
  b.hub.dispose();
});

const editDraft = (side, text) => {
  assert.equal(side.domain.editDraft('general', text), true);
  side.clock.fire();
};

const draftOf = (side) => side.draftViews.at(-1)?.get('general');

test('concurrent drafts conflict and one choice resolves', async () => {
  const lib = await fx.load();
  const a = await start(lib, 'devA');
  const b = await start(lib, 'devB');
  editDraft(a, 'hello');
  await fx.settle();
  await deliver(a, b);
  assert.equal(draftOf(b), 'hello');
  assert.deepEqual(b.domain.conflicts(), []);

  editDraft(a, 'hello from a');
  editDraft(b, 'hello from b');
  await fx.settle();
  await deliver(a, b);
  await deliver(b, a);
  for (const side of [a, b]) {
    const found = side.domain.conflicts();
    assert.equal(found.length, 1);
    assert.equal(found[0].chat, 'general');
    const texts = found[0].versions.map((version) => version.text).sort();
    assert.deepEqual(texts, ['hello from a', 'hello from b']);
  }
  const chosen = b.domain
    .conflicts()[0]
    .versions.find((version) => version.text === 'hello from a');
  assert.equal(b.domain.resolve('general', chosen), true);
  await fx.settle();
  await deliver(b, a);
  for (const side of [a, b]) {
    assert.deepEqual(side.domain.conflicts(), []);
    assert.equal(draftOf(side), 'hello from a');
    assert.equal(side.storage.getItem('xxii:drafts'), null);
    side.hub.dispose();
  }
});

test('typing is kept and a cleared draft clears elsewhere', async () => {
  const lib = await fx.load();
  let isTyping = false;
  const canApply = () => !isTyping;
  const a = await start(lib, 'devA');
  const b = await start(lib, 'devB', { canApply });
  editDraft(a, 'one');
  await fx.settle();
  isTyping = true;
  await deliver(a, b);
  assert.equal(draftOf(b), undefined);
  isTyping = false;
  b.domain.reconcile();
  assert.equal(draftOf(b), 'one');
  editDraft(a, '');
  await fx.settle();
  await deliver(a, b);
  assert.equal(draftOf(b), undefined);
  a.hub.dispose();
  b.hub.dispose();
});
