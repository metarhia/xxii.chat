'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');

const STATIC = '../application/static/';
const ALICE = 'a'.repeat(64);
const BOB = 'b'.repeat(64);
const OP = 'AAAAAAAAAAAAAAAAAAAAAA';

const codeOf = async (task) => {
  try {
    await task();
  } catch (error) {
    return error.code ?? error.message;
  }
  return '';
};

const load = async () => ({
  entry: await import(`${STATIC}chat-entry.js`),
  canonical: await import(`${STATIC}canonical.js`),
  suite: await import(`${STATIC}suite.js`),
});

const founded = async (m, options = {}) => {
  const { mode = 'closed', writers = 'all', founder = ALICE } = options;
  const salt = m.canonical.b64u(m.suite.randomBytes(16));
  const founding = { mode, writers, founder, salt };
  const id = await m.entry.chatIdOf(founding);
  const scope = `chat:${mode}:${id}`;
  const add = [{ userId: founder, role: 'owner' }];
  const body = { prior: 0, add, remove: [], founding };
  return { founding, id, scope, body };
};

test('chat scopes name their mode and id', async () => {
  const m = await load();
  const { id, scope } = await founded(m, { mode: 'open' });
  assert.equal(id.length, 22);
  assert.deepEqual(m.entry.chatOf(scope), {
    scope,
    kind: 'chat',
    mode: 'open',
    id,
    post: '',
  });
  const thread = `chat:open:${id}/${OP}`;
  const comments = m.entry.chatOf(thread);
  assert.equal(comments.kind, 'comments');
  assert.equal(comments.post, OP);
  const wrong = [`chat:closed:${id}/${OP}`, `chat:open:${id}x`, 'chat:x:y'];
  for (const item of wrong) {
    assert.equal(await codeOf(() => m.entry.chatOf(item)), 'entry/chat');
  }
});

test('the first members entry names its founding', async () => {
  const m = await load();
  const { scope, body, founding, id } = await founded(m);
  const author = { userId: ALICE };
  assert.deepEqual(await m.entry.checkFounding(scope, author, body), founding);
  const later = { prior: 1, add: [{ userId: BOB, role: 'member' }] };
  const next = { ...later, remove: [] };
  assert.equal(await m.entry.checkFounding(scope, author, next), null);
  const refused = async (target, by, given) => {
    const task = () => m.entry.checkFounding(target, by, given);
    assert.equal(await codeOf(task), 'entry/founding');
  };
  await refused(`chat:ordinary:${id}`, author, body);
  await refused(scope, { userId: BOB }, body);
  const member = [{ userId: ALICE, role: 'member' }];
  await refused(scope, author, { ...body, add: member });
  await refused(scope, author, { ...body, remove: [BOB] });
  const salt = m.canonical.b64u(m.suite.randomBytes(16));
  await refused(scope, author, { ...body, founding: { ...founding, salt } });
  const bare = { prior: 0, add: body.add, remove: [] };
  await refused(scope, author, bare);
  await refused(scope, author, { ...next, founding });
  const feed = await founded(m, { writers: 'leaders' });
  await refused(feed.scope, author, feed.body);
  const early = () => m.entry.checkBody('members', { ...next, founding });
  assert.equal(await codeOf(early), 'entry/founding');
});

test('a founding entry is signed and read back', async () => {
  const m = await load();
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  const device = alice.devices.a;
  const { scope, body } = await founded(m, { founder: alice.userId });
  const made = await m.entry.createListEntry({
    scope,
    type: 'members',
    body,
    userId: alice.userId,
    deviceId: device.deviceId,
    signPrivate: device.keys.signPrivate,
  });
  const parsed = m.entry.readEntry(made.text);
  await m.entry.verifyListEntry(parsed, alice.state(), 1);
  const found = await m.entry.checkFounding(scope, parsed.header, parsed.body);
  assert.equal(found.founder, alice.userId);
});

test('what a chat is shown as and which types it takes', async () => {
  const m = await load();
  const open = await founded(m, { mode: 'open' });
  const ordinary = await founded(m, { mode: 'ordinary' });
  const closed = await founded(m, { mode: 'closed' });
  const { shownAs, typesOf } = m.entry;
  assert.equal(shownAs({ scope: open.scope, writers: 'all' }), 'chat');
  assert.equal(shownAs({ scope: open.scope, writers: 'leaders' }), 'feed');
  assert.equal(shownAs({ scope: ordinary.scope }), 'group');
  assert.equal(shownAs({ scope: closed.scope }), 'group');
  assert.equal(shownAs({ scope: `chat:open:${open.id}/${OP}` }), 'comments');
  assert.equal(shownAs({ scope: `direct:${ALICE}_${BOB}` }), 'direct');
  assert.equal(m.entry.isChat('hosted:chat:general'), false);
  assert.equal(m.entry.isChat(`group:closed:${open.id}`), false);
  assert.equal(m.entry.isRostered(open.scope), false);
  assert.equal(m.entry.isRostered(ordinary.scope), true);
  assert.equal(m.entry.isRostered(closed.scope), true);
  assert.ok(typesOf('feed').includes('message'));
  assert.ok(!typesOf('feed').includes('keys'));
  assert.ok(!typesOf('direct').includes('members'));
  assert.ok(!typesOf('comments').includes('about'));
  assert.ok(!typesOf('chat').includes('post'));
});

test('a message may have a title and 65,536 characters', async () => {
  const m = await load();
  const long = 'x'.repeat(65536);
  const body = { content: long, title: 'News', nick: 'n', timestamp: 1 };
  assert.deepEqual(m.entry.checkBody('message', body), body);
  const longer = { ...body, content: `${long}x` };
  const task = () => m.entry.checkBody('message', longer);
  assert.equal(await codeOf(task), 'entry/body');
});
