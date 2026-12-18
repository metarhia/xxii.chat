'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createStorage } = require('./fakes.js');
const fx = require('./fixtures/multi-device/personal-state-fixture.js');

const STATIC = '../application/static/';
const sync = import(`${STATIC}domain-sync.js`);
const hubs = import(`${STATIC}personal-hub.js`);

const start = async (lib, name, extra = {}) => {
  const { createDomainSync } = await sync;
  const { createPersonalHub } = await hubs;
  const storage = createStorage();
  const hub = createPersonalHub({ storage });
  const applied = [];
  const draftViews = [];
  const domain = createDomainSync({
    hub,
    localDrafts: () => ({ drafts: new Map(), mentions: new Map() }),
    scope: () => 'personal:test',
    onProfile: (profile) => applied.push(profile),
    onApply: ({ drafts }) => draftViews.push(drafts),
    canApply: extra.canApply,
  });
  const unit = fx.createUnit(lib, name);
  await hub.bind(unit);
  await fx.settle();
  return { storage, hub, domain, unit, applied, draftViews };
};

const deliver = async (from, to) => {
  const deltas = from.unit.device.replica.since(0).deltas;
  const fresh = to.unit.device.replica.merge(deltas, 'peer');
  const entities = [...new Set(fresh.map((delta) => delta.entity))];
  to.unit.events.emit('personal/changed', { entities, origin: 'peer' });
  await fx.settle();
  await fx.settle();
};

test('pins and profile edits sync to another device', async () => {
  const lib = await fx.load();
  const a = await start(lib, 'devA');
  const replica = a.unit.device.replica;
  await a.hub.act('sidebar-pins', {
    type: 'pin',
    key: 'chat:general',
    pinned: true,
  });
  await a.hub.act('profile', { type: 'set', fields: { nick: 'ann' } });
  assert.equal(replica.get('sidebar-pins:chat:general').on, true);
  assert.equal(replica.get('profile:main').nick, 'ann');
  await a.hub.act('sidebar-pins', {
    type: 'pin',
    key: 'chat:general',
    pinned: false,
  });
  assert.equal(replica.get('sidebar-pins:chat:general').on, null);
  assert.equal(a.hub.read('sidebar-pins').length, 0);
  assert.equal(a.storage.getItem('xxii:sidebar-pins'), null);
  const avatar = {
    blob: 'a'.repeat(64),
    key: 'A'.repeat(43),
    details: '',
    name: 'me.png',
    mime: 'image/png',
    size: 4,
  };
  await a.hub.act('profile', { type: 'set', fields: { avatar } });
  await a.hub.act('profile', {
    type: 'set',
    fields: { avatar: 'data:image/png;base64,AAAA' },
  });
  assert.deepEqual(replica.get('profile:main').avatar, avatar);

  const b = await start(lib, 'devB');
  await deliver(a, b);
  await b.hub.refresh('sidebar-pins');
  assert.deepEqual(b.hub.read('profile'), { nick: 'ann', avatar });
  assert.equal(b.hub.read('sidebar-pins').length, 0);
  assert.equal(b.storage.getItem('xxii:sidebar-pins'), null);
  assert.deepEqual(b.applied.at(-1), { nick: 'ann', avatar });
  await a.hub.act('profile', { type: 'set', fields: { avatar: '' } });
  await deliver(a, b);
  assert.deepEqual(b.applied.at(-1), { nick: 'ann', avatar: '' });
  a.domain.stop();
  b.domain.stop();
  a.hub.dispose();
  b.hub.dispose();
});

const editDraft = (side, text) => {
  assert.equal(side.domain.editDraft('general', text), true);
  side.domain.flushAll();
};

const draftOf = (side) => side.draftViews.at(-1)?.get('general');

test('a draft is written when the chat is left', async () => {
  const lib = await fx.load();
  const a = await start(lib, 'devA');
  assert.equal(a.domain.editDraft('general', 'typing'), true);
  await fx.settle();
  assert.equal(a.hub.read('drafts').get('general'), undefined);
  a.domain.flushAll();
  await fx.settle();
  assert.equal(a.hub.read('drafts').get('general').current.text, 'typing');
  a.domain.stop();
  a.hub.dispose();
});

test('the later draft holds', async () => {
  const lib = await fx.load();
  const a = await start(lib, 'devA');
  const b = await start(lib, 'devB');
  editDraft(a, 'hello');
  await fx.settle();
  await deliver(a, b);
  assert.equal(draftOf(b), 'hello');
  editDraft(a, 'hello from a');
  await fx.settle();
  await deliver(a, b);
  editDraft(b, 'hello from b');
  await fx.settle();
  await deliver(b, a);
  for (const side of [a, b]) {
    assert.equal(draftOf(side), 'hello from b');
  }
  editDraft(a, 'only a');
  editDraft(b, 'only b');
  await fx.settle();
  await deliver(a, b);
  await deliver(b, a);
  assert.equal(draftOf(a), draftOf(b));
  for (const side of [a, b]) {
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
