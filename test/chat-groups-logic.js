'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/chat-groups.js');
const loadStore = () => import('../application/static/collections-store.js');
const loadPair = () => import('../application/static/pair.js');
const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');

const ORDINARY = 'chat:ordinary:GroupOneGroupOneGroupA';
const CLOSED = 'chat:closed:GroupTwoGroupTwoGroupA';
const OPEN = 'chat:open:RoomOneRoomOneRoomOneA';
const POST = 'PostOnePostOnePostOneA';
const LEAVING = 'xxii:leaving-groups:me';
const PICTURE = {
  blob: 'c'.repeat(64),
  name: 'profile.jpg',
  mime: 'image/jpeg',
  size: 9,
};

const tick = () =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const storage = () => {
  const items = new Map();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, String(value)),
    removeItem: (key) => void items.delete(key),
  };
};

const useStorage = () => {
  const store = storage();
  const descriptor = { value: store, configurable: true, writable: true };
  Object.defineProperty(globalThis, 'localStorage', descriptor);
  return store;
};

const summaryOf = (chat, fields = {}) => ({
  chat,
  head: { seq: 5, shown: 5 },
  role: 'member',
  by: 'ann',
  since: 3,
  about: { name: 'Team', description: 'Plans', picture: PICTURE, op: 'op7' },
  ...fields,
});

const setup = async (known = []) => {
  const { ChatGroups } = await load();
  const { connectCollections } = await loadStore();
  const listeners = new Map();
  const writes = [];
  const notes = [];
  const forgotten = [];
  const outbox = [];
  const reports = [];
  const contacts = new Set(known);
  const state = { contactsLoaded: false, writable: true };
  const personal = {
    scope: () => 'personal',
    subscribe: (id, listener) => {
      const list = listeners.get(id) ?? [];
      list.push(listener);
      listeners.set(id, list);
    },
    write: (id, action) => {
      if (!state.writable) return false;
      writes.push({ id, action });
      return true;
    },
    lookup: (id, key) =>
      id === 'contacts' && contacts.has(key) ? { key, on: true } : undefined,
  };
  const emit = (id, items) => {
    for (const listener of listeners.get(id) ?? []) listener(items);
  };
  const chat = {
    forget: async (args) => void forgotten.push(args.chat),
    retry: async (args) => void outbox.push(['retry', args.opId]),
    cancel: async (args) => void outbox.push(['cancel', args.opId]),
    send: async (args) => void outbox.push(['send', args]),
  };
  const app = {
    api: { chat },
    metacom: null,
    userId: 'me',
    chat: 'general',
    summaries: new Map(),
    directList: new Map(),
    personal,
    canUsePersonal: () => true,
    contactsLoaded: () => state.contactsLoaded,
    logger: { log: () => {} },
    showNotification: (text) => void notes.push(text),
    report: (error) => void reports.push(error),
    render: () => {},
    scheduleRender: () => {},
    personalChanged: () => {},
    countUnread: () => {},
    unread: new Map(),
    selectChat: (id) => {
      app.chat = id;
    },
    homeChat: () => '',
    showPanel: () => {},
    loadedWindow: () => null,
    isHiddenChat: () => false,
    personName: (userId) => `@${userId}`,
    lastTime: () => 0,
    unreadOf: () => 4,
    navRow: (id, key, kind, name, time) => {
      const counts = { unread: 4, mentions: 1, replies: 2 };
      return { chat: id, id: key, kind, name, time, ...counts };
    },
  };
  connectCollections(
    personal,
    () => true,
    () => {},
  );
  const groups = new ChatGroups(app);
  const ready = (blocked = [], accepted = []) => {
    state.contactsLoaded = true;
    emit('contacts', []);
    emit('blocked-contacts', blocked);
    emit('accepted-groups', accepted);
  };
  const add = (chat, fields) => {
    app.summaries.set(chat, summaryOf(chat, fields));
    groups.settle();
  };
  return {
    ...{ app, groups, emit, ready, add, state, contacts },
    ...{ writes, notes, forgotten, outbox, reports },
  };
};

