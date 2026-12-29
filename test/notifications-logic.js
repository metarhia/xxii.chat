'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { flush, stubProperty } = require('./fakes.js');

const settings = import('../application/static/app-settings.js');
const notice = import('../application/static/message-notice.js');
const worker = import('../application/static/notifications.js');
const plainText = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');

const ME = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const PAIR = `${ME}_${OTHER}`;
const ON = { notifyDirect: true, notifyReplies: true, notifyText: true };
const names = {
  nick: (peer, nick) => nick || `nick-${peer}`,
  chat: (chat) => `!${chat}`,
};

const input = (record, extra = {}) => ({
  id: 'm1',
  record: { author: OTHER, nick: 'alex', timestamp: 1, ...record },
  isReply: false,
  me: ME,
  settings: ON,
  names,
  ...extra,
});

test('ring volume maps linearly to the peak gain', async () => {
  const { ringGainOf } = await settings;
  assert.equal(ringGainOf(0), 0);
  assert.equal(ringGainOf(50), 0.05);
  assert.equal(ringGainOf(100), 0.1);
  assert.equal(ringGainOf(250), 0.1);
  assert.equal(ringGainOf(-5), 0);
  assert.equal(ringGainOf('loud'), 0.05);
  assert.equal(ringGainOf(NaN), 0.05);
});

test('a direct message is titled with the nick', async () => {
  const { noticeOf } = await notice;
  const record = { chat: PAIR, content: 'hello **there**' };
  const result = noticeOf(input(record));
  assert.deepEqual(result, {
    type: 'xxii:notify',
    title: '@alex',
    body: 'hello there',
    tag: 'message:m1',
    chat: PAIR,
    message: 'm1',
  });
});

test('a hidden chat sends no notice', async () => {
  const { noticeOf } = await notice;
  const record = { chat: PAIR, content: 'hello' };
  const isHidden = (chat) => chat === PAIR;
  assert.equal(noticeOf(input(record, { isHidden })), null);
  const returning = (chat, item) => chat === PAIR && item.timestamp <= 0;
  assert.equal(noticeOf(input(record, { isHidden: returning })).chat, PAIR);
  const seen = [];
  const spy = (chat, item) => seen.push([chat, item.content]);
  noticeOf(input(record, { isHidden: spy }));
  assert.deepEqual(seen, [[PAIR, 'hello']]);
  const other = (chat) => chat === 'elsewhere';
  assert.equal(noticeOf(input(record, { isHidden: other })).chat, PAIR);
});

test('a reply in a group names the chat', async () => {
  const { noticeOf } = await notice;
  const record = { chat: 'general', replyTo: 'm0', content: 'agreed' };
  const result = noticeOf(input(record, { isReply: true }));
  assert.equal(plainText(result.title), '@alex replied in !general');
  assert.equal(result.body, 'agreed');
  assert.equal(result.chat, 'general');
});

test('a post reply uses the feed label', async () => {
  const { noticeOf } = await notice;
  const record = { feed: 'news', replyTo: 'm0', content: 'nice' };
  const result = noticeOf(input(record, { isReply: true }));
  assert.equal(plainText(result.title), '@alex replied in !news');
});

test('a followed thread and a mention notify too', async () => {
  const { noticeOf } = await notice;
  const record = { chat: 'general', replyTo: 'm0', content: 'more' };
  const isFollowed = (chat, root) => chat === 'general' && root === 'm0';
  const followed = noticeOf(input(record, { isFollowed }));
  assert.equal(plainText(followed.title), '@alex replied in !general');
  const isMention = () => true;
  const plain = { chat: 'general', content: '@me look' };
  const mention = noticeOf(input(plain, { isMention }));
  assert.equal(plainText(mention.title), '@alex mentioned you in !general');
  const quiet = { ...ON, notifyReplies: false };
  assert.equal(noticeOf(input(plain, { isMention, settings: quiet })), null);
});

test('notifyText off hides the text', async () => {
  const { noticeOf } = await notice;
  const record = { chat: PAIR, content: 'secret plan' };
  const off = { ...ON, notifyText: false };
  const result = noticeOf(input(record, { settings: off }));
  assert.equal(result.body, 'New message');
});

