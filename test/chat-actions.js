'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');
const harness = require('./harness.js');
const {
  HOVER_SETTINGS,
  CHAT_READY,
  chatScript,
} = require('./fixtures/chat-tab.js');
const { foundChat } = require('./fixtures/chat-found.js');

const { ORIGIN, launch } = harness;

const DESKTOP = { width: 1200, height: 800 };
const SHOW_TOOLS = `.message-tools, .message-tools .more {
  display: flex !important;
  visibility: visible !important;
}`;
const OWN_TOOLS = [
  'read-aloud',
  'reply-hover',
  'share',
  'forward',
  'edit',
  'delete',
  'pick',
  'menu',
];
const OTHER_TOOLS = [
  'read-aloud',
  'reply-hover',
  'share',
  'forward',
  'pick',
  'menu',
];
const REACTIONS = [
  '👍',
  '❤️',
  '😂',
  '😮',
  '😢',
  '🔥',
  '🤔',
  '💯',
  '👎',
  '🤯',
  '🤷',
  '⚡️',
  '🚀',
  '👏',
  '🤬',
  '🧐',
  '🧠',
  '🤖',
];
const CALL = 'PillCallPillCallPillCA';
const SENT_AFTER_MS = 9000;

test('Message actions in Chrome', { timeout: 180000 }, async (t) => {
  const server = await harness.startCallServer(t);
  const browser = await launch(t, [`--blink-settings=${HOVER_SETTINGS}`]);

  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body) => harness.wait(browser, session, body);

  const open = async (nick, url = '') => {
    const { sessionId } = await harness.openAs(t, browser, nick);
    const metrics = { ...DESKTOP, deviceScaleFactor: 1, mobile: false };
    const emulate = 'Emulation.setDeviceMetricsOverride';
    await browser.request(emulate, metrics, sessionId);
    if (url) {
      await browser.request('Page.navigate', { url }, sessionId);
      await harness.untilLoaded(browser, sessionId);
    }
    await wait(sessionId, CHAT_READY);
    await run(
      sessionId,
      `navigator.clipboard.writeText = async (text) => {
        window.copied = text;
      };
      return true;`,
    );
    return sessionId;
  };

  const rowOf = (text) =>
    `[...app.messageList.querySelectorAll('.message')].find((row) =>
      row.querySelector('.content').textContent === ${JSON.stringify(text)})`;

  const write = async (session, nick, content, replyTo = '') => {
    await run(
      session,
      chatScript(`app.username = ${JSON.stringify(nick)};
      const target = ${JSON.stringify(replyTo)};
      const to = target === '' ? '' : chatFind(target);
      await chatSend(app.chat, ${JSON.stringify(content)}, { replyTo: to });
      return true;`),
    );

    await wait(
      session,
      chatScript(`return chatConfirmed(${JSON.stringify(content)});`),
    );
  };

  const deleted = (id) => `app.render();
    const row = app.itemOf('${id}');
    return row?.classList.contains('deleted') &&
      row.querySelector('.content').textContent === '' &&
      !row.querySelector('[data-action="restore"]').hidden;`;

  const shown = (session, text) =>
    wait(session, `app.render(); return Boolean(${rowOf(text)});`);

  const idOf = (session, text) =>
    run(session, chatScript(`return chatFind(${JSON.stringify(text)});`));

  const press = (session, key, target = 'document.activeElement') =>
    run(
      session,
      `${target}.dispatchEvent(new KeyboardEvent('keydown',
        { key: ${JSON.stringify(key)}, bubbles: true }));
      return true;`,
    );

  const tool = (session, text, action) =>
    run(
      session,
      `${rowOf(text)}.querySelector('[data-action="${action}"]').click();
      document.querySelector('xxii-confirm .confirm-action')?.click();
      return true;`,
    );

  const ada = await open('ada');
  const bob = await open('bob');
  const general = await run(ada, 'return app.chat;');

  await write(ada, 'ada', 'my own line');
  await write(bob, 'bob', 'a line from bob');
  await shown(ada, 'a line from bob');
  await shown(bob, 'my own line');

  await t.test(
    'the time is on the right and tools take its place',
    async () => {
      const sidebar = `return ['settings-btn', 'recordings-btn'].map((id) => {
        const button = document.getElementById(id);
        const width = button.getBoundingClientRect().width;
        const style = getComputedStyle(button);
        return width > 0 && style.visibility === 'visible';
      });`;
      assert.deepEqual(await run(ada, sidebar), [true, true]);
      await run(
        ada,
        `const style = document.createElement('style');
      style.id = 'show-tools';
      style.textContent = ${JSON.stringify(SHOW_TOOLS)};
      document.head.append(style);
      return true;`,
      );
      const measure = (text) =>
        run(
          ada,
          `const row = ${rowOf(text)};
        const author = row.querySelector('.author');
        const wasUnverified = author.classList.contains('unverified');
        author.classList.add('unverified');
        const { fontWeight, textDecorationLine } = getComputedStyle(author);
        author.classList.toggle('unverified', wasUnverified);
        const box = (selector) =>
          row.querySelector(selector).getBoundingClientRect();
        const rect = row.getBoundingClientRect();
        const shown = (button) => getComputedStyle(button).display !== 'none';
        const tools = [...row.querySelectorAll('.tool')].filter(shown);
        return {
          row: [rect.left, rect.right],
          avatar: [box('.message-avatar').left, box('.message-avatar').right],
          author: [box('.author').left, box('.author').right],
          authorStyle: [fontWeight, textDecorationLine],
          time: [box('.time').left, box('.time').right],
          tools: [box('.message-tools').left, box('.message-tools').right],
          actions: tools.map((button) => button.dataset.action),
        };`,
        );
      const own = await measure('my own line');
      const other = await measure('a line from bob');
      await run(ada, `document.getElementById('show-tools').remove();`);
      for (const geometry of [own, other]) {
        assert.deepEqual(geometry.authorStyle, ['700', 'none']);
        assert.ok(geometry.avatar[0] - geometry.row[0] <= 16, 'avatar at left');
        assert.ok(
          geometry.author[0] - geometry.avatar[1] <= 8,
          'nick by avatar',
        );
        assert.ok(geometry.row[1] - geometry.time[1] <= 12, 'time at right');
        assert.ok(Math.abs(geometry.tools[1] - geometry.time[1]) <= 4);
        assert.ok(geometry.tools[0] > geometry.author[1], 'tools clear nick');
      }
      assert.deepEqual(own.actions, OWN_TOOLS);
      assert.deepEqual(other.actions, OTHER_TOOLS);
      const emulation = { enabled: true, maxTouchPoints: 1 };
      await browser.request(
        'Emulation.setTouchEmulationEnabled',
        emulation,
        ada,
      );
      const touch = await run(
        ada,
        `const row = ${rowOf('my own line')};
        const time = getComputedStyle(row.querySelector('.time'));
        const checked = { visibilityProperty: true };
        const tools = [...row.querySelectorAll('.message-tools button')]
          .filter((button) => button.checkVisibility(checked))
          .map((button) => button.dataset.action);
        return [tools, time.visibility];`,
      );
      assert.deepEqual(touch, [['read-aloud'], 'visible']);
      assert.deepEqual(await run(ada, sidebar), [true, true]);
    },
  );

  await t.test(
    'hover keeps the message, reactions, and surrounding layout steady',
    async () => {
      const moveTo = async (selector) => {
        const point = await run(
          bob,
          `const element = ${selector};
        element.scrollIntoView({ block: 'nearest' });
        const { x, y, width, height } = element.getBoundingClientRect();
        return { x: x + width / 2, y: y + height / 2 };`,
        );
        const move = { type: 'mouseMoved', ...point };
        await browser.request('Input.dispatchMouseEvent', move, bob);
        await wait(bob, `return (${selector}).matches(':hover');`);
      };
      const message = 'my own line';
      const next = 'a line from bob';
      const row = rowOf(message);
      const chips = (session) =>
        run(
          session,
          `app.render();
        const row = ${row};
        return [...row.querySelectorAll('.reaction')].map((chip) => [
          chip.querySelector('.emoji').textContent,
          chip.dataset.count,
        ]);`,
        );
      await moveTo(row);
      assert.deepEqual(await chips(bob), []);
      const chooseReaction = async (session, reaction) => {
        await tool(session, message, 'menu');
        await run(
          session,
          `
          const choice = app.menuElement.querySelector(
            '[data-reaction="${reaction}"]');
          choice.click();
        `,
        );
      };
      const id = await idOf(ada, message);
      await chooseReaction(ada, 'brain');
      const like = `${row}.querySelector('[data-reaction="like"]')`;
      const brain = `${row}.querySelector('[data-reaction="brain"]')`;
      await wait(bob, `app.render(); return ${brain}?.dataset.count === '1';`);
      const snapshot = () =>
        run(
          bob,
          `const message = ${row};
        const chip = ${brain};
        const text = message.querySelector('.content').getBoundingClientRect();
        const { left, top } = chip.getBoundingClientRect();
        const nodes = [message, ${rowOf(next)}, chip, app.chatMessages,
          chatComposer.input, message.querySelector('.message-tools'),
          message.querySelector('.time')];
        const bounds = nodes.map((node) => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return [x, y, width, height];
        });
        return { bounds, aligned: left === text.left && top >= text.bottom };`,
        );
      try {
        for (const width of ['', '320px']) {
          await run(bob, `app.chatMessages.style.width = '${width}';`);
          await moveTo('chatComposer.input');
          const baseline = await snapshot();
          assert.equal(baseline.aligned, true);
          await moveTo(row);
          assert.deepEqual(await snapshot(), baseline);
          assert.deepEqual(await chips(bob), [['🧠', '1']]);
          await moveTo(brain);
          assert.deepEqual(await snapshot(), baseline);
          await moveTo('chatComposer.input');
          assert.deepEqual(await snapshot(), baseline);
        }
      } finally {
        await run(bob, `app.chatMessages.style.width = '';`);
      }
      const dimensions = () =>
        run(
          bob,
          `const chip = ${brain};
          const { width, height } = chip.getBoundingClientRect();
          return [width, height];`,
        );
      const baseline = await dimensions();
      await chooseReaction(bob, 'brain');
      await wait(bob, `app.render(); return ${brain}?.dataset.count === '2';`);
      assert.equal(await run(bob, `return ${brain}.ariaPressed;`), 'true');
      assert.deepEqual(await dimensions(), baseline);
      await run(bob, `${brain}.click(); return true;`);
      await wait(bob, `app.render(); return ${brain}?.dataset.count === '1';`);
      assert.equal(await run(bob, `return ${brain}.ariaPressed;`), 'false');
      assert.deepEqual(await dimensions(), baseline);
      await chooseReaction(bob, 'like');
      await wait(ada, `app.render(); return ${like}?.dataset.count === '1';`);
      await run(ada, `app.toggleReaction('${id}', 'brain'); return true;`);
      await run(bob, `${like}.click(); return true;`);
      await wait(
        ada,
        `app.render();
      return ${row}
        .querySelectorAll('.reaction').length === 0;`,
      );
    },
  );

  await t.test('the message menu labels actions and shows icons', async () => {
    await tool(ada, 'my own line', 'menu');
    const menu = await run(
      ada,
      `const menu = app.menuElement;
      const reactions = [...menu.querySelectorAll('.menu-reactions button')];
      const actions = [...menu.querySelectorAll('.menu-item')];
      return {
        reactions: reactions.map((button) => button.textContent),
        labels: actions.map((button) => button.textContent.trim()),
        icons: actions.every((button) => button.querySelector('svg')),
        bookmark: menu.querySelector('[data-action="bookmark"] svg')
          .dataset.icon,
      };`,
    );
    assert.deepEqual(menu.reactions, REACTIONS);
    assert.deepEqual(menu.labels, [
      'Reply',
      'Quote',
      'Thread',
      'Share',
      'Forward',
      'Edit',
      'Delete',
      'Select',
      'Pin',
      'Bookmark',
      'Follow thread',
      'Copy text',
      'Check this message',
      'Read aloud',
    ]);
    assert.equal(menu.icons, true);
    assert.equal(menu.bookmark, 'bookmark');
    await press(ada, 'Escape', 'document');
  });

  await t.test('a call record is a pill with the host nick', async () => {
    await run(
      bob,
      `const chat = app.scopeOf(app.chat);
      const call = '${CALL}';
      const timestamp = Date.now();
      const body = { call, title: '', nick: 'bob', timestamp };
      await app.api.chat.send({ chat, type: 'call', body });
      const at = timestamp + 3 * 60 * 1000;
      const end = { at, peak: 2, names: ['bob', 'Smith, Anna'] };
      await app.api.chat.send({ chat, type: 'end', target: call, body: end });
      return true;`,
    );
    const card = `app.messageList.querySelector('[data-id="${CALL}"]')`;
    const ended = `app.render(); return ${card}?.textContent.includes('min');`;
    await wait(ada, ended);
    const info = await run(
      ada,
      `const card = ${card};
      const width = app.messageList.getBoundingClientRect().width;
      return [card.textContent, card.getBoundingClientRect().width, width];`,
    );
    assert.equal(
      info[0].replace(/[\u2068\u2069]/g, ''),
      '📞 @bob · 3 min · @bob, @Smith, Anna',
    );
    assert.ok(info[1] < info[2] / 2, 'the card fits its text');
  });

  await t.test(
    'edit own messages in place and keep the composer draft',
    async () => {
      const id = await idOf(ada, 'my own line');
      const other = await idOf(ada, 'a line from bob');
      await run(
        ada,
        `chatComposer.input.value = 'draft text';
      app.saveDraft();
      app.startEdit('${other}');
      return true;`,
      );
      assert.equal(await run(ada, 'return app.room.editing;'), '');
      await run(ada, `app.selectById('${id}', false); return true;`);
      await press(ada, 'e');
      const state = await run(
        ada,
        `const row = app.itemOf('${id}');
      const editor = row.querySelector('.message-editor textarea');
      const visible = getComputedStyle(row.querySelector('.content')).display;
      return [app.room.editing, chatComposer.input.value, editor.value,
        editor === document.activeElement, visible];`,
      );
      assert.deepEqual(state, [id, 'draft text', 'my own line', true, 'none']);
      await press(ada, 'Escape');
      const restored = await run(
        ada,
        `return [app.room.editing, chatComposer.input.value,
        app.itemOf('${id}').querySelector('.message-editor') === null];`,
      );
      assert.deepEqual(restored, ['', 'draft text', true]);
      await tool(ada, 'my own line', 'edit');
      const afterRender = await run(
        ada,
        `const selector = '.message-editor textarea';
      const input = app.itemOf('${id}').querySelector(selector);
      input.value = 'my edited line';
      input.setSelectionRange(3, 3);
      app.toggleReaction('${id}', 'fire');
      app.render();
      const editor = app.itemOf('${id}').querySelector(selector);
      const focused = editor === document.activeElement;
      return [editor.value, editor.selectionStart, focused];`,
      );
      assert.deepEqual(afterRender, ['my edited line', 3, true]);
      await press(ada, 'Enter');
      await wait(
        ada,
        `return app.recordOf('${id}')?.content === 'my edited line';`,
      );
      const saved = await run(
        ada,
        `const record = app.recordOf('${id}');
      return [record.content, typeof record.edited, chatComposer.input.value,
        app.drafts.get(app.chat).text];`,
      );
      assert.deepEqual(saved, [
        'my edited line',
        'number',
        'draft text',
        'draft text',
      ]);
      await wait(
        bob,
        `app.render();
      return ${rowOf('my edited line')}
        ?.querySelector('.note').textContent === 'edited';`,
      );
      assert.equal(await idOf(bob, 'my edited line'), id);
      await run(
        ada,
        `chatComposer.input.value = ''; app.saveDraft(); return 1;`,
      );
    },
  );

  await t.test('delete own messages, a reply keeps a placeholder', async () => {
    await write(ada, 'ada', 'gone soon');
    await write(ada, 'ada', 'root to delete');
    await shown(bob, 'root to delete');
    await write(bob, 'bob', 'reply keeps it', 'root to delete');
    await shown(ada, 'reply keeps it');
    await shown(bob, 'gone soon');
    const gone = await idOf(ada, 'gone soon');
    const root = await idOf(ada, 'root to delete');
    assert.equal(
      await run(bob, `return app.deleteMessages(['${gone}']);`),
      false,
    );
    await tool(ada, 'gone soon', 'delete');
    await wait(ada, deleted(gone));
    await run(
      ada,
      `const pending = app.deleteMessages(['${root}']);
      document.querySelector('xxii-confirm .confirm-action')?.click();
      return pending;`,
    );
    await wait(ada, deleted(root));
    try {
      await wait(bob, `app.render(); return !app.itemOf('${gone}');`);
      await wait(
        ada,
        `return ['${gone}', '${root}'].every(
          (id) => app.recordOf(id)?.markStatus === 'confirmed');`,
      );
    } catch (error) {
      for (const session of [ada, bob]) {
        const state = await run(
          session,
          `return ['${gone}', '${root}'].map((id) => {
          const record = app.recordOf(id);
          return [record?.markStatus, record?.deleted, record?.content];
        });`,
        );
        t.diagnostic(JSON.stringify(state));
      }
      throw error;
    }
    await wait(
      bob,
      `app.render();
      const row = app.itemOf('${root}');
      return row?.classList.contains('deleted') &&
        row.querySelector('.note').textContent === 'message deleted';`,
    );
    const thread = await run(
      bob,
      `const root = app.itemOf('${root}');
      const reply = ${rowOf('reply keeps it')};
      app.openMenuFor(root);
      return [root.style.getPropertyValue('--thread'),
        reply.style.getPropertyValue('--thread'),
        root.querySelector('.content').textContent, app.menu.isOpen];`,
    );
    assert.notEqual(thread[0], '');
    assert.equal(thread[0], thread[1]);
    assert.equal(thread[2], '');
    assert.equal(thread[3], false);
  });

  await t.test('Undo keeps a deleted message for everybody', async () => {
    await write(ada, 'ada', 'undo me');
    await shown(bob, 'undo me');
    const id = await idOf(ada, 'undo me');
    await tool(ada, 'undo me', 'delete');
    await wait(ada, deleted(id));
    const toast = `document.querySelector('#undo-toast')`;
    await wait(ada, `return !${toast}.matches('.hidden');`);
    const notice = await run(
      ada,
      `return [${toast}.matches('.hidden'),
        document.querySelector('#undo-text').textContent];`,
    );
    assert.deepEqual(
      [notice[0], notice[1].replace(/[\u2068\u2069]/g, '')],
      [false, 'Deleted 1 message'],
    );
    await run(ada, `document.querySelector('#undo-btn').click(); return 1;`);
    const kept = `app.render();
      return app.itemOf('${id}') === ${rowOf('undo me')};`;
    await wait(ada, kept);
    assert.equal(await run(ada, `return ${toast}.matches('.hidden');`), true);
    await delay(SENT_AFTER_MS);
    assert.equal(await run(bob, kept), true);
    assert.equal(await run(ada, kept), true);
  });

  await t.test(
    'a thread selection tints rows and clicking the chosen row exits',
    async () => {
      const reply = rowOf('reply keeps it');
      await run(bob, `${reply}.querySelector('.content').click(); return 1;`);
      const rows = await run(
        bob,
        `const rows = [${reply}, ${rowOf('a line from bob')}];
      const colors = rows.map((row) => getComputedStyle(row).backgroundColor);
      const copy = colors.slice();
      copy.push(rows[0].classList.contains('inside'));
      return copy;`,
      );
      assert.notEqual(rows[0], 'rgba(0, 0, 0, 0)');
      assert.notEqual(rows[0], rows[1]);
      assert.equal(rows[2], true);
      const root = 'app.itemOf(app.selection.root)';
      const click = (row) =>
        run(bob, `${row}.querySelector('.line').click(); return 1;`);
      await click(root);
      assert.equal(
        await run(bob, `return ${root}.classList.contains('chosen');`),
        true,
      );
      await click(root);
      await wait(bob, 'return app.selection === null && app.pops === 0;');
    },
  );

  await t.test('copy link opens the chat at the message', async () => {
    const id = await idOf(bob, 'a line from bob');
    await tool(bob, 'a line from bob', 'share');
    await wait(bob, 'return typeof window.copied === "string";');
    const url = new URL(await run(bob, 'return window.copied;'));
    assert.equal(url.origin, ORIGIN);
    assert.equal(url.searchParams.get('chat'), general);
    assert.equal(url.searchParams.get('message'), id);
    const carol = await open('carol', url.href);
    await wait(
      carol,
      `return app.chat === ${JSON.stringify(general)} &&
        app.room.linked === '' && location.search === '' &&
        app.itemOf('${id}') !== null;`,
    );
  });

  await t.test(
    'forward a message to another chat with its origin',
    async () => {
      const dev = await foundChat(browser, ada, { name: 'dev' });
      await harness.openChat(browser, ada, general);
      await shown(ada, 'a line from bob');
      const original = await idOf(ada, 'a line from bob');
      assert.equal(original, await idOf(bob, 'a line from bob'));
      await tool(ada, 'a line from bob', 'forward');
      const picker = await run(
        ada,
        `const box = document.getElementById('switcher');
      const names = [...box.querySelectorAll('li .name')];
      return [app.switcher.isOpen, box.querySelector('input').placeholder,
        names.map((name) => name.textContent)];`,
      );
      assert.equal(picker[0], true);
      assert.equal(
        picker[1].replace(/[\u2068\u2069]/g, ''),
        'Forward 1 message to',
      );
      assert.deepEqual(picker[2], ['dev']);
      await run(
        ada,
        `[...document.querySelectorAll('#switcher li')]
        .find((item) => item.querySelector('.name')?.textContent === 'dev')
        .click();
      return true;`,
      );
      const copies = `const opened = app.windowOf('${dev}');
        const [id] = opened?.keys('message') ?? [];`;
      await wait(ada, `${copies} return Boolean(id);`);
      const [id, ...copy] = await run(
        ada,
        `${copies}
      const copy = opened.get(id);
      return [id, app.switcher.isOpen, app.chat, copy.content, copy.forwarded,
        copy.origin, copy.author === app.userId, copy.nick];`,
      );
      assert.notEqual(id, original);
      assert.deepEqual(copy, [
        false,
        general,
        'a line from bob',
        original,
        'bob',
        true,
        'ada',
      ]);
      await run(ada, `app.selectChat('${dev}'); return true;`);
      await wait(
        ada,
        `app.render();
      return ${rowOf('a line from bob')}
        ?.querySelector('.origin').textContent
          .replace(/[\\u2068\\u2069]/g, '') === 'from @bob, says @ada';`,
      );
      await run(
        ada,
        `${rowOf('a line from bob')}.querySelector('.forwarded').click();
      return true;`,
      );
      await wait(
        ada,
        `return app.chat === ${JSON.stringify(general)} &&
          app.room.linked === '';`,
      );
    },
  );

  await t.test('pick messages to copy, forward, or delete', async (t) => {
    t.after(() => run(ada, 'if (app.room.picked) app.closePicking();'));
    const state = () =>
      run(
        ada,
        `return [document.querySelector('#pick-bar').matches('.hidden'),
          document.querySelector('#pick-count').textContent
            .replace(/[\\u2068\\u2069]/g, ''),
          document.querySelector('#pick-delete').disabled,
          app.messageList.querySelectorAll('.picked').length];`,
      );
    const click = (text, shiftKey = false) =>
      run(
        ada,
        `${rowOf(text)}.querySelector('.content').dispatchEvent(
          new MouseEvent('click', { bubbles: true, shiftKey: ${shiftKey} }));
        return true;`,
      );
    await shown(ada, 'reply keeps it');
    await tool(ada, 'my edited line', 'menu');
    await run(
      ada,
      `document.querySelector('#menu [data-action="pick"]').click();`,
    );
    assert.deepEqual(await state(), [false, '1 selected', false, 1]);
    await click('a line from bob');
    assert.deepEqual(await state(), [false, '2 selected', true, 2]);
    await click('a line from bob');
    assert.deepEqual(await state(), [false, '1 selected', false, 1]);
    await click('a line from bob');
    await click('reply keeps it', true);
    assert.deepEqual(await state(), [false, '3 selected', true, 3]);
    assert.equal(await run(ada, 'return app.selection;'), null);
    await run(
      ada,
      `document.querySelector('#pick-copy').click(); return true;`,
    );
    await wait(ada, `return window.copied.startsWith('@ada: my edited');`);
    assert.equal(
      await run(ada, 'return window.copied;'),
      '@ada: my edited line\n@bob: a line from bob\n@bob: reply keeps it',
    );
    const closed = await state();
    assert.deepEqual([closed[0], closed[3]], [true, 0]);
    await wait(ada, 'return app.pops === 0;');
    const id = await idOf(ada, 'my edited line');
    await run(ada, `app.startPicking('${id}'); return true;`);
    await press(ada, 'Escape', 'document');
    await wait(ada, 'return app.room.picked === null;');
    assert.equal(await run(ada, 'return app.room.picked;'), null);
    await wait(ada, 'return app.pops === 0;');
    await run(ada, `app.startPicking('${id}'); return true;`);
    await click('a line from bob');
    await run(
      ada,
      'document.querySelector("#pick-forward").click(); return true;',
    );
    await wait(ada, 'return app.switcher.isOpen;');
    const forward = await run(
      ada,
      `const input = document.querySelector('#switcher input');
      return [app.room.picked, input.placeholder, app.forwarding.length];`,
    );
    assert.deepEqual(
      [forward[0], forward[1].replace(/[\u2068\u2069]/g, ''), forward[2]],
      [null, 'Forward 2 messages to', 2],
    );
    await press(ada, 'Escape', 'document');
    await wait(ada, 'return !app.switcher.isOpen && app.pops === 0;');
    assert.equal(await run(ada, 'return app.forwarding.length;'), 0);
    await run(ada, `app.startPicking('${id}'); return true;`);
    await run(
      ada,
      `document.querySelector('#pick-delete').click();
      document.querySelector('xxii-confirm .confirm-action')?.click();
      return true;`,
    );
    await wait(ada, deleted(id));
    assert.equal(await run(ada, 'return app.room.picked;'), null);
  });

  await t.test('speech settings handle an invalid locale', async () => {
    const language = await run(
      ada,
      `const { defaultLanguage } = await import('/speech.js');
      const { languageOptions } = await import('/speech-controls.js');
      Object.defineProperty(navigator, 'language', {
        configurable: true, value: 'C',
      });
      try {
        return [defaultLanguage(), languageOptions().length > 0];
      } finally {
        delete navigator.language;
      }`,
    );
    assert.deepEqual(language, ['en', true]);
  });

  await t.test(
    'speech to text inserts finalized dictation into a draft',
    async () => {
      await run(
        ada,
        `window.SpeechRecognition = class {
        start(...args) {
          window.recognition = this;
          window.speechInput = args;
          queueMicrotask(() => this.onstart());
        }
        stop() { queueMicrotask(() => this.onend()); }
        abort() { window.recognitionAborted = true; }
      };
      app.openSettings('media');`,
      );
      await wait(ada, 'return app.settings.isOpen;');
      await run(
        ada,
        `
      const language = document.getElementById('dictation-language');
      language.value = 'uk-UA';
      language.dispatchEvent(new Event('change', { bubbles: true }));
      app.closeSettings();`,
      );
      await wait(ada, 'return !app.settings.isOpen;');
      await run(
        ada,
        `
      const input = chatComposer.input;
      input.value = 'Before replace after';
      input.setSelectionRange(7, 14);`,
      );
      const click = () => run(ada, `composerPart("#speech-input").click();`);
      await click();
      const request = await run(
        ada,
        `const { lang, continuous } = recognition;
        return [lang, continuous, speechInput.length,
          chatComposer.mediaHost.childElementCount];`,
      );
      assert.deepEqual(request, ['uk-UA', true, 0, 0]);
      await run(
        ada,
        `const final = (transcript) => Object.assign([{ transcript }],
        { isFinal: true });
      const first = final('Привіт');
      recognition.onresult({ results: [first] });
      recognition.onresult({ results: [first, final(' світе'),
        [{ transcript: ' чернетка' }]] });`,
      );
      await click();
      const draft = await run(ada, 'return app.drafts.get(app.chat).text;');
      assert.equal(draft, 'Before Привіт світе after');

      await click();
      await wait(ada, 'return app.speech.dictating;');
      await press(ada, 'Escape');
      await wait(ada, 'return window.recognitionAborted === true;');
    },
  );

  await t.test(
    'file transcription starts and cancels from one control',
    async () => {
      await run(
        ada,
        `window.SpeechRecognition = class extends window.SpeechRecognition {
        start(...args) { window.speechInput = args; }
      };
      const media = HTMLMediaElement.prototype;
      window.originalPlay = media.play;
      media.play = function () {
        window.transcribingMedia = this;
        return window.originalPlay.call(this);
      };
      const pcm = new ArrayBuffer(16044);
      const bytes = new Uint8Array(pcm);
      const header = new DataView(pcm);
      const encoder = new TextEncoder();
      bytes.set(encoder.encode('RIFF'), 0);
      bytes.set(encoder.encode('WAVEfmt '), 8);
      bytes.set(encoder.encode('data'), 36);
      header.setUint32(4, 16036, true);
      header.setUint32(16, 16, true);
      header.setUint16(20, 1, true);
      header.setUint16(22, 1, true);
      header.setUint32(24, 8000, true);
      header.setUint32(28, 16000, true);
      header.setUint16(32, 2, true);
      header.setUint16(34, 16, true);
      header.setUint32(40, 16000, true);
      app.addFiles([new File([pcm], 'speech.wav', { type: 'audio/wav' })]);
      window.speechInput = [];
      document.querySelector('#pending-files .speech-tool').click();`,
      );
      await wait(ada, 'return Boolean(window.transcribingMedia);');
      const captured = await run(
        ada,
        `HTMLMediaElement.prototype.play = window.originalPlay;
      return [window.speechInput[0].kind, window.transcribingMedia.muted];`,
      );
      assert.deepEqual(captured, ['audio', true]);
      await run(
        ada,
        `document.querySelector('#pending-files .speech-tool').click();`,
      );
      await wait(ada, 'return window.speechInput[0].readyState === "ended";');
      const state = await run(
        ada,
        `const output = document.querySelector(
          '#pending-files .speech-transcript');
        return [output.hidden, chatComposer.mediaHost.childElementCount];`,
      );
      assert.deepEqual(state, [true, 0]);
    },
  );

  await t.test(
    'a received audio file can save a language and retry after no transcript',
    async () => {
      const message = 'Audio attachment from Ada';
      await run(
        ada,
        `chatComposer.input.value = ${JSON.stringify(message)};
        await app.sendMessage();`,
      );
      await shown(bob, message);
      await wait(
        bob,
        `const row = ${rowOf(message)};
        const id = row.querySelector('[data-attachment]')?.dataset.attachment;
        const file = app.recordOf(id);
        if (!file || !row.querySelector('.speech-tool')) return false;
        const { scope: chat, message: operation, blob, size } = file;
        const args = { chat, operation, blob, size };
        const result = await app.api.protectedfiles.fetch(args);
        return result.state === 'complete';`,
      );
      const opened = await run(
        bob,
        `window.LanguageModel = {
          availability: async () => 'available',
          create: async () => ({
            prompt: async () => 'fr',
            destroy() {},
          }),
        };
        window.speechLanguages = [];
        window.SpeechRecognition = class {
          start() {
            window.speechLanguages.push(this.lang);
            queueMicrotask(() => {
              if (this.lang === 'fr-FR') {
                this.onerror({ error: 'language-not-supported' });
                return;
              }
              this.onstart();
              if (this.lang !== 'ru-RU') return;
              const transcript = 'Received audio transcript';
              const result = Object.assign([{ transcript }], { isFinal: true });
              this.onresult({ results: [result] });
            });
          }
          stop() { queueMicrotask(() => this.onend()); }
          abort() {}
        };
        const control = ${rowOf(message)}.querySelector('.speech-tool');
        window.receivedAudioControl = control;
        control.click();
        return control.getAttribute('aria-expanded') === 'true';`,
      );
      assert.equal(opened, true);
      try {
        await wait(
          bob,
          `const row = ${rowOf(message)};
          return Boolean(row.querySelector('.transcript-language select'));`,
        );
      } catch (cause) {
        const state = await run(
          bob,
          `const row = ${rowOf(message)};
          return {
            languages: window.speechLanguages,
            status: row?.querySelector('.speech-transcript-status')
              ?.textContent,
            open: row?.querySelector('.speech-transcript')?.hidden === false,
            sameControl: row?.querySelector('.speech-tool') ===
              window.receivedAudioControl,
          };`,
        );
        const calls = server
          .xxiiLog()
          .split('\n')
          .filter((line) => /blob\/|globalstorage\//.test(line))
          .slice(-12);
        const report = [JSON.stringify(state), ...calls].join('\n');
        throw new Error(`Received audio transcription stalled\n${report}`, {
          cause,
        });
      }
      const [languages, fallback] = await run(
        bob,
        'return [speechLanguages, navigator.language];',
      );
      assert.deepEqual(languages, ['fr-FR', fallback]);
      await run(
        bob,
        `const panel = ${rowOf(message)}.querySelector('.transcript-language');
        const select = panel.querySelector('select');
        select.value = 'ru-RU';
        select.dispatchEvent(new Event('change', { bubbles: true }));
        panel.querySelector('button').click();`,
      );
      await wait(
        bob,
        `const row = ${rowOf(message)};
        const text = row.querySelector('.speech-transcript-status').textContent;
        return text === 'Received audio transcript' &&
          !row.querySelector('.transcript-language');`,
      );
      assert.deepEqual(
        await run(
          bob,
          `const { dictationLanguage } = app.settings.appearance.settings;
          return [speechLanguages.at(-1), dictationLanguage];`,
        ),
        ['ru-RU', 'ru-RU'],
      );
      const [options, expected] = await run(
        bob,
        `Object.defineProperty(navigator, 'languages', {
          configurable: true, value: [navigator.language, 'sv-SE'],
        });
        speechSynthesis.getVoices = () => [
          { lang: 'nb-NO', default: true, localService: true },
        ];
        const formatLocale = new Intl.DateTimeFormat().resolvedOptions().locale;
        const prioritized = [...new Set([
          'ru-RU', navigator.language, 'sv-SE', formatLocale, 'nb-NO',
        ])];
        app.settings.appearance.set('dictationLanguage', '');
        const settings = document.querySelector('#dictation-language');
        const options = [...settings.options].slice(1);
        return [options.map(({ value }) => value), prioritized];`,
      );
      assert.deepEqual(options.slice(0, expected.length), expected);
      await run(
        bob,
        `window.LanguageModel.availability = async () => 'unavailable';
        window.speechLanguages.length = 0;
        const toggle = ${rowOf(message)}.querySelector('.speech-tool');
        toggle.click();
        toggle.click();`,
      );
      await wait(
        bob,
        `const row = ${rowOf(message)};
        return row.querySelector('.speech-transcript-status').textContent ===
          'Received audio transcript';`,
      );
      assert.deepEqual(await run(bob, 'return speechLanguages;'), ['ru-RU']);
    },
  );

  await t.test(
    'read aloud starts directly and uses the saved language',
    async () => {
      await run(
        ada,
        `const english = { lang: 'en-US', default: true };
      const ukrainian = { lang: 'uk-UA' };
      window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; }
      };
      speechSynthesis.getVoices = () => [english, ukrainian];
      speechSynthesis.speak = (utterance) => {
        window.utterance = utterance;
        window.spoken = [utterance.text, utterance.lang, utterance.voice.lang];
      };
      speechSynthesis.cancel = () => { window.spoken = null; };
      window.LanguageDetector = {
        availability: async () => 'available',
        create: async () => ({
          detect: async () => [{ detectedLanguage: 'uk', confidence: 0.99 }],
          destroy() {},
        }),
      };`,
      );
      const row = rowOf('a line from bob');
      const action = `${row}.querySelector('[data-action="read-aloud"]')`;
      const id = await idOf(ada, 'a line from bob');
      const select = () => run(ada, `app.selectById('${id}');`);
      await tool(ada, 'a line from bob', 'read-aloud');
      await wait(ada, 'return Boolean(window.spoken);');
      assert.deepEqual(await run(ada, 'return window.spoken;'), [
        'a line from bob',
        'uk-UA',
        'uk-UA',
      ]);
      assert.deepEqual(
        await run(
          ada,
          `return [${action}.ariaPressed,
          Boolean(document.querySelector('dialog[open]'))];`,
        ),
        ['true', false],
      );
      await select();
      await press(ada, 'l');
      assert.deepEqual(
        await run(ada, `return [window.spoken, ${action}.ariaPressed];`),
        [null, 'false'],
      );
      await run(ada, `app.openSettings('media');`);
      await wait(ada, 'return app.settings.isOpen;');
      await run(
        ada,
        `const language = document.getElementById('read-aloud-language');
        language.value = 'en-US';
        language.dispatchEvent(new Event('change', { bubbles: true }));
        app.closeSettings();`,
      );
      await wait(ada, 'return !app.settings.isOpen;');
      await select();
      await press(ada, 'l');
      assert.deepEqual(await run(ada, 'return window.spoken;'), [
        'a line from bob',
        'en-US',
        'en-US',
      ]);
      await run(ada, `window.utterance.onend();`);
      await wait(ada, `return ${action}.ariaPressed === 'false';`);
      await run(
        ada,
        `const input = chatComposer.input;
        input.value = 'Read draft selection';
        input.setSelectionRange(5, 10);
        document.getElementById('speech-output').click();`,
      );
      assert.deepEqual(await run(ada, 'return window.spoken;'), [
        'draft',
        'en-US',
        'en-US',
      ]);
      await run(ada, `document.getElementById('speech-output').click();`);
      assert.equal(await run(ada, 'return window.spoken;'), null);
    },
  );
});
