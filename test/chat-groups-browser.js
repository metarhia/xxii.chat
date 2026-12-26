'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const STATIC = path.join(__dirname, '..', 'application', 'static');
const TYPES = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
};
const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/default.css"></head><body></body></html>`;
const PHONE = { width: 360, height: 720, deviceScaleFactor: 1, mobile: true };

const reply = async (request, response) => {
  const { pathname } = new URL(request.url, 'http://localhost');
  if (pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/html' });
    return void response.end(PAGE);
  }
  const file = path.join(STATIC, path.normalize(pathname));
  try {
    const data = await fs.readFile(file);
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': type });
    response.end(data);
  } catch {
    response.writeHead(404);
    response.end();
  }
};

const serve = async (t) => {
  const server = http.createServer((request, response) => {
    reply(request, response);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  harness.defer(t, () => server[Symbol.asyncDispose](), 'servers');
  return `http://127.0.0.1:${server.address().port}/`;
};

const openPage = async (t, viewport = null) => {
  const browser = await harness.launch(t);
  const url = await serve(t);
  const { sessionId } = await harness.openTab(browser);
  if (viewport) {
    const metrics = 'Emulation.setDeviceMetricsOverride';
    await browser.request(metrics, viewport, sessionId);
  }
  await browser.request('Page.navigate', { url }, sessionId);
  const loaded = `location.href === ${JSON.stringify(url)} &&
    document.readyState === 'complete'`;
  const deadline = Date.now() + 15000;
  const isLoaded = () => browser.evaluate(sessionId, loaded).catch(() => false);
  for (let done = await isLoaded(); !done; done = await isLoaded()) {
    if (Date.now() > deadline) throw new Error('The page did not load');
    await delay(50);
  }
  return (source) =>
    browser.evaluate(sessionId, `(async () => {\n${source}\n})()`);
};

const FIXTURE = `{
  const { ChatGroups } = await import('/chat-groups.js');
  const ORDINARY = 'chat:ordinary:GroupOneGroupOneGroupA';
  const ME = 'a'.repeat(64);
  const ANN = 'b'.repeat(64);
  const idOf = (index) => index.toString(16).padStart(64, '0');
  const membersOf = (count, from) =>
    Array.from({ length: count }, (_, index) => ({
      userId: idOf(from + index),
      role: 'member',
    }));
  const pages = [];
  const sent = [];
  const notes = [];
  const founded = [];
  const first = [
    { userId: ME, role: 'owner' },
    { userId: ANN, role: 'admin' },
    ...membersOf(254, 16),
  ];
  const listeners = new Map();
  const chat = {
    found: async (args) => {
      founded.push(args);
      return { chat: 'chat:' + args.mode + ':GroupTwoGroupTwoGroupA' };
    },
    members: async (args) => {
      pages.push(args);
      if (args.after) return { items: membersOf(2, 400), next: null };
      const given = globalThis.firstPage;
      if (given) return { items: given, next: null };
      return { items: first, next: 'next' };
    },
    send: async (args) => {
      sent.push(args);
      return { opId: 'op' };
    },
    forget: async () => {},
  };
  const app = {
    api: { chat },
    metacom: null,
    userId: ME,
    chat: ORDINARY,
    panels: [],
    summaries: new Map(),
    personal: {
      scope: () => 'personal',
      subscribe: (id, listener) => void listeners.set(id, listener),
      write: () => true,
      lookup: (id, key) =>
        id === 'contacts' && key === ANN ? { key, on: true } : undefined,
    },
    directList: new Map(),
    unread: new Map(),
    personalChanged: () => {},
    countUnread: () => {},
    canUsePersonal: () => true,
    contactsLoaded: () => true,
    logger: { log: () => {} },
    showNotification: (text) => void notes.push(text),
    report: (error) => void notes.push(error.message),
    render: () => {},
    scheduleRender: () => {},
    selectChat: (id) => {
      app.chat = id;
    },
    showPanel: (name) => void app.panels.push(name),
    loadedWindow: () => null,
    isHiddenChat: () => false,
    personName: (userId) => (userId === ME ? 'you' : '@' + userId.slice(-3)),
    lastTime: () => 0,
    unreadOf: () => 0,
    navRow: () => ({}),
  };
  const summaryOf = (fields) => ({
    chat: ORDINARY,
    head: { seq: 5, shown: 5 },
    role: 'owner',
    by: ME,
    since: 2,
    about: { name: 'Night owls', description: 'Plans' },
    ...fields,
  });
  app.summaries.set(ORDINARY, summaryOf({}));
  const groups = new ChatGroups(app);
  listeners.get('blocked-contacts')?.([]);
  listeners.get('accepted-groups')?.([]);
  listeners.get('contacts')?.([]);
  const host = document.createElement('div');
  document.body.append(host);
  const contacts = [{ peer: ANN, nick: 'ann' }];
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const paint = async () => {
    groups.paint(host, ORDINARY, contacts);
    await tick();
  };
  const visible = (selector) => {
    const node = host.querySelector(selector);
    return node !== null && !node.closest('[hidden]');
  };
  const labels = (select) => [...select.options].map((node) => node.value);
  Object.assign(globalThis, {
    fixture: { groups, app, host, pages, sent, notes, paint, visible, founded },
    fixtureData: { ORDINARY, ME, ANN, summaryOf, labels, tick, contacts },
  });
}`;

test('a request bar shows text as text and sends its actions', async (t) => {
  const evaluate = await openPage(t);
  const result = await evaluate(`
    await import('/contact-request.js');
    const bar = document.createElement('xxii-contact-request');
    document.body.append(bar);
    const actions = [];
    bar.addEventListener('xxii-contact-request-action', (event) => {
      actions.push(event.detail);
    });
    const chat = 'chat:ordinary:GroupOneGroupOneGroupA';
    bar.paint(chat, 'invited', 'Added by <b>@eve</b>');
    const paragraphs = [...bar.querySelectorAll('p')];
    const texts = paragraphs.map((node) => node.textContent);
    const bold = bar.querySelector('b') !== null;
    const buttons = [...bar.querySelectorAll('button')];
    const invited = buttons.map((node) => node.dataset.action);
    for (const node of buttons) node.click();
    bar.paint(chat, 'removed');
    const removed = [...bar.querySelectorAll('button')].map(
      (node) => node.dataset.action,
    );
    const detail = bar.querySelector('.request-detail') !== null;
    bar.paint(chat, 'reader');
    const reader = bar.querySelectorAll('button').length;
    bar.paint(chat, '');
    const hidden = bar.classList.contains('hidden');
    return { texts, bold, invited, actions, removed, detail, reader, hidden };
  `);
  assert.deepEqual(result, {
    texts: ['Accept this group to see its messages.', 'Added by <b>@eve</b>'],
    bold: false,
    invited: ['accept', 'leave'],
    actions: ['accept', 'leave'],
    removed: ['delete'],
    detail: false,
    reader: 0,
    hidden: true,
  });
});

test('the sidebar lists groups with initials, requests and more', async (t) => {
  const evaluate = await openPage(t);
  const result = await evaluate(`
    await import('/chat-sidebar.js');
    const sidebar = document.createElement('xxii-chat-sidebar');
    document.body.append(sidebar);
    let created = 0;
    sidebar.addEventListener('xxii-sidebar-create', (event) => {
      if (event.detail === 'group') created += 1;
    });
    const row = (index, extra = {}) => ({
      chat: 'g' + index,
      id: 'g' + index,
      kind: 'group',
      name: 'Team ' + index,
      time: '12:00',
      active: false,
      pinned: false,
      unread: 0,
      mentions: 0,
      replies: 0,
      call: null,
      image: '',
      ...extra,
    });
    const rows = [
      row(1, { name: '<i>Night</i> owls', time: 'request' }),
      row(2, { unread: 3 }),
    ];
    for (let index = 3; index <= 12; index++) rows.push(row(index));
    sidebar.paintGroups(rows);
    const items = () => [...sidebar.querySelectorAll('#group-list .nav-item')];
    const first = items()[0];
    const more = sidebar.querySelector('[data-show="group"]');
    const result = {
      count: items().length,
      name: first.querySelector('.name').textContent,
      italic: first.querySelector('i') !== null,
      initials: first.querySelector('.icon').textContent,
      picture: first.querySelector('.icon img') !== null,
      time: first.querySelector('.time').textContent,
      badge: items()[1].querySelector('.badge').textContent,
      more: more.textContent.replace(/[\u2068\u2069]/g, ''),
    };
    more.click();
    result.expanded = items().length;
    const add = sidebar.querySelector('[data-create="group"]');
    add.focus();
    result.focused = document.activeElement === add;
    add.click();
    result.created = created;
    result.label = add.getAttribute('aria-label');
    return result;
  `);
  assert.deepEqual(result, {
    count: 10,
    name: '<i>Night</i> owls',
    italic: false,
    initials: '<O',
    picture: false,
    time: 'request',
    badge: '3',
    more: 'Show 2 more',
    expanded: 12,
    focused: true,
    created: 1,
    label: 'New group',
  });
});

test('the panel says who can read and holds the group view', async (t) => {
  const evaluate = await openPage(t);
  const result = await evaluate(`
    await import('/chat-panel.js');
    const panel = document.createElement('xxii-chat-panel');
    document.body.append(panel);
    const mode = panel.querySelector('#panel-mode');
    const list = panel.querySelector('#member-list');
    panel.mode = 'Members can read this group.';
    const shown = [mode.textContent, mode.hidden];
    panel.mode = '';
    const empty = mode.hidden;
    panel.group = true;
    const group = [panel.groupView.hidden, list.hidden];
    panel.group = false;
    const other = [panel.groupView.hidden, list.hidden];
    return { shown, empty, group, other };
  `);
  assert.deepEqual(result, {
    shown: ['Members can read this group.', false],
    empty: true,
    group: [false, true],
    other: [true, false],
  });
});

test('the members panel shows what the own role allows', async (t) => {
  const evaluate = await openPage(t);
  const owner = await evaluate(`
    ${FIXTURE}
    const { host, pages, paint, visible } = fixture;
    const { labels } = fixtureData;
    await paint();
    const rows = host.querySelectorAll('.group-member');
    const annRow = rows[1];
    const more = [...host.querySelectorAll('button')].find(
      (node) => node.textContent === 'Show more members',
    );
    const result = {
      name: host.querySelector('.group-name').textContent,
      initials: host.querySelector('.group-picture').textContent,
      description: host.querySelector('.group-description').textContent,
      edit: visible('.group-about button'),
      add: visible('.group-add'),
      roles: labels(host.querySelectorAll('.group-add select')[1]),
      rows: rows.length,
      ownRemove: rows[0].querySelector('button') !== null,
      annRoles: labels(annRow.querySelector('select')),
      annRemove: annRow
        .querySelector('button')
        ?.getAttribute('aria-label')
        .replace(/[\u2068\u2069]/g, ''),
      more: !more.hidden,
    };
    more.click();
    await fixtureData.tick();
    result.pages = pages;
    result.after = host.querySelectorAll('.group-member').length;
    result.moreHidden = more.hidden;
    return result;
  `);
  assert.deepEqual(owner, {
    name: 'Night owls',
    initials: 'NO',
    description: 'Plans',
    edit: true,
    add: true,
    roles: ['owner', 'admin', 'member', 'reader'],
    rows: 256,
    ownRemove: false,
    annRoles: ['owner', 'admin', 'member', 'reader'],
    annRemove: 'Remove @bbb',
    more: true,
    pages: [
      { chat: 'chat:ordinary:GroupOneGroupOneGroupA' },
      { chat: 'chat:ordinary:GroupOneGroupOneGroupA', after: 'next' },
    ],
    after: 258,
    moreHidden: true,
  });

  const member = await evaluate(`
    const { app, groups, host, paint, visible } = fixture;
    const { ORDINARY, ME, ANN, summaryOf } = fixtureData;
    globalThis.firstPage = [
      { userId: ME, role: 'member' },
      { userId: ANN, role: 'admin' },
    ];
    app.summaries.set(ORDINARY, summaryOf({ role: 'member' }));
    groups.reset();
    await paint();
    const rows = host.querySelectorAll('.group-member');
    return {
      edit: visible('.group-about button'),
      add: visible('.group-add'),
      selects: host.querySelectorAll('.group-member select').length,
      removes: host.querySelectorAll('.group-member button').length,
      role: host.querySelector('.group-role').textContent,
      rows: rows.length,
    };
  `);
  assert.deepEqual(member, {
    edit: false,
    add: false,
    selects: 0,
    removes: 0,
    role: 'You are a member.',
    rows: 2,
  });

  const request = await evaluate(`
    const { app, host, paint, visible } = fixture;
    const { ORDINARY, summaryOf } = fixtureData;
    const picture = { blob: 'c'.repeat(64), name: 'profile.jpg',
      mime: 'image/jpeg', size: 3 };
    const about = { name: 'Strangers', description: 'Buy now', picture };
    const by = 'e'.repeat(64);
    app.summaries.set(ORDINARY, summaryOf({ role: 'owner', by, about }));
    await paint();
    return {
      name: host.querySelector('.group-name').textContent,
      initials: host.querySelector('.group-picture').textContent,
      picture: host.querySelector('.group-picture img') !== null,
      description: visible('.group-description'),
      edit: visible('.group-about button'),
      add: visible('.group-add'),
      selects: host.querySelectorAll('.group-member select').length,
    };
  `);
  assert.deepEqual(request, {
    name: 'Strangers',
    initials: 'ST',
    picture: false,
    description: false,
    edit: false,
    add: false,
    selects: 0,
  });
});

test('adding checks the id and the last owner may not leave', async (t) => {
  const evaluate = await openPage(t);
  const result = await evaluate(`
    globalThis.firstPage = [{ userId: 'a'.repeat(64), role: 'owner' }];
    ${FIXTURE}
    const { groups, host, sent, notes, paint } = fixture;
    const { ORDINARY } = fixtureData;
    await paint();
    const form = host.querySelector('.group-add');
    const fields = form.querySelectorAll('select, input');
    const contact = fields[0];
    const person = fields[1];
    const role = fields[2];
    person.value = 'not an id';
    form.requestSubmit();
    person.value = 'D'.repeat(64);
    role.value = 'reader';
    form.requestSubmit();
    contact.value = 'b'.repeat(64);
    role.value = 'member';
    form.requestSubmit();
    await groups.leave(ORDINARY);
    return { sent, notes, typed: person.value };
  `);
  assert.deepEqual(result.notes, [
    'Choose a contact or enter the id of a person',
    'You are the last owner. Name another owner first',
  ]);
  const ordinary = 'chat:ordinary:GroupOneGroupOneGroupA';
  assert.deepEqual(result.sent, [
    {
      chat: ordinary,
      type: 'members',
      body: { add: [{ userId: 'd'.repeat(64), role: 'reader' }], remove: [] },
    },
    {
      chat: ordinary,
      type: 'members',
      body: { add: [{ userId: 'b'.repeat(64), role: 'member' }], remove: [] },
    },
  ]);
  assert.equal(result.typed, '');
});

test('a new group is asked for in a dialog that fits a phone', async (t) => {
  const evaluate = await openPage(t, PHONE);
  const result = await evaluate(`
    ${FIXTURE}
    const { groups, app, sent, founded } = fixture;
    const { tick } = fixtureData;
    const cancelled = groups.create('group');
    await tick();
    const first = document.querySelector('dialog.group-dialog');
    const typing = document.activeElement === first.querySelector('input');
    first.querySelector('.confirm-cancel').click();
    await cancelled;
    const afterCancel = sent.length + founded.length;
    const creating = groups.create('group');
    await tick();
    const dialog = document.querySelector('dialog.group-dialog');
    const box = dialog.getBoundingClientRect();
    const fits = box.left >= 0 && box.right <= innerWidth;
    const answers = () =>
      [...dialog.querySelectorAll('input[type=radio]')].map((node) =>
        [node.value, node.checked, node.disabled]);
    const reason = dialog.querySelector('fieldset + fieldset + p');
    const modes = answers();
    const reasonShown = !reason.hidden;
    const submit = dialog.querySelector('.confirm-action');
    submit.click();
    await tick();
    const stillOpen = dialog.open;
    dialog.querySelector('input').value = '  Night owls  ';
    dialog.querySelector('input[name=entry][value=everybody]').click();
    dialog.querySelector('input[name=readable][value=no]').click();
    const closed = answers();
    const reasonText = reason.hidden ? '' : reason.textContent;
    submit.click();
    await creating;
    return {
      typing,
      afterCancel,
      fits,
      modes,
      reasonShown,
      closed,
      reasonText,
      stillOpen,
      founded,
      sent,
      chat: app.chat,
      panels: app.panels,
      left: document.querySelectorAll('dialog').length,
    };
  `);
  assert.equal(result.typing, true);
  assert.equal(result.afterCancel, 0);
  assert.equal(result.fits, true);
  assert.deepEqual(result.modes, [
    ['yes', true, false],
    ['no', false, false],
    ['invited', true, false],
    ['everybody', false, false],
  ]);
  assert.equal(result.reasonShown, false);
  assert.deepEqual(result.closed, [
    ['yes', false, false],
    ['no', true, false],
    ['invited', true, false],
    ['everybody', false, true],
  ]);
  assert.match(result.reasonText, /readable by the server/);
  assert.equal(result.stillOpen, true);
  assert.equal(result.left, 0);
  assert.deepEqual(result.founded, [{ mode: 'closed', writers: 'all' }]);
  assert.equal(result.chat, 'chat:closed:GroupTwoGroupTwoGroupA');
  assert.deepEqual(result.sent, [
    {
      chat: result.chat,
      type: 'about',
      target: '',
      body: { name: 'Night owls' },
    },
  ]);
  assert.deepEqual(result.panels, ['members']);
});

test('a chat for everybody is created as a public chat', async (t) => {
  const evaluate = await openPage(t, PHONE);
  const result = await evaluate(`
    ${FIXTURE}
    const { groups, sent, founded, app } = fixture;
    const { tick } = fixtureData;
    const creating = groups.create('chat');
    await tick();
    const dialog = document.querySelector('dialog.group-dialog');
    const chosen = [...dialog.querySelectorAll('input[type=radio]:checked')]
      .map((node) => node.value);
    const picture = dialog.querySelector('input[type=file]');
    const pictureShown = !picture.closest('[hidden]');
    const [name, description] = dialog.querySelectorAll('input, textarea');
    name.value = 'Town square';
    description.value = 'Open to all';
    dialog.querySelector('.confirm-action').click();
    await creating;
    return { chosen, pictureShown, founded, sent, chat: app.chat };
  `);
  assert.deepEqual(result.chosen, ['yes', 'everybody']);
  assert.equal(result.pictureShown, true);
  assert.deepEqual(result.founded, [{ mode: 'open', writers: 'all' }]);
  assert.equal(result.chat, 'chat:open:GroupTwoGroupTwoGroupA');
  assert.deepEqual(result.sent, [
    {
      chat: result.chat,
      type: 'about',
      target: '',
      body: { name: 'Town square', description: 'Open to all' },
    },
  ]);
});

test('a closed group shows its place limit only near it', async (t) => {
  const evaluate = await openPage(t);
  const result = await evaluate(`
    ${FIXTURE}
    const { groups, host, paint } = fixture;
    const { summaryOf } = fixtureData;
    const CLOSED = 'chat:closed:GroupTwoGroupTwoGroupA';
    const { app } = fixture;
    const shown = [];
    for (const members of [899, 950, 1000]) {
      app.summaries.set(CLOSED, summaryOf({ chat: CLOSED, members }));
      groups.paint(host, CLOSED, []);
      await new Promise((resolve) => setTimeout(resolve, 0));
      const places = host.querySelector('[role=status].group-role');
      const form = host.querySelector('.group-add');
      shown.push([
        places.hidden
          ? ''
          : places.textContent.replace(/[\u2068\u2069]/g, ''),
        form.hidden,
      ]);
    }
    return shown;
  `);
  assert.deepEqual(result, [
    ['', false],
    ['950 of 1,000 people: a closed group takes no more', false],
    ['The group is full: a closed group takes at most 1,000 people', true],
  ]);
});