test('the body is cut at 100 characters of plain text', async () => {
  const { noticeOf, bodyOf } = await notice;
  const long = 'x'.repeat(250);
  const result = noticeOf(input({ chat: PAIR, content: long }));
  assert.equal(result.body, 'x'.repeat(100));
  assert.equal(
    bodyOf('# Title\n\n**bold** [link](https://a.b)', true).includes('*'),
    false,
  );
  assert.equal(bodyOf('', true), 'New message');
  assert.equal(bodyOf('   ', true), 'New message');
  assert.equal(bodyOf(undefined, true), 'New message');
});

test('settings and authors decide whether to notify', async () => {
  const { noticeOf } = await notice;
  const direct = { chat: PAIR, content: 'hi' };
  const reply = { chat: 'general', replyTo: 'm0', content: 'hi' };
  const isReply = true;
  const plain = { chat: 'general', content: 'hi' };
  const off = { ...ON, notifyDirect: false, notifyReplies: false };
  assert.equal(noticeOf(input(direct, { settings: off })), null);
  assert.equal(noticeOf(input(reply, { isReply, settings: off })), null);
  assert.equal(noticeOf(input(plain)), null);
  assert.equal(noticeOf(input(reply)), null);
  assert.equal(noticeOf(input({ ...direct, author: ME })), null);
  assert.equal(noticeOf(input({ ...direct, deleted: 5 })), null);
  assert.equal(noticeOf(input({ content: 'no chat' })), null);
  assert.equal(
    noticeOf(input(direct, { canDirect: (chat) => chat !== PAIR })),
    null,
  );
  const onlyReplies = { ...ON, notifyDirect: false };
  const inDirect = { ...direct, replyTo: 'm0' };
  const result = noticeOf(input(inDirect, { isReply, settings: onlyReplies }));
  assert.equal(result.title, '@alex');
});

test('the nick falls back to the contact list', async () => {
  const { noticeOf } = await notice;
  const record = { chat: PAIR, nick: '', content: 'hi' };
  assert.equal(noticeOf(input(record)).title, `@nick-${OTHER}`);
});

test('the title names the account, not the nick of the entry', async () => {
  const { noticeOf } = await notice;
  const asked = [];
  const nick = (...args) => {
    asked.push(args);
    return 'Mallory ·bbbbbb';
  };
  const account = { ...names, nick };
  const record = { chat: PAIR, nick: 'Alice', content: 'hi' };
  const result = noticeOf(input(record, { names: account }));
  assert.equal(result.title, '@Mallory ·bbbbbb');
  assert.deepEqual(asked, [[OTHER, 'Alice', PAIR]]);
});

const stubGlobals = (t, { hidden = true, posted = [] } = {}) => {
  const values = {
    document: { hidden },
    Notification: { permission: 'granted' },
    navigator: {
      serviceWorker: {
        ready: Promise.resolve({
          active: { postMessage: (data) => posted.push(data) },
        }),
      },
    },
  };
  for (const name in values) {
    stubProperty(t, globalThis, name, values[name]);
  }
  return posted;
};

const DIRECT = `direct:${PAIR}`;

const itemOf = (seq, type = 'message', userId = OTHER) => ({
  chat: DIRECT,
  seq,
  period: 0,
  opId: `op${seq}`,
  type,
  target: type === 'message' ? '' : 'op1',
  userId,
  deviceId: 'device',
  body: { nick: 'alex', content: `text ${seq}`, mentions: [], timestamp: seq },
  status: 'confirmed',
  code: '',
});

const summaryOf = (last, extra = {}) => ({
  chat: DIRECT,
  head: { seq: last?.seq ?? 0, shown: last?.seq ?? 0 },
  last,
  unread: 0,
  mentions: 0,
  replies: 0,
  ...extra,
});

const noticesOf = async () => {
  const { MessageNotices } = await notice;
  return new MessageNotices({
    me: () => ME,
    names,
    preferences: () => ON,
  });
};