const acceptance = (since, chat = ORDINARY) => ({
  id: 'accepted-groups',
  action: { type: 'put', key: chat, fields: { since } },
});

const rowOf = ({ chat, time, unread, mentions, replies, image }) => ({
  chat,
  time,
  counts: [unread, mentions, replies],
  image,
});

test('a group of a stranger is a request without their content', async () => {
  const room = await setup();
  room.ready();
  room.add(ORDINARY, { by: 'eve' });
  const { groups } = room;
  assert.equal(groups.isRequest(ORDINARY), true);
  assert.equal(groups.isConcealed(ORDINARY), false);
  assert.equal(groups.stateOf(ORDINARY), 'invited');
  assert.equal(plain(groups.detailOf(ORDINARY)), 'Added by @eve');
  const addedAt = new Date(2026, 11, 1, 9, 5).getTime();
  room.add(ORDINARY, { by: 'eve', addedAt });
  const added = 'Added by @eve on 12/01/2026, 09:05 AM';
  assert.equal(plain(groups.detailOf(ORDINARY)), added);
  assert.equal(groups.nameOf(ORDINARY), 'Team');
  assert.equal(groups.pictureOf(ORDINARY), '');
  assert.equal(groups.descriptionOf(ORDINARY), '');
  assert.equal(groups.canWrite(ORDINARY), false);
  assert.equal(groups.canCall(ORDINARY, true), false);
  assert.equal(groups.mayModerate(ORDINARY), false);
  assert.deepEqual(groups.rows().group.map(rowOf), [
    { chat: ORDINARY, time: 'request', counts: [0, 0, 0], image: '' },
  ]);
  assert.equal(groups.entries()[0].locked, true);
  assert.deepEqual(room.writes, []);
  groups.accept(ORDINARY);
  assert.deepEqual(room.writes, [acceptance(3)]);
  assert.equal(groups.isRequest(ORDINARY), false);
  assert.equal(groups.detailOf(ORDINARY), '');
  assert.match(groups.pictureOf(ORDINARY), /profile\.jpg\?chat=chat.*op=op7/);
  assert.equal(groups.descriptionOf(ORDINARY), 'Plans');
  assert.equal(groups.rows().group[0].unread, 4);
});

