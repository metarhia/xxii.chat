'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');
const { CHAT_READY, chatScript } = require('./fixtures/chat-tab.js');
const { foundChat, openSizedAs } = require('./fixtures/chat-found.js');

const { MEDIA_FLAGS, launch, startCallServer } = harness;

const DESKTOP = { width: 1280, height: 800, mobile: false };
const plain = (value) => `${value}`.replace(/[\u2068\u2069]/g, '');

const KEYS = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
};

test('sidebar actions', { timeout: 290000 }, async (t) => {
  await startCallServer(t);
  const home = await harness.general();
  const browser = await launch(t, MEDIA_FLAGS);

  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body, ms) => harness.wait(browser, session, body, ms);
  const front = (session) => browser.request('Page.bringToFront', {}, session);

  const key = async (session, name) => {
    await front(session);
    const params = { ...KEYS[name], type: 'keyDown' };
    await browser.request('Input.dispatchKeyEvent', params, session);
    const up = { ...KEYS[name], type: 'keyUp' };
    await browser.request('Input.dispatchKeyEvent', up, session);
  };

  const click = (session, selector) =>
    run(
      session,
      `document.querySelector(${JSON.stringify(selector)}).click();`,
    );

  const chatRow = (id) =>
    `document.querySelector('#chat-list [data-id="${id}"]')`;
  const feedRow = (id) =>
    `document.querySelector('#feed-list [data-id="${id}"]')`;
  const contactRow = (peer) =>
    `document.querySelector('#contact-list [data-peer="${peer}"]')`;
  const labels = (session) =>
    run(
      session,
      `return [...document.querySelectorAll('#nav-menu .menu-label')]
        .map((item) => item.textContent.trim());`,
    );

  const choose = async (session, action) => {
    await run(
      session,
      `document.querySelector('#nav-menu [data-action="${action}"]').click();
      return true;`,
    );
    await wait(session, `return !app.navMenu.isOpen;`);
  };

  const openRowMenu = async (session, row) => {
    await run(
      session,
      `app.render();
      app.toggleNavMenu(${row}.querySelector('.row-more'));
      return true;`,
    );
    await wait(session, `return app.navMenu.isOpen;`);
  };

  const hiddenOf = (session) =>
    run(
      session,
      `const { hidden } = app;
      return {
        chats: hidden.ids('chats'),
        feeds: hidden.ids('feeds'),
        contacts: hidden.ids('contacts').map((id) => ({
          id, at: hidden.hiddenAt('contacts', id)
        })),
      };`,
    );

  const toast = (session) =>
    run(
      session,
      `const toast = document.querySelector('#undo-toast');
      return toast.matches('.hidden') ? '' :
        toast.querySelector('#undo-text').textContent;`,
    );

  const say = (session, chat, text) =>
    run(
      session,
      chatScript(`return chatSend(${JSON.stringify(chat)},
        ${JSON.stringify(text)});`),
    );

  const { sessionId: ada, browserContextId: adaContext } = await openSizedAs(
    t,
    browser,
    'ada',
    DESKTOP,
  );
  const { sessionId: bob } = await openSizedAs(t, browser, 'bob', DESKTOP);
  await wait(ada, CHAT_READY);
  await wait(bob, CHAT_READY);
  const adaId = await run(ada, 'return app.userId;');
  const bobId = await run(bob, 'return app.userId;');
  const bobDeviceId = await run(bob, 'return app.deviceId;');
  const pair = [adaId, bobId].sort().join('_');

  await harness.establishDirect(browser, bob, ada);
  const designId = await foundChat(browser, ada, { name: 'design' });
  const newsId = await foundChat(browser, ada, { kind: 'feed', name: 'news' });
  await harness.openChat(browser, bob, designId);
  await harness.openChat(browser, bob, newsId);
  await wait(ada, `return app.mesh.peers.has('${bobDeviceId}');`, 30000);

  await t.test('handles and sidebar selection backgrounds', async () => {
    await run(ada, `app.selectChat('${home}'); app.render();`);
    const state = await run(
      ada,
      `
      const contact = ${contactRow(bobId)};
      const name = contact.querySelector('.name');
      const at = name.querySelector('.dot').getBoundingClientRect();
      const text = name.querySelector('.handle-text').getBoundingClientRect();
      const current = ${chatRow(home)};
      const other = ${chatRow(designId)};
      const paint = (row) => getComputedStyle(row).backgroundColor;
      const idle = paint(other);
      const open = paint(current);
      other.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      const selected = paint(other);
      const marked = other.querySelector('.row-more').ariaExpanded;
      const noLine = [other, current].every((row) =>
        getComputedStyle(row).boxShadow === 'none');
      const kept = paint(current) === open && app.chat === '${home}';
      app.navMenu.close();
      return { handle: name.textContent, gap: text.left - at.right,
        chat: other.querySelector('.name').textContent,
        feed: ${feedRow(newsId)}.querySelector('.name').textContent,
        distinct: new Set([idle, open, selected]).size,
        marked, noLine, kept, restored: paint(other) === idle };
    `,
    );
    assert.deepEqual(state, {
      handle: '@bob',
      gap: 0,
      chat: '!design',
      feed: '#news',
      distinct: 3,
      marked: 'true',
      noLine: true,
      kept: true,
      restored: true,
    });
  });

  await t.test('arrow keys select a row before Enter opens it', async () => {
    await front(ada);
    await run(ada, `${contactRow(bobId)}.querySelector('.name').focus();`);
    const down = {
      key: 'ArrowDown',
      code: 'ArrowDown',
      windowsVirtualKeyCode: 40,
    };
    const press = (type) =>
      browser.request('Input.dispatchKeyEvent', { ...down, type }, ada);
    await press('keyDown');
    await press('keyUp');
    const selected = await run(
      ada,
      `
      const row = document.activeElement.closest('.nav-item');
      return { id: row.dataset.id, current: app.chat,
        background: getComputedStyle(row).backgroundColor };
    `,
    );
    assert.equal(selected.current, home);
    assert.equal(selected.id, newsId);
    assert.notEqual(selected.background, 'rgba(0, 0, 0, 0)');
    await key(ada, 'Enter');
    assert.equal(await run(ada, 'return app.chat;'), selected.id);
    await run(ada, `app.selectChat('${home}');`);
  });

  await t.test('sidebar reuses rows by ID across updates', async () => {
    const result = await run(
      ada,
      `
      const sidebar = document.querySelector('xxii-chat-sidebar');
      const copy = sidebar.cloneNode(true);
      copy.hidden = true;
      document.body.append(copy);
      const room = {
        kind: 'chat', id: 'room', chat: 'room', name: 'room', icon: '#',
        time: '', active: true, unread: 0, replies: 0, call: null,
      };
      const view = { chat: [room], feed: [] };
      copy.paintChannels(view);
      const selector = '.chat-item[data-id="room"]';
      const row = copy.querySelector(selector);
      room.unread = 2;
      view.chat.unshift({ ...room, id: 'another', chat: 'another' });
      copy.paintChannels(view);
      const same = row === copy.querySelector(selector);
      const count = row.querySelector('.badge').textContent;
      copy.remove();
      return { same, count };
    `,
    );
    assert.deepEqual(result, { same: true, count: '2' });
  });

  await t.test('confirmations settle and release their dialog', async () => {
    await front(ada);
    const options = {
      title: 'Delete folder?',
      lines: ['Items stay in their sections.'],
      action: 'delete',
    };
    const openConfirm = async () => {
      await run(
        ada,
        `const { askConfirm } = await import('/confirm-dialog.js');
        document.querySelector('#settings-btn').focus();
        window.confirmResult = null;
        askConfirm(${JSON.stringify(options)}).then((result) => {
          window.confirmResult = result;
        });
        return true;`,
      );
      await wait(
        ada,
        `const dialog = document.querySelector('xxii-confirm dialog.confirm');
        return dialog?.open &&
          dialog.getAttribute('aria-label') === 'Delete folder?' &&
          document.activeElement.matches('.confirm-cancel');`,
      );
    };
    const settled = (result) =>
      wait(
        ada,
        `return window.confirmResult === ${result} &&
          !document.querySelector('xxii-confirm');`,
      );

    await openConfirm();
    await key(ada, 'Escape');
    await settled(false);
    assert.equal(
      await run(ada, 'return document.activeElement.id;'),
      'settings-btn',
    );

    await openConfirm();
    await key(ada, 'Enter');
    await settled(false);

    await openConfirm();
    await click(ada, '.confirm-action');
    await settled(true);

    await openConfirm();
    await run(
      ada,
      `document.querySelector('xxii-confirm').remove(); return true;`,
    );
    await settled(false);

    const emulate = (size) =>
      browser.request(
        'Emulation.setDeviceMetricsOverride',
        { ...size, deviceScaleFactor: 1 },
        ada,
      );
    await emulate({ width: 390, height: 844, mobile: true });
    try {
      await run(ada, `history.pushState({}, ''); return true;`);
      await openConfirm();
      await run(ada, `history.back(); return true;`);
      await settled(false);
    } finally {
      await emulate(DESKTOP);
    }

    const fallback = await run(
      ada,
      `const { askConfirm } = await import('/confirm-dialog.js');
      const proto = HTMLDialogElement.prototype;
      const original = { showModal: proto.showModal, confirm: window.confirm };
      let prompt;
      proto.showModal = undefined;
      window.confirm = (text) => { prompt = text; return true; };
      try {
        const result = await askConfirm(${JSON.stringify(options)});
        const open = !!document.querySelector('xxii-confirm');
        return { result, prompt, open };
      } finally {
        proto.showModal = original.showModal;
        window.confirm = original.confirm;
      }`,
    );
    assert.deepEqual(fallback, {
      result: true,
      prompt: 'Delete folder?\nItems stay in their sections.',
      open: false,
    });
  });

  await t.test('hiding a chat removes it and its unread count', async () => {
    await front(ada);
    await run(ada, `app.selectChat('${home}'); return true;`);
    await say(bob, designId, 'one');
    await say(bob, designId, 'two');
    await wait(
      ada,
      `app.render();
      return app.unreadOf('${designId}') === 2 &&
        document.title.replace(/[\u2068\u2069]/g, '').startsWith('(2)') &&
        ${chatRow(designId)}.querySelector('.badge').textContent === '2';`,
    );
    await openRowMenu(ada, chatRow(designId));
    const items = await labels(ada);
    assert.deepEqual(items, ['Pin', 'Hide chat']);
    await choose(ada, 'leave');
    await wait(ada, `app.render(); return ${chatRow(designId)} === null;`);
    assert.equal(plain(await toast(ada)), 'Hidden !design');
    assert.deepEqual((await hiddenOf(ada)).chats, [designId]);
    const head = `(app.summaryOf('${designId}')?.head.seq ?? 0)`;
    const before = await run(ada, `return ${head};`);
    await say(bob, designId, 'three');
    await wait(ada, `app.render(); return ${head} > ${before};`);
    const counts = await run(
      ada,
      `return { unread: app.unreadOf('${designId}'),
        title: document.title, listed: ${chatRow(designId)} !== null };`,
    );
    assert.deepEqual(counts, {
      unread: 0,
      title: 'XXII Chat',
      listed: false,
    });
  });

  await t.test(
    'Ctrl+K finds a hidden chat and opening restores it',
    async () => {
      await run(ada, `app.toggleSwitcher(); return true;`);
      const found = await run(
        ada,
        `const items = [...document.querySelectorAll('.switcher-list li')];
      const item = items.find((li) =>
        li.querySelector('.name')?.textContent === 'design');
      return { mark: item?.querySelector('.hidden-mark')?.textContent,
        others: items.filter((li) => li.querySelector('.hidden-mark'))
          .length };`,
      );
      assert.deepEqual(found, { mark: 'hidden', others: 1 });
      await run(
        ada,
        `const input = document.querySelector('#switcher input');
      input.value = 'design';
      input.dispatchEvent(new Event('input'));
      return true;`,
      );
      await key(ada, 'Enter');
      await wait(
        ada,
        `app.render();
      return app.chat === '${designId}' && ${chatRow(designId)} !== null;`,
      );
      assert.deepEqual((await hiddenOf(ada)).chats, []);
      assert.equal(await toast(ada), '');
    },
  );

  await t.test('undo brings an item back and the toast expires', async () => {
    await run(
      ada,
      `app.hideTarget({ kind: 'chat', id: '${designId}' });
      return true;`,
    );
    await wait(ada, `app.render(); return ${chatRow(designId)} === null;`);
    await click(ada, '#undo-btn');
    await wait(ada, `app.render(); return ${chatRow(designId)} !== null;`);
    assert.equal(await toast(ada), '');
    assert.deepEqual((await hiddenOf(ada)).chats, []);
    await run(
      ada,
      `app.hideTarget({ kind: 'chat', id: '${designId}' });
      return true;`,
    );
    assert.equal(plain(await toast(ada)), 'Hidden !design');
    await wait(
      ada,
      `return document.querySelector('#undo-toast').matches('.hidden');`,
      9000,
    );
    await run(ada, `app.revealChat('${designId}'); app.render(); return true;`);
  });

  await t.test('the sidebar hides a selected feed', async () => {
    await openRowMenu(ada, feedRow(newsId));
    assert.deepEqual(await labels(ada), ['Pin', 'Hide feed']);
    await choose(ada, 'leave');
    await wait(ada, `app.render(); return ${feedRow(newsId)} === null;`);
    assert.equal(plain(await toast(ada)), 'Hidden #news');
    assert.deepEqual((await hiddenOf(ada)).feeds, [newsId]);
    await click(ada, '#undo-btn');
    await wait(ada, `app.render(); return ${feedRow(newsId)} !== null;`);
  });

  await t.test('leaving the general chat stops following it', async () => {
    await openRowMenu(ada, chatRow(home));
    assert.deepEqual(await labels(ada), ['Pin', 'Leave chat']);
    await choose(ada, 'leave');
    await wait(
      ada,
      `return !app.groups.isFollowing('${home}') &&
      ${chatRow(home)} === null;`,
    );
    await click(ada, '#undo-btn');
    await wait(
      ada,
      `return app.groups.isFollowing('${home}') &&
      ${chatRow(home)} !== null;`,
    );
  });

  await t.test(
    'the header exposes conversation actions as glyphs',
    async () => {
      await run(ada, `app.selectChat('${designId}'); app.render();`);
      const glyphs = await run(
        ada,
        `
      const bar = document.querySelector('xxii-chat-header nav');
      return [...bar.querySelectorAll('button')].filter((b) => b.offsetWidth)
        .map((b) => [b.ariaLabel, b.querySelector('svg')?.dataset.icon,
          b.textContent.trim()]);
    `,
      );
      assert.deepEqual(glyphs, [
        ['Call', 'phone', ''],
        ['Search', 'search', ''],
        ['Pin list', 'pin-list', ''],
        ['Members', 'people', ''],
        ['Pin', 'pin', ''],
        ['Shared media', 'media', ''],
      ]);
      await click(ada, '#pins-btn');
      await wait(ada, `return app.panel === 'pins';`);
      await click(ada, '#pins-btn');
      await click(ada, '#pin-chat-btn');
      await wait(
        ada,
        `const mark = ${chatRow(designId)}.querySelector('.sidebar-pin');
        const pin = document.querySelector('#pin-chat-btn');
        return !mark.hidden && pin.ariaLabel === 'Unpin';`,
      );
      await click(ada, '#pin-chat-btn');
      await wait(
        ada,
        `return ${chatRow(designId)}.querySelector('.sidebar-pin')
      .hidden;`,
      );
      await click(ada, '#shared-media-btn');
      await wait(
        ada,
        `const title = document.querySelector('#collections-title');
        return app.app.viewName === 'collections' &&
          title.textContent === 'Shared media';`,
      );
      await run(ada, 'app.closeCollections();');
      await wait(ada, 'return app.pops === 0;');
      await harness.openChat(browser, ada, home);
      const bell = `document.querySelector('#follow-btn')`;
      assert.deepEqual(
        await run(
          ada,
          `const button = ${bell};
        return [button.ariaLabel, button.querySelector('svg').dataset.icon,
          button.textContent.trim()];`,
        ),
        ['Stop following', 'bell', ''],
      );
      await click(ada, '#follow-btn');
      await wait(
        ada,
        `return ${bell}.ariaLabel === 'Follow' &&
        !app.groups.isFollowing('${home}');`,
      );
      await click(ada, '#follow-btn');
      await wait(
        ada,
        `return ${bell}.ariaLabel === 'Stop following' &&
        app.groups.isFollowing('${home}');`,
      );
      await run(ada, `app.selectDirect('${bobId}'); app.render();`);
      assert.equal(await run(ada, `return ${bell}.hidden;`), true);
      await run(ada, `app.selectChat('${home}');`);
    },
  );

  const dialog = `document.querySelector('xxii-confirm dialog')`;
  const hideContact = () =>
    run(ada, `return app.hidden.hide('contacts', '${bobId}');`);

  await t.test('a hidden contact returns on a newer message', async () => {
    await wait(
      ada,
      `app.render(); return ${contactRow(bobId)} !== null;`,
      20000,
    );
    await wait(bob, `return app.scopeOf('${pair}') !== '';`);
    await run(bob, `app.selectDirect('${adaId}'); return true;`);
    await say(bob, pair, 'old hello');
    await wait(ada, `return app.unreadOf('${pair}') === 1;`, 30000);
    await run(
      ada,
      `app.selectChat('${home}');
      app.render();
      return true;`,
    );
    await openRowMenu(ada, contactRow(bobId));
    assert.deepEqual(await labels(ada), [
      'Pin',
      'Request contact',
      'Block contact',
      'Remove contact',
    ]);
    await choose(ada, 'leave');
    await wait(ada, `return ${dialog}?.open;`);
    await click(ada, 'xxii-confirm .confirm-cancel');
    await wait(ada, `return !document.querySelector('xxii-confirm');`);
    assert.equal(await run(ada, `return ${contactRow(bobId)} !== null;`), true);
    await hideContact();
    await wait(ada, `app.render(); return ${contactRow(bobId)} === null;`);
    const entry = (await hiddenOf(ada)).contacts[0];
    assert.equal(entry.id, bobId);
    assert.ok(entry.at > 0);
    await delay(300);
    const quiet = await run(
      ada,
      `app.render();
      return { listed: ${contactRow(bobId)} !== null,
        unread: app.unreadOf('${pair}'),
        hidden: app.isHiddenChat('${pair}') };`,
    );
    assert.deepEqual(quiet, { listed: false, unread: 0, hidden: true });
    await run(
      ada,
      `app.onRing({ call: 'ring-1', chat: app.scopeOf('${pair}'),
        from: { nick: 'bob', peer: '${bobId}' } });
      return true;`,
    );
    assert.equal(await run(ada, `return app.ring.call;`), '');
    await delay(50);
    await say(bob, pair, 'new hello');
    await wait(
      ada,
      `app.render();
      return ${contactRow(bobId)} !== null;`,
      30000,
    );
    assert.deepEqual((await hiddenOf(ada)).contacts, []);
    const badge = await run(
      ada,
      `return ${contactRow(bobId)}.querySelector('.badge').textContent;`,
    );
    assert.equal(badge, '2');
    await run(
      ada,
      `app.onRing({ call: 'ring-2', chat: app.scopeOf('${pair}'),
        from: { nick: 'bob', peer: '${bobId}' } });
      return true;`,
    );
    assert.equal(await run(ada, `return app.ring.call;`), 'ring-2');
    await run(ada, `app.ring.stop(); return true;`);
  });

  await t.test('a returning contact still sends a notice', async () => {
    await run(
      ada,
      `app.settings.appearance.set('notifyDirect', true);
      window.notices = [];
      Object.defineProperty(Notification, 'permission', {
        get: () => 'granted',
        configurable: true,
      });
      Object.defineProperty(document, 'hidden', {
        get: () => true,
        configurable: true,
      });
      const post = ServiceWorker.prototype.postMessage;
      ServiceWorker.prototype.postMessage = function (message) {
        if (message?.type === 'xxii:notify') window.notices.push(message);
        return post.apply(this, arguments);
      };
      return true;`,
    );
    await hideContact();
    assert.equal(await run(ada, `return app.isHiddenChat('${pair}');`), true);
    await delay(50);
    await say(bob, pair, 'notice me');
    await wait(
      ada,
      `return window.notices.some((item) => item.body === 'notice me');`,
      30000,
    );
    const state = await run(
      ada,
      `app.render();
      return { listed: ${contactRow(bobId)} !== null,
        hidden: app.isHiddenChat('${pair}'),
        chat: window.notices[0].chat };`,
    );
    assert.deepEqual(state, { listed: true, hidden: false, chat: pair });
    await run(
      ada,
      `app.settings.appearance.set('notifyDirect', false);
      delete document.hidden;
      return true;`,
    );
  });

  await t.test('collections open directly from the sidebar', async () => {
    const commands = {
      recordings: ['Recordings', 'recordings'],
      saved: ['Saved Messages', 'bookmark'],
      followed: ['Followed threads', 'threads'],
      playlists: ['Playlists', 'playlist'],
      later: ['Watch Later', 'clock'],
      continueWatching: ['Continue Watching', 'resume'],
    };
    const rows = await run(
      ada,
      `const buttons = document.querySelectorAll('#collection-list button');
      return [...buttons].map((button) => {
        const icon = button.querySelector('svg[aria-hidden="true"]');
        const entry = [button.textContent, icon?.dataset.icon];
        return [button.dataset.collection, entry];
      });`,
    );
    assert.deepEqual(rows, Object.entries(commands));
    for (const [id, [title]] of Object.entries(commands)) {
      if (id === 'recordings') continue;
      const result = await run(
        ada,
        `const item = document.querySelector('[data-collection="${id}"]');
        item.click();
        return {
          title: document.querySelector('#collections-title').textContent,
          focused: document.activeElement.id,
          current: item.getAttribute('aria-current'),
          view: app.app.viewName,
        };`,
      );
      assert.deepEqual(result, {
        title,
        focused: 'collections-title',
        current: 'page',
        view: 'collections',
      });
    }
    await run(ada, 'history.back();');
    await wait(
      ada,
      `return !app.app.viewName &&
      !document.querySelector('.sidebar-collection[aria-current]');`,
    );
    const emulate = (size) =>
      browser.request(
        'Emulation.setDeviceMetricsOverride',
        { ...size, deviceScaleFactor: 1 },
        ada,
      );
    await emulate({ width: 390, height: 844, mobile: true });
    try {
      await front(ada);
      const state = await run(ada, `return history.state;`);
      await run(
        ada,
        `
        app.toggleSidebar();
        document.querySelector('[data-collection="saved"]').click();
      `,
      );
      await wait(
        ada,
        `return app.app.viewName === 'collections' && !app.app.menuOpen &&
        document.querySelector('#sidebar').getBoundingClientRect().right <= 0;`,
      );
      await click(ada, '.collections-header .menu-btn');
      await wait(
        ada,
        `return app.app.menuOpen &&
        document.querySelector('#sidebar').getBoundingClientRect().left === 0;`,
      );
      await click(ada, '[data-collection="followed"]');
      await wait(
        ada,
        `return !app.app.menuOpen &&
        document.querySelector('#collections-title').textContent ===
          'Followed threads' &&
        document.querySelector('#sidebar').getBoundingClientRect().right <= 0;`,
      );
      await click(ada, '.collections-header .menu-btn');
      await wait(ada, `return app.app.menuOpen;`);
      await run(ada, `app.selectChat('${home}');`);
      await wait(
        ada,
        `return !app.app.menuOpen && !app.app.viewName &&
        app.pops === 0;`,
      );
      assert.deepEqual(await run(ada, `return history.state;`), state);
    } finally {
      await emulate(DESKTOP);
    }
    const expected = Object.values(commands);
    const icons = await run(
      ada,
      `app.toggleSwitcher();
      const input = document.querySelector('#switcher input');
      const commands = ${JSON.stringify(expected)};
      const icons = commands.map(([title]) => {
        input.value = title;
        input.dispatchEvent(new Event('input'));
        const icon = document.querySelector('.switcher-list svg');
        return icon?.dataset.icon;
      });
      app.toggleSwitcher();
      return icons;`,
    );
    assert.deepEqual(
      icons,
      expected.map(([, icon]) => icon),
    );
    await wait(ada, 'return app.pops === 0;');
  });

  await t.test('each section expands independently beyond ten', async () => {
    const result = await run(
      ada,
      `const copy = document.createElement('xxii-chat-sidebar');
      copy.hidden = true;
      document.body.append(copy);
      const items = (kind) => Array.from({ length: 12 }, (_, index) => ({
        id: kind + index, kind, name: kind, chat: kind + index, time: '',
        active: false, pinned: index === 11, unread: 0, replies: 0,
        call: null, icon: '#', status: 'online',
      }));
      copy.paintContacts(items('contact'));
      copy.paintChannels({ feed: items('feed'), chat: items('chat') });
      const sections = ['contact', 'feed', 'chat'];
      const list = (kind) => copy.querySelector('#' + kind + '-list');
      const counts = () => sections.map((kind) => list(kind).children.length);
      const start = counts();
      const first = sections.map((kind) => {
        const row = list(kind).firstElementChild;
        return row.dataset.id ?? row.dataset.peer;
      });
      const toggle = copy.querySelector('[aria-controls="contact-list"]');
      toggle.click();
      const expanded = counts();
      const invite = copy.querySelector('#contact-invite');
      const followsList = Boolean(list('contact').compareDocumentPosition(
        invite) & Node.DOCUMENT_POSITION_FOLLOWING);
      toggle.click();
      const collapsed = counts();
      const chat = items('chat').map((row, index) => ({
        ...row, pinned: index < 11, active: index === 11,
      }));
      copy.paintChannels({ chat, feed: [] });
      const pinned = list('chat').children.length;
      const active = list('chat').querySelector('[aria-current=true]');
      copy.remove();
      return { start, first, expanded, followsList, collapsed, pinned,
        active: active.textContent };`,
    );
    assert.deepEqual(result, {
      start: [10, 10, 10],
      first: ['contact11', 'feed11', 'chat11'],
      expanded: [12, 10, 10],
      followsList: true,
      collapsed: [10, 10, 10],
      pinned: 12,
      active: '!chat',
    });
  });

  await t.test(
    'pins are personal and switch between Pin and Unpin',
    async () => {
      const rows = [contactRow(bobId), feedRow(newsId), chatRow(designId)];
      for (const row of rows) {
        await openRowMenu(ada, row);
        assert.equal((await labels(ada))[0], 'Pin');
        await choose(ada, 'pin');
        await wait(ada, `return !${row}.querySelector('.sidebar-pin').hidden;`);
        assert.equal(
          await run(
            ada,
            `return !${row}.querySelector('.sidebar-pin').hidden;`,
          ),
          true,
        );
        await openRowMenu(ada, row);
        assert.equal((await labels(ada))[0], 'Unpin');
        await run(ada, 'app.navMenu.close(); return true;');
      }
      assert.equal(
        await run(
          bob,
          `return ${feedRow(newsId)}.querySelector('.sidebar-pin').hidden;`,
        ),
        true,
      );
    },
  );

  await t.test('another tab follows pins and hidden items', async () => {
    const tab = await harness.openSized(browser, adaContext, DESKTOP, 'ada');
    await harness.openChat(browser, tab, home);
    await wait(
      tab,
      `return ${feedRow(newsId)}?.querySelector('.sidebar-pin').hidden
        === false;`,
    );
    await front(ada);
    await openRowMenu(ada, feedRow(newsId));
    await choose(ada, 'pin');
    await front(tab);
    await wait(
      tab,
      `return ${feedRow(newsId)}.querySelector('.sidebar-pin').hidden;`,
    );
    await front(ada);
    await run(
      ada,
      `app.hideTarget({ kind: 'feed', id: '${newsId}' });
      return true;`,
    );
    await front(tab);
    await wait(
      tab,
      `app.render();
      return app.hidden.has('feeds', '${newsId}') &&
        ${feedRow(newsId)} === null;`,
    );
    assert.equal(plain(await toast(ada)), 'Hidden #news');
    await click(ada, '#undo-btn');
    await wait(
      tab,
      `app.render();
      return !app.hidden.has('feeds', '${newsId}') &&
        ${feedRow(newsId)} !== null;`,
    );
    const general = `chat:${home}`;
    const news = `feed:${newsId}`;
    const design = `chat:${designId}`;
    const checkPins = async (expected) => {
      for (const session of [ada, tab]) {
        await wait(
          session,
          `const expected = Object.entries(${JSON.stringify(expected)});
          const { targetOf } = await import('/personal-merge.js');
          const entity = 'sidebar-pins';
          const targets = expected.map(([key]) => targetOf(entity, key));
          const { items } = await app.api.personal.query({ entity, targets });
          const saved = new Map(items.map(({ id, value }) => [id, value]));
          return expected.every(([key, on], index) => {
            const value = saved.get(targets[index]);
            return app.isSidebarPinned(key) === on &&
              (on ? value?.on === true : value === null);
          });`,
        );
      }
    };
    const pin = (key, pinned) => `app.personal.act('sidebar-pins', {
      type: 'pin', key: ${JSON.stringify(key)}, pinned: ${pinned},
    })`;
    await checkPins({ [design]: true });
    const writes = await Promise.all([
      run(ada, `return ${pin(general, true)};`),
      run(
        tab,
        `return Promise.all([${pin(news, true)}, ${pin(design, false)}]);`,
      ),
    ]);
    assert.deepEqual(
      writes.flat().map(({ mode }) => mode),
      ['replica', 'replica', 'replica'],
    );
    await checkPins({ [general]: true, [news]: true, [design]: false });
    await front(ada);
    const focused = await run(
      ada,
      `
      app.selectChat('${newsId}');
      const name = ${chatRow(home)}.querySelector('button.name');
      name.focus();
      await app.setSidebarPin({ kind: 'chat', id: '${home}' }, false);
      return document.activeElement === name;
    `,
    );
    assert.equal(focused, true);
    await checkPins({ [general]: false, [news]: true, [design]: false });
    await key(ada, 'Enter');
    await wait(ada, `return app.chat === '${home}';`);
  });

  await t.test('removal explains which invitations still work', async () => {
    await front(ada);
    await openRowMenu(ada, contactRow(bobId));
    await choose(ada, 'leave');
    await wait(ada, `return ${dialog}?.open;`);
    const detail = await run(ada, `return ${dialog}.textContent;`);
    assert.ok(
      detail.includes('History stays. Your earlier links stop working'),
    );
    assert.ok(detail.includes('use a valid link they sent you'));
    await click(ada, 'xxii-confirm .confirm-action');
    await wait(
      ada,
      `app.render();
      return app.directList.get('${pair}')?.state === 'removed' &&
        ${contactRow(bobId)} === null;`,
    );
    assert.equal(await toast(ada), '');
    const log = await run(
      ada,
      `return document.querySelector('#output').textContent;`,
    );
    assert.match(plain(log), /Removed @/);
    const kept = await run(
      ada,
      `const chat = '${pair}';
      return [app.scopeOf(chat), app.summaryOf(chat).last.body.content];`,
    );
    assert.deepEqual(kept, ['', 'notice me']);
    await assert.rejects(
      run(
        ada,
        `const chat = 'direct:${pair}';
        const body = {
          nick: 'ada', content: 'after removal', timestamp: Date.now(),
        };
        return app.api.chat.send({ chat, type: 'message', body });`,
      ),
      /chat\/blocked/,
    );
  });
});