test('only fresh messages are posted, once each', async (t) => {
  const posted = stubGlobals(t);
  const notices = await noticesOf();
  const first = summaryOf(itemOf(1));
  notices.update(undefined, first);
  const second = summaryOf(itemOf(2));
  notices.update(first, second);
  notices.update(second, second);
  notices.update(second, summaryOf(itemOf(3, 'react')));
  notices.update(second, summaryOf(itemOf(2, 'message', ME)));
  notices.update(second, summaryOf(itemOf(3, 'message', ME)));
  await flush();
  assert.equal(posted.length, 1);
  assert.equal(posted[0].message, 'op2');
  assert.equal(posted[0].chat, PAIR);
  assert.equal(posted[0].title, '@alex');
  assert.equal(posted[0].body, 'text 2');
});

test('a head that moved before its entry still notifies', async (t) => {
  const posted = stubGlobals(t);
  const notices = await noticesOf();
  const read = { read: { seq: 0, shown: 0 } };
  const ahead = { ...summaryOf(null, read), head: { seq: 2, shown: 1 } };
  const arrived = summaryOf(itemOf(2), read);
  notices.update(summaryOf(itemOf(1), read), ahead);
  notices.update(ahead, arrived);
  notices.update(arrived, arrived);
  await flush();
  assert.deepEqual(
    posted.map(({ message }) => message),
    ['op2'],
  );
});

test('counts that moved before their entry still mention', async (t) => {
  const posted = stubGlobals(t);
  const { MessageNotices } = await notice;
  const preferences = () => ({ ...ON, notifyDirect: false });
  const notices = new MessageNotices({ me: () => ME, names, preferences });
  const read = { read: { seq: 0, shown: 0 } };
  const first = summaryOf(itemOf(1), read);
  const counted = { ...read, mentions: 1 };
  const ahead = { ...summaryOf(null, counted), head: { seq: 2, shown: 1 } };
  const arrived = summaryOf(itemOf(2), counted);
  notices.update(undefined, first);
  notices.update(first, ahead);
  notices.update(ahead, arrived);
  await flush();
  assert.deepEqual(
    posted.map(({ title }) => plainText(title)),
    [`@alex mentioned you in !${PAIR}`],
  );
});

test('a chat first seen after the list counts from its read', async (t) => {
  const posted = stubGlobals(t);
  const notices = await noticesOf();
  const unread = { read: { seq: 0, shown: 0 } };
  notices.update(undefined, summaryOf(itemOf(1), unread));
  notices.listed();
  notices.update(undefined, summaryOf(itemOf(2), unread));
  const read = { read: { seq: 3, shown: 3 } };
  notices.update(undefined, summaryOf(itemOf(3), read));
  await flush();
  assert.deepEqual(
    posted.map(({ message }) => message),
    ['op2'],
  );
});

test('an unknown followed thread waits and keeps the order', async (t) => {
  const posted = stubGlobals(t);
  const { MessageNotices } = await notice;
  const answers = [];
  const isFollowed = (chat, root) => {
    if (root !== 'old') return root === 'new';
    return new Promise((resolve) => void answers.push(resolve));
  };
  const hooks = { me: () => ME, names, preferences: () => ON, isFollowed };
  const notices = new MessageNotices(hooks);
  const GENERAL = 'chat:open:GeneralGeneralGeneralA';
  const reply = (seq, replyTo) => {
    const item = itemOf(seq);
    const last = { ...item, chat: GENERAL, body: { ...item.body, replyTo } };
    return summaryOf(last, { chat: GENERAL });
  };
  const start = summaryOf({ ...itemOf(1), chat: GENERAL }, { chat: GENERAL });
  const older = reply(2, 'old');
  const newer = reply(3, 'new');
  notices.update(start, older);
  notices.update(older, newer);
  await flush();
  assert.deepEqual(posted, []);
  answers[0](true);
  await flush();
  assert.deepEqual(
    posted.map(({ message, title }) => [message, plainText(title)]),
    [
      ['op2', `@alex replied in !${GENERAL}`],
      ['op3', `@alex replied in !${GENERAL}`],
    ],
  );
  notices.update(newer, reply(4, 'old'));
  notices.update(reply(4, 'old'), reply(5, 'other'));
  answers[1](false);
  await flush();
  assert.equal(posted.length, 2);
});