test('an unanswered invitation still needs Accept after reload', async () => {
  const room = await setup(['ann']);
  room.ready();
  room.add(ORDINARY, { waiting: true });
  assert.equal(room.groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
  room.groups.accept(ORDINARY);
  assert.deepEqual(room.writes, [acceptance(3)]);
  assert.equal(room.groups.isRequest(ORDINARY), false);
});

test('a contact invitation waits for Accept and stays accepted', async () => {
  const room = await setup(['ann']);
  room.add(ORDINARY);
  assert.deepEqual(room.writes, []);
  assert.equal(room.groups.isConcealed(ORDINARY), true);
  assert.deepEqual(room.groups.rows().group, []);
  room.ready();
  assert.equal(room.groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
  room.groups.accept(ORDINARY);
  assert.deepEqual(room.writes, [acceptance(3)]);
  room.emit('accepted-groups', [{ key: ORDINARY, since: 3 }]);
  room.groups.settle();
  assert.equal(room.writes.length, 1);
  room.contacts.delete('ann');
  room.emit('blocked-contacts', ['ann']);
  assert.equal(room.groups.isRequest(ORDINARY), false);
  assert.equal(room.groups.isConcealed(ORDINARY), false);
  assert.equal(room.groups.rows().group.length, 1);
  assert.equal(room.writes.length, 1);
});

test('nothing is written before all four lists are loaded', async () => {
  const room = await setup(['ann']);
  room.add(ORDINARY);
  room.emit('accepted-groups', []);
  room.emit('blocked-contacts', []);
  assert.deepEqual(room.writes, []);
  room.state.contactsLoaded = true;
  room.groups.settle();
  assert.deepEqual(room.writes, []);
  room.emit('contacts', []);
  assert.equal(room.groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
});

test('an open direct chat does not accept a closed group', async () => {
  const { pairFor } = await loadPair();
  const room = await setup();
  const [me, ann, eve] = ['b', 'a', 'e'].map((digit) => digit.repeat(64));
  const verified = { nick: 'eve', state: 'new', devices: [1] };
  room.app.userId = me;
  room.app.contactBook = { users: { [eve]: verified } };
  room.ready();
  room.add(ORDINARY, { by: eve });
  assert.equal(room.groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
  room.app.directList.set(pairFor(me, ann), { state: 'open' });
  room.add(CLOSED, { by: ann });
  assert.equal(room.groups.isRequest(CLOSED), true);
  assert.deepEqual(room.writes, []);
  room.groups.accept(CLOSED);
  assert.deepEqual(room.writes, [acceptance(3, CLOSED)]);
});

test('added again, the new membership asks again', async () => {
  const room = await setup(['ann']);
  room.ready([], [{ key: ORDINARY, since: 3 }]);
  room.add(ORDINARY);
  assert.deepEqual(room.writes, []);
  room.add(ORDINARY, { by: 'eve', since: 9 });
  assert.equal(room.groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
  room.add(ORDINARY, { by: 'ann', since: 12 });
  assert.equal(room.groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
  room.groups.accept(ORDINARY);
  assert.deepEqual(room.writes, [acceptance(12)]);
});

test('a group of a blocked person is hidden, then a request', async () => {
  const room = await setup(['eve']);
  room.ready(['eve']);
  room.add(ORDINARY, { by: 'eve' });
  room.add(CLOSED, { by: 'me' });
  const { groups } = room;
  assert.deepEqual(room.writes, []);
  assert.equal(groups.isConcealed(ORDINARY), true);
  assert.deepEqual(
    groups.rows().group.map((row) => row.chat),
    [CLOSED],
  );
  assert.deepEqual(
    groups.entries().map((entry) => entry.id),
    [CLOSED],
  );
  room.emit('blocked-contacts', []);
  assert.equal(groups.isConcealed(ORDINARY), false);
  assert.equal(groups.isRequest(ORDINARY), true);
  assert.deepEqual(room.writes, []);
  const row = groups.rows().group.find((item) => item.chat === ORDINARY);
  assert.equal(row.time, 'request');
});

test('accepting fails visibly when the list can not be written', async () => {
  const room = await setup();
  room.ready();
  room.add(ORDINARY, { by: 'eve' });
  room.state.writable = false;
  room.groups.accept(ORDINARY);
  assert.deepEqual(room.notes, ['Could not accept the group on this device']);
  assert.equal(room.groups.isRequest(ORDINARY), true);
});

test('a left request goes from the device once the node has it', async () => {
  const store = useStorage();
  store.setItem(LEAVING, JSON.stringify([ORDINARY, 'general']));
  const room = await setup();
  room.ready();
  room.add(ORDINARY, { by: 'eve' });
  room.app.chat = ORDINARY;
  await tick();
  assert.deepEqual(room.forgotten, []);
  room.app.summaries.set(ORDINARY, summaryOf(ORDINARY, { role: null }));
  room.groups.settle();
  room.groups.settle();
  await tick();
  assert.deepEqual(room.forgotten, [ORDINARY]);
  assert.equal(room.app.summaries.has(ORDINARY), false);
  assert.equal(room.app.chat, '');
  assert.equal(store.getItem(LEAVING), '[]');
  assert.deepEqual(room.reports, []);
});

test('a refused leaving keeps the group on the device', async () => {
  const store = useStorage();
  store.setItem(LEAVING, JSON.stringify([ORDINARY]));
  const room = await setup();
  room.ready();
  room.add(ORDINARY, { by: 'eve', role: 'owner' });
  const item = {
    opId: 'leave',
    type: 'members',
    status: 'failed',
    code: 'entry/owner',
  };
  room.groups.changed({ chat: ORDINARY, pending: [item] });
  await tick();
  assert.deepEqual(room.outbox, [['cancel', 'leave']]);
  assert.equal(store.getItem(LEAVING), '[]');
  room.app.summaries.set(ORDINARY, summaryOf(ORDINARY, { role: null }));
  room.groups.settle();
  await tick();
  assert.deepEqual(room.forgotten, []);
});

test('a refusal is shown once and entry/prior is sent once more', async () => {
  const room = await setup();
  const item = {
    opId: 'one',
    type: 'members',
    status: 'failed',
    code: 'entry/prior',
  };
  room.groups.changed({ chat: ORDINARY, pending: [item] });
  room.groups.changed({ chat: ORDINARY, pending: [item] });
  await tick();
  assert.deepEqual(room.outbox, [['retry', 'one']]);
  assert.deepEqual(room.notes, []);
  room.groups.changed({ chat: ORDINARY, pending: [item] });
  await tick();
  assert.deepEqual(room.outbox, [
    ['retry', 'one'],
    ['cancel', 'one'],
  ]);
  assert.deepEqual(room.notes, [
    'The members changed at the same time. Try again',
  ]);
  const message = { ...item, opId: 'two', type: 'message' };
  room.groups.changed({ chat: ORDINARY, pending: [message] });
  room.groups.changed({ chat: 'general', pending: [{ ...item, opId: 'x' }] });
  const odd = { ...item, opId: 'three', type: 'about', code: 'entry/odd' };
  room.groups.changed({ chat: ORDINARY, pending: [odd] });
  await tick();
  assert.equal(room.outbox.length, 3);
  assert.equal(
    plain(room.notes.at(-1)),
    'The node refused the change entry/odd',
  );
});

test('an about names the one it replaces, a refusal shows both', async () => {
  const room = await setup();
  room.add(ORDINARY, { by: 'me', role: 'owner', prior: 'op7' });
  const { app, groups } = room;
  const prior = groups.priorOf(ORDINARY);
  await groups.describe(ORDINARY, 'Later', prior);
  const [[kind, sent]] = room.outbox;
  assert.equal(kind, 'send');
  assert.equal(sent.target, 'op7');
  assert.deepEqual(sent.body, {
    name: 'Team',
    description: 'Later',
    picture: PICTURE,
  });
  const theirs = { kind: 'note', type: 'about', author: 'eve' };
  app.loadedWindow = () => ({ get: (id) => (id === 'op7' ? theirs : null) });
  const body = { name: 'Team', description: 'Mine' };
  const item = { opId: 'mine', type: 'about', status: 'failed', body };
  const refused = { ...item, code: 'entry/prior' };
  groups.changed({ chat: ORDINARY, pending: [refused] });
  groups.changed({ chat: ORDINARY, pending: [refused] });
  await tick();
  assert.equal(room.outbox.length, 1);
  const own = { ...theirs, author: 'me' };
  app.loadedWindow = () => ({ get: (id) => (id === 'op7' ? own : null) });
  groups.changed({ chat: ORDINARY, pending: [{ ...refused, opId: 'next' }] });
  await tick();
  const theirText =
    '@eve changed the group details at the same time: "Team: Plans". ' +
    'Yours were not saved: "Team: Mine"';
  const ownText =
    'You changed the group details on another device at the same time: ' +
    '"Team: Plans". The changes from this device were not saved: "Team: Mine"';
  assert.deepEqual(room.notes.map(plain), [theirText, ownText]);
});

test('rights follow the own role and the mode', async () => {
  const room = await setup();
  room.ready();
  const { groups } = room;
  const check = (chat, role, head = 5) => {
    room.add(chat, { by: 'me', role, head: { seq: head, shown: head } });
    return {
      moderate: groups.mayModerate(chat),
      write: groups.canWrite(chat),
      call: groups.canCall(chat, false),
      join: groups.canCall(chat, true),
      state: groups.stateOf(chat),
    };
  };
  const leader = { moderate: true, write: true, call: true, join: true };
  assert.deepEqual(check(ORDINARY, 'owner'), { ...leader, state: '' });
  assert.deepEqual(check(ORDINARY, 'admin'), { ...leader, state: '' });
  const member = { ...leader, moderate: false };
  assert.deepEqual(check(ORDINARY, 'member'), { ...member, state: '' });
  assert.deepEqual(check(CLOSED, 'owner'), { ...member, state: '' });
  assert.deepEqual(check(ORDINARY, 'reader'), {
    moderate: false,
    write: false,
    call: false,
    join: true,
    state: 'reader',
  });
  const out = { moderate: false, write: false, call: false, join: false };
  assert.deepEqual(check(ORDINARY, null), { ...out, state: 'removed' });
  assert.equal(check(ORDINARY, null, 0).state, '');
  assert.equal(groups.canWrite('general'), true);
});

test('notes of the timeline name the changes', async () => {
  const { timelineNote, isEarly } = await load();
  const nameOf = (userId) => `@${userId}`;
  const reader = { me: 'me', nameOf };
  const members = (author, add, remove = [], status = 'confirmed') =>
    plain(
      timelineNote(
        { kind: 'note', type: 'members', author, add, remove, status },
        reader,
      ),
    );
  const as = (role) => (userId) => ({ userId, role });
  assert.equal(members('me', [as('owner')('me')]), 'You created the group');
  assert.equal(
    members('ann', [
      as('member')('bob'),
      as('reader')('carl'),
      as('admin')('dan'),
      as('owner')('eve'),
    ]),
    '@ann made @eve owner · @ann made @dan admin · @ann added @bob · ' +
      '@ann added @carl as reader',
  );
  const five = ['a', 'b', 'c', 'd', 'e'].map(as('member'));
  assert.equal(members('ann', five), '@ann added @a, @b, @c and 2 more');
  assert.equal(members('ann', five.slice(0, 2)), '@ann added @a and @b');
  assert.equal(members('ann', [], ['ann']), '@ann left the group');
  assert.equal(
    members('ann', [], ['bob'], 'pending'),
    '@ann removed @bob · sending',
  );
  assert.equal(
    members('ann', [as('member')('bob')], [], 'failed'),
    '@ann added @bob · refused',
  );
  const about = (name) =>
    plain(
      timelineNote(
        { kind: 'note', type: 'about', author: 'ann', name },
        reader,
      ),
    );
  assert.equal(about('Team'), '@ann named the group “Team”');
  assert.equal(about(''), '@ann changed the group details');
  const early = { code: 'chat/before-joining', kind: undefined };
  assert.equal(isEarly(early), true);
  assert.equal(
    plain(timelineNote(early, reader)),
    'Messages from before you joined are not available',
  );
  assert.equal(timelineNote({ code: '', author: 'ann' }, reader), '');
});

test('notes have own sentences for the reader', async (t) => {
  const { timelineNote } = await load();
  const locale = await import('../application/static/locale.js');
  t.after(() => locale.setLanguage('en'));
  const english = (await import('../application/static/locale-en.js')).default;
  const reader = { me: 'me', nameOf: (userId) => `@${userId}` };
  const note = (fields) =>
    plain(timelineNote({ kind: 'note', type: 'members', ...fields }, reader));
  const by = (author, add, remove = []) => note({ author, add, remove });
  const named = (author, name) => note({ type: 'about', author, name });
  const as = (role, userId) => [{ userId, role }];
  const actor = [
    [by('me', as('owner', 'me')), 'You created the group'],
    [by('me', as('admin', 'me')), 'You became admin'],
    [by('me', as('member', 'me')), 'You became member'],
    [by('me', as('reader', 'me')), 'You became reader'],
    [by('me', as('owner', 'bob')), 'You made @bob owner'],
    [by('me', as('admin', 'bob')), 'You made @bob admin'],
    [by('me', as('member', 'bob')), 'You added @bob'],
    [by('me', as('reader', 'bob')), 'You added @bob as reader'],
    [by('me', [], ['bob']), 'You removed @bob'],
    [by('me', [], ['me']), 'You left the group'],
    [named('me', 'Team'), 'You named the group “Team”'],
    [named('me', ''), 'You changed the group details'],
  ];
  const object = [
    [by('ann', as('owner', 'me')), '@ann made you owner'],
    [by('ann', as('admin', 'me')), '@ann made you admin'],
    [by('ann', as('member', 'me')), '@ann added you'],
    [by('ann', as('reader', 'me')), '@ann added you as reader'],
    [by('ann', [], ['me']), '@ann removed you'],
  ];
  const both = [...as('member', 'me'), ...as('member', 'bob')];
  const shown = [
    ...actor,
    ...object,
    [by('ann', both), '@ann added you · @ann added @bob'],
    [by('ann', as('admin', 'ann')), '@ann became admin'],
  ];
  for (const [text, expected] of shown) assert.equal(text, expected);
  const forms = Object.fromEntries(
    Object.keys(english)
      .filter((key) => /\.(byYou|toYou)$/.test(key))
      .map((key) => [key, `<${key}>`]),
  );
  locale.setCatalogue('ru', forms);
  locale.setLanguage('ru');
  assert.equal(
    by('me', as('member', 'bob')),
    '<chat.groups.added.member.byYou>',
  );
  assert.equal(
    by('ann', as('member', 'me')),
    '<chat.groups.added.member.toYou>',
  );
  assert.equal(by('ann', [], ['me']), '<chat.groups.note.removed.toYou>');
});

test('chats, groups and feeds are listed as people see them', async () => {
  const room = await setup();
  room.ready();
  const { app, groups } = room;
  const kinds = () => {
    const { chat, group, feed } = groups.rows();
    const ids = (rows) => rows.map((row) => row.chat);
    return { chat: ids(chat), group: ids(group), feed: ids(feed) };
  };
  app.summaries.set(OPEN, summaryOf(OPEN, { role: null, by: '' }));
  room.add(CLOSED, { by: 'me' });
  room.add(ORDINARY, { by: 'me', writers: 'leaders' });
  assert.deepEqual(kinds(), { chat: [], group: [CLOSED], feed: [ORDINARY] });
  room.emit('subscriptions', [{ key: OPEN, on: true }]);
  assert.deepEqual(kinds().chat, [OPEN]);
  assert.equal(groups.rows().chat[0].icon, '💬');
  assert.equal(groups.isOnlyFollowed(OPEN), true);
  assert.equal(groups.canWrite(OPEN), true);
  assert.equal(groups.canWrite(ORDINARY), false);
  groups.unfollow(OPEN);
  const removal = { type: 'remove', key: OPEN };
  assert.deepEqual(room.writes.at(-1), {
    id: 'subscriptions',
    action: removal,
  });
});

test('every chat says who can read it', async () => {
  const { modeText, isClosed } = await load();
  const { isListed } = await import('../application/static/chat-entry.js');
  const pair = `${'a'.repeat(64)}_${'b'.repeat(64)}`;
  assert.match(modeText(OPEN), /^Everyone can read this chat/);
  assert.match(modeText(OPEN, 'leaders'), /^Everyone can read this feed/);
  assert.match(modeText(ORDINARY, 'leaders'), /^Members can read this feed/);
  assert.match(modeText(`${OPEN}/${POST}`), /^Everyone can read these/);
  assert.match(modeText(`direct:${pair}`), /^Only the two of you/);
  assert.match(modeText(ORDINARY), /^Members can read this group/);
  assert.match(modeText(CLOSED), /^Only members can read this group/);
  assert.equal(modeText('chat:closed:short'), '');
  assert.equal(modeText('hosted:chat:general'), '');
  assert.equal(isClosed(CLOSED), true);
  assert.equal(isClosed(ORDINARY), false);
  assert.equal(isListed(ORDINARY), true);
  assert.equal(isListed(OPEN), true);
  assert.equal(isListed(`${OPEN}/${POST}`), false);
  assert.equal(isListed(pair), false);
});