test('a visible page posts nothing', async (t) => {
  const posted = stubGlobals(t, { hidden: false });
  const notices = await noticesOf();
  notices.update(summaryOf(itemOf(1)), summaryOf(itemOf(2)));
  await flush();
  assert.equal(posted.length, 0);
});

const createScope = ({ visible = false, permission = 'granted' } = {}) => {
  const shown = [];
  const scope = {
    shown,
    Notification: { permission },
    registration: {
      scope: 'http://localhost/',
      showNotification: async (title, options) => {
        shown.push({ title, ...options });
      },
    },
    clients: {
      matchAll: async () => [
        { visibilityState: visible ? 'visible' : 'hidden' },
        { visibilityState: 'hidden' },
      ],
    },
  };
  return scope;
};

const send = async (scope, data, isLocked) => {
  const { onNotificationMessage } = await worker;
  const waits = [];
  const event = {
    data: { type: 'xxii:notify', ...data },
    source: { id: 'tab-1' },
    waitUntil: (promise) => waits.push(promise),
  };
  onNotificationMessage(scope, event, isLocked);
  await Promise.all(waits);
};

const data = (message, extra = {}) => ({
  title: 'alex',
  body: 'hi',
  tag: `message:${message}`,
  chat: PAIR,
  message,
  ...extra,
});

test('the worker shows one notification per message', async () => {
  const scope = createScope();
  await send(scope, data('a1'));
  await send(scope, data('a1'));
  assert.equal(scope.shown.length, 1);
  const [first] = scope.shown;
  assert.equal(first.tag, 'message:a1');
  assert.equal(first.body, 'hi');
  assert.deepEqual(first.data, {
    chat: PAIR,
    message: 'a1',
    clientId: 'tab-1',
  });
  await Promise.all([send(scope, data('a2')), send(scope, data('a2'))]);
  assert.equal(scope.shown.length, 2);
});

test('the worker skips visible windows, missing permission, junk', async () => {
  const visible = createScope({ visible: true });
  await send(visible, data('b1'));
  assert.equal(visible.shown.length, 0);
  visible.clients.matchAll = async () => [{ visibilityState: 'hidden' }];
  await send(visible, data('b1'));
  assert.equal(visible.shown.length, 1);
  const denied = createScope({ permission: 'denied' });
  await send(denied, data('b2'));
  assert.equal(denied.shown.length, 0);
  const junk = createScope();
  await send(junk, data('b3', { body: 42 }));
  await send(junk, data('b4', { title: '' }));
  assert.equal(junk.shown.length, 0);
});

test('a locked worker shows no message content', async () => {
  const scope = createScope();
  await send(scope, data('l1'), async () => true);
  assert.deepEqual(scope.shown, [
    {
      title: 'XXII Chat',
      body: 'Unlock to see new activity',
      tag: 'xxii:locked',
      data: {},
    },
  ]);
});

test('a click focuses the window and sends the route', async () => {
  const { onNotificationClick } = await worker;
  const messages = [];
  const opened = [];
  let focused = 0;
  const client = {
    id: 'tab-1',
    url: 'http://localhost/',
    focus: async () => focused++,
    postMessage: (message) => messages.push(message),
  };
  const scope = createScope();
  scope.clients.matchAll = async () => [client];
  scope.clients.openWindow = async (url) => opened.push(url);
  const click = async (notification) => {
    const waits = [];
    const event = { notification, waitUntil: (p) => waits.push(p) };
    onNotificationClick(scope, event);
    await Promise.all(waits);
  };
  const closed = [];
  const close = () => closed.push(1);
  const note = {
    close,
    data: { chat: PAIR, message: 'm1', clientId: 'tab-1' },
  };
  await click(note);
  assert.equal(focused, 1);
  assert.deepEqual(messages, [
    { type: 'xxii:open', chat: PAIR, message: 'm1' },
  ]);
  assert.equal(closed.length, 1);
  await click({ close, data: { clientId: 'tab-1' } });
  assert.equal(messages.length, 1);
  scope.clients.matchAll = async () => [];
  await click(note);
  assert.deepEqual(opened, [`/?chat=${PAIR}&message=m1`]);
  await click({ close, data: {} });
  assert.equal(opened[1], '/');
});
