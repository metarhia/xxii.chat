'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./harness.js');
const { CHAT_READY, chatScript } = require('./fixtures/chat-tab.js');
const { foundChat } = require('./fixtures/chat-found.js');

const { launch } = harness;

const DESKTOP = { width: 1200, height: 800 };
const PHONE = { width: 390, height: 800 };
const MULTI_CLICK_RESET_MS = 650;
const REPLY_ARROW = 'M3 2v5a4 4 0 0 0 4 4h7M10 7l4 4-4 4';

test('Thread colors and replies in Chrome', { timeout: 360000 }, async (t) => {
  await harness.startCallServer(t);
  const general = await harness.general();
  const browser = await launch(t);

  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body) => harness.wait(browser, session, body);

  const open = async (nick) => {
    const { sessionId } = await harness.openAs(t, browser, nick);
    await browser.request('Page.bringToFront', {}, sessionId);
    await wait(sessionId, CHAT_READY);
    return sessionId;
  };

  const selectionControl = (name) =>
    `document.getElementById("selection-${name}")`;

  const resize = (session, { width, height }, mobile = false) =>
    browser.request(
      'Emulation.setDeviceMetricsOverride',
      { width, height, deviceScaleFactor: 1, mobile },
      session,
    );

  const tap = async (session, point, hold = 0) => {
    await browser.request(
      'Input.dispatchTouchEvent',
      { type: 'touchStart', touchPoints: [point] },
      session,
    );
    if (hold) {
      await new Promise((resolve) => {
        setTimeout(resolve, hold);
      });
    }
    await browser.request(
      'Input.dispatchTouchEvent',
      { type: 'touchEnd', touchPoints: [] },
      session,
    );
  };

  const rowOf = (text) =>
    `[...app.messageList.querySelectorAll('.message')].find((row) =>
      row.querySelector('.content').textContent === ${JSON.stringify(text)})`;

  const centerOf = (session, text) =>
    run(
      session,
      `const row = ${rowOf(text)};
      row.scrollIntoView({ block: 'center' });
      const rect = row.querySelector('.content').getBoundingClientRect();
      return { x: rect.left + 2, y: rect.top + rect.height / 2 };`,
    );

  const write = async (session, nick, content, replyTo = '', quote = '') => {
    const found = `return Boolean(chatFind(${JSON.stringify(replyTo)}));`;
    if (replyTo) await wait(session, chatScript(found));
    return run(
      session,
      chatScript(`app.username = ${JSON.stringify(nick)};
      const target = ${JSON.stringify(replyTo)};
      const to = target === '' ? '' : chatFind(target);
      const content = ${JSON.stringify(content)};
      const quote = ${JSON.stringify(quote)};
      if (target && !to) throw new Error('Reply target is missing: ' + target);
      await chatSend(app.chat, content, { replyTo: to, quote });
      return true;`),
    );
  };

  const press = (session, key) =>
    run(
      session,
      `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',
        { key: ${JSON.stringify(key)}, bubbles: true }));
      return true;`,
    );

  const idOf = (session, text) =>
    run(session, chatScript(`return chatFind(${JSON.stringify(text)});`));

  const sendReply = (session, content) =>
    run(
      session,
      `chatComposer.input.value = ${JSON.stringify(content)};
      await app.sendMessage();
      return true;`,
    );

  const replyInMenu = (session, row, action = 'reply-quote', before = '') =>
    run(
      session,
      `${before}
      ${row}.querySelector('.more').click();
      document.querySelector('#menu [data-action="${action}"]').click();
      return true;`,
    );

  const quoteIn = (session, content, expected) =>
    wait(
      session,
      `app.render();
      const row = ${rowOf(content)};
      if (!row) return false;
      const record = app.recordOf(row.dataset.id);
      const quote = row.querySelector('.quote');
      const hasQuote = !quote.classList.contains('hidden');
      const text = quote.querySelector('.quote-text').textContent;
      const mark = quote.querySelector('.quote-mark').textContent;
      const expected = ${JSON.stringify(expected)};
      return expected
        ? hasQuote && text === expected && record.quote === expected &&
          mark === '“' && getComputedStyle(quote).boxShadow === 'none'
        : !hasQuote && record.quote === undefined && Boolean(record.replyTo);`,
    );

  const ada = await open('ada');
  const bob = await open('bob');
  await resize(bob, DESKTOP);

  await write(ada, 'ada', 'A0');
  await write(ada, 'ada', 'A1', 'A0');
  await write(ada, 'ada', 'B0');
  await write(ada, 'ada', 'C0');
  await write(ada, 'ada', 'B1', 'B0');
  await write(ada, 'ada', 'C1', 'C0');
  await write(ada, 'ada', 'B2', 'B1');
  await write(ada, 'ada', 'P0');
  await write(ada, 'ada', 'P1');
  const count = `const list = app.messageList;
    return list.querySelectorAll('.message').length === 9;`;
  await wait(bob, count);

  await t.test('rows share the color and grouping of their root', async () => {
    const rows = await run(
      bob,
      `const rows = [...app.messageList.querySelectorAll('.message')];
      return Object.fromEntries(rows.map((row) => {
        const author = getComputedStyle(row.querySelector('.author'));
        const content = getComputedStyle(row.querySelector('.content'));
        const style = getComputedStyle(row);
        return [row.querySelector('.content').textContent, {
          threaded: row.classList.contains('threaded'),
          token: row.style.getPropertyValue('--thread'),
          stripe: style.boxShadow,
          nick: author.color,
          text: content.color,
          isGrouped: row.classList.contains('continued'),
          showsNick: author.visibility === 'visible',
        }];
      }));`,
    );
    for (const name of ['B0', 'B1', 'B2']) {
      const row = rows[name];
      assert.equal(row.threaded, true, name);
      assert.match(row.token, /^var\(--thread-\d+\)$/);
      assert.equal(row.token, rows.B0.token, name);
      assert.equal(row.nick, rows.B0.nick, name);
      assert.match(row.stripe, / 6px 0px 0px 0px inset$/);
      assert.equal(row.text, rows.P0.text, name);
    }
    assert.equal(rows.P0.threaded, false);
    assert.equal(rows.P0.token, '');
    assert.equal(rows.P0.stripe, 'none');
    assert.equal(rows.P0.text, rows.P0.nick);
    assert.equal(rows.P1.isGrouped, true);
    assert.equal(rows.A1.isGrouped, true);
    assert.equal(rows.B0.isGrouped, false);
    assert.equal(rows.B0.showsNick, true);
    assert.equal(rows.P0.showsNick, true);
    const gutters = await run(
      bob,
      `return app.messageList.querySelectorAll('.lanes, .laned').length;`,
    );
    assert.equal(gutters, 0);
  });

  await t.test('the root counter has a right arrow in its color', async () => {
    const info = await run(
      bob,
      `const root = ${rowOf('B0')};
      const counter = root.querySelector('.replies');
      const path = counter.querySelector('path');
      const nested = ${rowOf('B1')}.querySelector('.replies');
      return {
        count: counter.textContent.trim(),
        label: counter.getAttribute('aria-label'),
        arrow: path.getAttribute('d'),
        stroke: getComputedStyle(path).stroke,
        color: getComputedStyle(counter.querySelector('.count')).color,
        nick: getComputedStyle(root.querySelector('.author')).color,
        hideNested: nested.classList.contains('hidden'),
      };`,
    );
    assert.equal(info.count, '2');
    assert.equal(
      info.label.replace(/[\u2068\u2069]/g, ''),
      '2 replies, select thread',
    );
    assert.equal(info.arrow, REPLY_ARROW);
    assert.equal(info.stroke, info.nick);
    assert.equal(info.color, info.nick);
    assert.equal(info.hideNested, true);
    await resize(bob, PHONE);
    await wait(
      bob,
      `const counter = ${rowOf('B0')}.querySelector('.replies');
      return counter.textContent.trim() === '2' &&
        getComputedStyle(counter).display !== 'none';`,
    );
    await resize(bob, DESKTOP);
  });

  const states = (session) =>
    run(
      session,
      `const rows = [...app.messageList.querySelectorAll('.message')];
      return Object.fromEntries(rows.map((row) => {
        const style = getComputedStyle(row);
        return [row.querySelector('.content').textContent, {
          dim: row.classList.contains('dim'),
          inside: row.classList.contains('inside'),
          chosen: row.classList.contains('chosen'),
          opacity: style.opacity,
          stripe: style.boxShadow,
          background: style.backgroundColor,
        }];
      }));`,
    );

  const distance = (session) =>
    run(
      session,
      `const box = app.chatMessages;
      return box.scrollHeight - box.scrollTop;`,
    );

  await write(ada, 'ada', 'D0');
  await write(ada, 'ada', 'D1', 'D0', 'D0');
  await write(ada, 'ada', 'D2', 'D0');
  await write(ada, 'ada', 'D3', 'D1', 'D1');
  for (let i = 0; i < 30; i++) await write(ada, 'ada', `F${i}`);
  await wait(
    bob,
    `app.render();
    return app.messageList.textContent.includes('F29');`,
  );
  await run(
    bob,
    `app.chatMessages.scrollTop = app.chatMessages.scrollHeight; return true;`,
  );

  await t.test('the reply counter selects the whole thread', async () => {
    const before = await distance(bob);
    await run(
      bob,
      `${rowOf('B0')}.querySelector('.replies').click();
      return true;`,
    );
    const root = await idOf(bob, 'B0');
    await wait(bob, `return app.selection?.root === '${root}';`);
    const text = await run(
      bob,
      `return ${selectionControl('position')}.textContent;`,
    );
    assert.equal(text.replace(/[\u2068\u2069]/g, ''), '1 of 3');
    const rows = await states(bob);
    for (const name of ['B0', 'B1', 'B2']) {
      assert.equal(rows[name].dim, false, name);
      assert.equal(rows[name].inside, true, name);
    }
    for (const name of ['A0', 'C1', 'D2', 'F3']) {
      assert.equal(rows[name].dim, true, name);
    }
    await run(bob, `app.closeThread(); return true;`);
    const ended = `return app.selection === null
      && !document.querySelector('.dim');`;
    await wait(bob, ended);
    const after = await distance(bob);
    assert.ok(Math.abs(after - before) < 3);
  });

  await t.test('clicks select, switch and clear threads', async () => {
    const b = await idOf(bob, 'B0');
    const a = await idOf(bob, 'A0');
    const before = await distance(bob);
    await run(bob, `${rowOf('B1')}.querySelector('.content').click();`);
    const selected = await run(
      bob,
      `return [app.selection.root, ${selectionControl('position')}.textContent,
        ${selectionControl('bar')}.getAttribute('aria-live'),
        app.selection.moved, app.selection.offset,
        app.messageList.matches('.selecting')];`,
    );
    assert.deepEqual(
      [
        selected[0],
        selected[1].replace(/[\u2068\u2069]/g, ''),
        ...selected.slice(2),
      ],
      [b, '2 of 3', 'polite', false, before, true],
    );
    const barAtTop = await run(
      bob,
      `const bar = ${selectionControl('bar')}.getBoundingClientRect();
      const messages = app.chatMessages.getBoundingClientRect();
      return bar.height > 0 && bar.bottom <= messages.top &&
        composerPart("#reply-bar").matches('.hidden');`,
    );
    assert.equal(barAtTop, true);
    assert.equal((await states(bob)).P0.opacity, '0.35');
    await run(
      bob,
      `app.chatMessages.scrollTop = 0;
      ${rowOf('B0')}.querySelector('.content').click();`,
    );
    assert.equal(await run(bob, 'return app.targetId();'), b);
    await run(bob, `${rowOf('A0')}.querySelector('.content').click();`);
    const switched = await run(
      bob,
      `return [app.selection.root, app.selection.offset, app.selection.moved,
        app.layers.filter((layer) => layer === 'selection').length,
        app.targetId(), composerPart("#reply-bar").matches('.hidden')];`,
    );
    const a1 = await idOf(bob, 'A1');
    assert.deepEqual(switched, [a, before, false, 1, a1, true]);
    await run(bob, `${rowOf('P0')}.querySelector('.content').click();`);
    await wait(bob, `return app.selection === null && app.pops === 0;`);
    assert.equal(await run(bob, 'return app.chatMessages.scrollTop;'), 0);

    for (const outside of [
      'app.messageList',
      'app.chatMessages',
      selectionControl('close'),
    ]) {
      await run(
        bob,
        `${rowOf('B1')}.querySelector('.content').click();
        ${rowOf('B0')}.querySelector('.content').click();
        ${outside}.click();`,
      );
      await wait(
        bob,
        `return app.selection === null && !app.targetId() && !app.pops;`,
      );
    }
    await run(
      bob,
      `${rowOf('B1')}.querySelector('.content').click();
      const top = app.chatMessages.scrollHeight - app.chatMessages.clientHeight;
      app.chatMessages.scrollTop = top / 2;
      return true;`,
    );
    const manual = await run(bob, 'return app.chatMessages.scrollTop;');
    assert.ok(manual > 0);
    const position = `return ${rowOf('B1')}.getBoundingClientRect().top;`;
    const top = await run(bob, position);
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null && app.pops === 0;`);
    const after = await run(bob, position);
    assert.ok(Math.abs(after - top) <= 1);
    await run(
      bob,
      `app.chatMessages.scrollTop = app.chatMessages.scrollHeight;`,
    );
  });

  await t.test('a click in the middle tints the thread alike', async () => {
    await run(bob, `${rowOf('D1')}.querySelector('.content').click();`);
    const rows = await states(bob);
    for (const name of ['D0', 'D1', 'D2', 'D3']) {
      assert.equal(rows[name].inside, true, name);
    }
    assert.equal(rows.D1.chosen, true);
    assert.equal(rows.D0.background, rows.D2.background);
    assert.equal(rows.D3.background, rows.D2.background);
    assert.notEqual(rows.D1.background, rows.D2.background);
    assert.equal(rows.D2.opacity, '1');
    await run(bob, `${selectionControl('close')}.click();`);
    await wait(bob, `return app.selection === null && app.pops === 0;`);
  });

  await t.test('controls keep selection and Esc clears replies', async () => {
    const root = await idOf(bob, 'B0');
    const chosen = await idOf(bob, 'B1');
    const target = await idOf(bob, 'P0');
    await run(
      bob,
      `${rowOf('B1')}.querySelector('.content').click();
      const row = ${rowOf('P0')};
      const content = row.querySelector('.content');
      const link = document.createElement('a');
      link.href = '#';
      link.onclick = (event) => {
        event.preventDefault();
        row.dataset.test = 'link';
      };
      content.append(link);
      link.click();
      link.remove();
      const attachment = row.querySelector('.attachments');
      const image = document.createElement('img');
      attachment.append(image);
      image.click();
      image.remove();
      row.querySelector('.reply-btn').click();`,
    );
    const controls = await run(
      bob,
      `return [${rowOf('P0')}.dataset.test, app.selection.root,
        app.selection.chosen, app.targetId()];`,
    );
    assert.deepEqual(controls, ['link', root, chosen, target]);
    await press(bob, 'Escape');
    const defaults = await run(
      bob,
      `return [app.selection.chosen, app.targetId(),
        composerPart("#reply-bar").matches('.hidden')];`,
    );
    const latest = await idOf(bob, 'B2');
    assert.deepEqual(defaults, [chosen, latest, true]);
    const retargeted = await run(
      bob,
      `const row = ${rowOf('P0')};
      const text = row.querySelector('.content').firstChild;
      const selection = window.getSelection();
      selection.setBaseAndExtent(text, 0, text, 1);
      row.querySelector('.reply-btn').click();
      const quoted = composerPart(".reply-text").textContent;
      selection.removeAllRanges();
      ${rowOf('B0')}.querySelector('.content').click();
      return [quoted, app.selection.chosen, app.targetId(),
        composerPart("#reply-bar").matches('.hidden'),
        app.draft.fragment !== ''];`,
    );
    assert.deepEqual(retargeted, ['P', root, root, true, false]);
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null && app.pops === 0;`);
  });

  await t.test('call and recording bodies clear selection', async () => {
    const result = await run(
      bob,
      `const id = 'test-call-card';
      const { chat } = app;
      const timestamp = Date.now();
      app.liveCalls.update({ call: id, chat, count: 1 });
      const record = { id, call: id, chat, timestamp, nick: 'ada' };
      const card = app.messageList.createCallCard(app.callCardView(record));
      app.liveCalls.end(id);
      app.messageList.append(card);
      let joined = false;
      const startCall = app.startCall;
      app.startCall = async (chatId) => { joined = chatId === chat; };
      ${rowOf('B1')}.click();
      try {
        card.querySelector('button').click();
      } finally {
        app.startCall = startCall;
      }
      const selected = Boolean(app.selection);
      card.querySelector('span').click();
      const cleared = app.selection === null;
      card.remove();
      return [joined, selected, cleared];`,
    );
    assert.deepEqual(result, [true, true, true]);
    await wait(bob, `return !app.pops;`);
    const cleared = await run(
      bob,
      `const record = { id: 'test-recording-card', call: 'test-call-card' };
      const view = app.recordingCardView(record);
      const card = app.messageList.createRecordingCard(view);
      app.messageList.append(card);
      ${rowOf('B1')}.click();
      card.click();
      card.remove();
      return app.selection === null;`,
    );
    assert.equal(cleared, true);
    await wait(bob, `return !app.pops;`);
  });

  await t.test('menu selection and the no-replies notice', async () => {
    const chosen = await idOf(bob, 'C1');
    await replyInMenu(bob, rowOf('C1'), 'selection');
    await wait(bob, `return app.selection?.chosen === '${chosen}';`);
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null && app.pops === 0;`);
    await run(bob, `app.selectById(${rowOf('P1')}.dataset.id, false);`);
    await press(bob, 'f');
    const notice = await run(
      bob,
      `const notice = document.querySelector('#notification');
      return [notice.textContent, app.selection];`,
    );
    assert.deepEqual(notice, ['No replies to this message yet', null]);
    await run(bob, `document.activeElement.blur();`);
  });

  await t.test('F jumps to a far row and highlights it', async () => {
    const id = await idOf(bob, 'D3');
    await run(bob, `app.selectById('${id}', false); return true;`);
    await press(bob, 'f');
    await wait(
      bob,
      `return app.selection?.chosen === '${id}' && app.selection.moved;`,
    );
    const rows = await states(bob);
    for (const name of ['D0', 'D1', 'D2']) {
      assert.equal(rows[name].inside, true, name);
      assert.equal(rows[name].background, rows.D0.background, name);
      assert.notEqual(rows[name].background, rows.B0.background, name);
    }
    assert.equal(rows.D3.chosen, true);
    assert.notEqual(rows.D3.background, rows.D1.background);
    assert.notEqual(rows.D3.background, rows.B0.background);
    assert.match(rows.D1.stripe, /6px 0px 0px 0px inset/);
    assert.equal(rows.D2.opacity, '1');
    assert.match(rows.D2.stripe, /6px 0px 0px 0px inset/);
    assert.ok(Number(rows.B0.opacity) < 1);
  });

  await t.test('arrows and brackets step through the thread', async () => {
    const position = async () =>
      (
        await run(bob, `return ${selectionControl('position')}.textContent`)
      ).replace(/[\u2068\u2069]/g, '');
    const chosen = async (text) => {
      const id = await idOf(bob, text);
      await wait(bob, `return app.selection.chosen === '${id}';`);
    };
    assert.equal(await position(), '4 of 4');
    const before = await states(bob);
    await press(bob, 'ArrowUp');
    await chosen('D2');
    assert.equal(await position(), '3 of 4');
    const rows = await states(bob);
    assert.equal(rows.D2.chosen, true);
    const changed = Object.keys(before).filter(
      (name) => before[name].background !== rows[name].background,
    );
    assert.deepEqual(changed.toSorted(), ['D2', 'D3']);
    await press(bob, 'ArrowLeft');
    await chosen('D1');
    await press(bob, 'ArrowRight');
    await chosen('D2');
    await run(bob, `${selectionControl('prev')}.click(); return true;`);
    await chosen('D1');
    await press(bob, '[');
    await chosen('D0');
    await press(bob, '[');
    await chosen('D0');
    await press(bob, ']');
    await chosen('D1');
    await run(bob, `${selectionControl('next')}.click(); return true;`);
    await chosen('D2');
    await press(bob, 'ArrowDown');
    await chosen('D3');
    await press(bob, '[');
    await press(bob, '[');
    await press(bob, '[');
    await chosen('D0');
    const visible = `const box = app.chatMessages.getBoundingClientRect();
      const row = ${rowOf('D0')}.getBoundingClientRect();
      return row.top >= box.top && row.bottom <= box.bottom;`;
    await wait(bob, visible);
  });

  await t.test('Esc returns to the saved scroll position', async () => {
    await run(bob, `app.closeThread(); return true;`);
    await wait(bob, `return app.selection === null;`);
    await run(
      bob,
      `const box = app.chatMessages;
      box.scrollTop = box.scrollHeight;
      return true;`,
    );
    const before = await distance(bob);
    await run(
      bob,
      `${rowOf('D0')}.querySelector('.replies').click();
      return true;`,
    );
    assert.equal(await run(bob, 'return app.selection.moved;'), false);
    await run(bob, `${selectionControl('next')}.click(); return true;`);
    await wait(
      bob,
      `return ${selectionControl('position')}.textContent
        .replace(/[\\u2068\\u2069]/g, '') === '2 of 4';`,
    );
    await wait(bob, `return app.selection.moved;`);
    await run(bob, `${rowOf('B0')}.querySelector('.content').click();`);
    const switched = await run(
      bob,
      `return [${selectionControl('position')}.textContent, app.selection.moved,
        app.selection.offset];`,
    );
    assert.deepEqual(
      [switched[0].replace(/[\u2068\u2069]/g, ''), switched[1], switched[2]],
      ['1 of 3', true, before],
    );
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null;`);
    await wait(
      bob,
      `const box = app.chatMessages;
      return Math.abs(box.scrollHeight - box.scrollTop - ${before}) < 3;`,
    );
  });

  await t.test(
    'the composer replies in the thread without quoting',
    async () => {
      await run(
        bob,
        `${rowOf('D0')}.querySelector('.replies').click();
      return true;`,
      );
      await wait(bob, `return app.selection !== null;`);
      const latest = await idOf(bob, 'D3');
      const bar = await run(
        bob,
        `return [
        composerPart("#reply-bar").matches('.hidden'),
        app.targetId(),
        chatComposer.input.placeholder,
      ];`,
      );
      assert.deepEqual(
        [bar[0], bar[1], bar[2].replace(/[\u2068\u2069]/g, '')],
        [true, latest, 'reply to @ada'],
      );
      await run(bob, `${rowOf('D2')}.querySelector('.content').click();`);
      const to = await idOf(bob, 'D2');
      await wait(bob, `return app.targetId() === '${to}';`);
      await run(
        bob,
        `app.username = 'bob';
      chatComposer.input.value = 'D4';
      await app.sendMessage();
      return true;`,
      );
      await wait(bob, chatScript(`return chatConfirmed('D4');`));
      const reply = await idOf(bob, 'D4');
      const sent = await run(bob, `return app.recordOf('${reply}').replyTo;`);
      assert.equal(sent, to);
      await quoteIn(bob, 'D4', '');
      await wait(
        bob,
        `app.render();
      return app.selection !== null && app.targetId() === '${reply}'
        && composerPart("#reply-bar").matches('.hidden')
        && ${selectionControl('position')}.textContent
          .replace(/[\\u2068\\u2069]/g, '') === '5 of 5'
        && !${rowOf('D4')}.classList.contains('dim');`,
      );
      await run(bob, `${selectionControl('close')}.click(); return true;`);
      await wait(bob, `return app.selection === null && app.pops === 0;`);
      await run(
        bob,
        `chatComposer.input.value = 'plain';
      await app.sendMessage();
      return true;`,
      );
      await wait(bob, chatScript(`return chatConfirmed('plain');`));
      const plain = await idOf(bob, 'plain');
      const record = await run(
        bob,
        `return app.recordOf('${plain}').replyTo ?? null;`,
      );
      assert.equal(record, null);
      await wait(bob, `return app.selection === null;`);
    },
  );

  await t.test('a quote and the root counter select the thread', async () => {
    await run(bob, `app.render(); return true;`);
    await run(bob, `${rowOf('D1')}.querySelector('.quote').click();`);
    const root = await idOf(bob, 'D0');
    await wait(
      bob,
      `return app.selection?.root === '${root}'
        && app.selection.chosen === '${root}';`,
    );
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null;`);
    const counter = await run(
      bob,
      `const counter = ${rowOf('D0')}.querySelector('.replies');
      return counter.textContent.trim();`,
    );
    assert.equal(counter, '4');
    await run(bob, `${rowOf('D0')}.querySelector('.replies').click();`);
    await wait(bob, `return app.selection?.root === '${root}';`);
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null;`);
  });

  const target = (session) =>
    run(
      session,
      `const id = app.targetId();
      return [id, composerPart(".reply-text").textContent,
        !composerPart("#reply-bar").matches('.hidden'),
        app.selection === null];`,
    );

  const touch = async (session, row, from, to) => {
    const rect = await run(
      session,
      `const row = ${rowOf(row)};
      row.scrollIntoView({ block: 'center' });
      const rect = row.getBoundingClientRect();
      return { left: rect.left, y: rect.top + 6 };`,
    );
    const send = (type, x) =>
      browser.request(
        'Input.dispatchTouchEvent',
        {
          type,
          touchPoints: type === 'touchEnd' ? [] : [{ x, y: rect.y }],
        },
        session,
      );
    await send('touchStart', rect.left + from);
    const steps = 6;
    for (let i = 1; i <= steps; i++) {
      await send('touchMove', rect.left + from + ((to - from) * i) / steps);
    }
    await send('touchEnd', 0);
  };

  await t.test('the reply button starts a reply outside a thread', async () => {
    await run(bob, `app.cancelReply(); return true;`);
    await run(bob, `${rowOf('F29')}.querySelector('.reply-btn').click();`);
    const id = await idOf(bob, 'F29');
    assert.deepEqual(await target(bob), [id, 'F29', true, true]);
    const focused = await run(
      bob,
      `return document.activeElement === chatComposer.input;`,
    );
    assert.equal(focused, true);
    await sendReply(bob, 'hover reply');
    await quoteIn(bob, 'hover reply', '');
  });

  await t.test('R replies to the selected message', async () => {
    await run(
      bob,
      `app.cancelReply();
      app.selectById(${rowOf('F28')}.dataset.id);
      return true;`,
    );
    await press(bob, 'r');
    const id = await idOf(bob, 'F28');
    assert.deepEqual(await target(bob), [id, 'F28', true, true]);
    await sendReply(bob, 'keyboard reply');
    await quoteIn(bob, 'keyboard reply', '');
  });

  await t.test('double click replies and selects no word', async () => {
    await run(bob, `app.cancelReply(); return true;`);
    const point = await run(
      bob,
      `const row = ${rowOf('F27')};
      row.scrollIntoView({ block: 'center' });
      const rect = row.querySelector('.content').getBoundingClientRect();
      return { x: rect.left + 6, y: rect.top + rect.height / 2 };`,
    );
    const mouse = (type, clickCount) =>
      browser.request(
        'Input.dispatchMouseEvent',
        { type, ...point, button: 'left', clickCount },
        bob,
      );
    await mouse('mousePressed', 1);
    await mouse('mouseReleased', 1);
    await mouse('mousePressed', 2);
    await mouse('mouseReleased', 2);
    const id = await idOf(bob, 'F27');
    await wait(bob, `return app.targetId() === '${id}';`);
    const selected = await run(bob, `return window.getSelection().toString();`);
    assert.equal(selected, '');
    assert.equal((await target(bob))[3], true);
    await sendReply(bob, 'double-click reply');
    await quoteIn(bob, 'double-click reply', '');
  });

  await t.test('swipe right replies and swipe left does nothing', async () => {
    await run(bob, `app.cancelReply(); return true;`);
    const enable = { enabled: true, maxTouchPoints: 1 };
    await browser.request('Emulation.setTouchEmulationEnabled', enable, bob);
    await touch(bob, 'F26', 200, 100);
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    assert.equal((await target(bob))[0], '');
    await touch(bob, 'F26', 60, 20);
    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });
    assert.equal((await target(bob))[0], '');
    await touch(bob, 'F26', 60, 140);
    const id = await idOf(bob, 'F26');
    await wait(bob, `return app.targetId() === '${id}';`);
    const off = { enabled: false };
    await browser.request('Emulation.setTouchEmulationEnabled', off, bob);
    await new Promise((resolve) => {
      setTimeout(resolve, 500);
    });
    await sendReply(bob, 'swipe reply');
    await quoteIn(bob, 'swipe reply', '');
  });

  await t.test('a selected fragment becomes the stored quote', async () => {
    await write(ada, 'ada', 'alpha beta gamma');
    await write(ada, 'ada', 'second line');
    await wait(
      bob,
      `app.render(); return ${rowOf('second line')} !== undefined;`,
    );
    const select = (from, text, to = from) => `
      const first = ${rowOf(from)}.querySelector('.content');
      const last = ${rowOf(to)}.querySelector('.content');
      const start = first.firstChild.data.indexOf(${JSON.stringify(text)});
      const end = ${from === to}
        ? start + ${JSON.stringify(text)}.length : last.firstChild.length;
      const range = document.createRange();
      range.setStart(first.firstChild, start);
      range.setEnd(last.firstChild, end);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);`;
    const across = select('alpha beta gamma', 'beta', 'second line');
    await run(
      bob,
      `${across}
      ${rowOf('alpha beta gamma')}.querySelector('.reply-btn').click();`,
    );
    assert.deepEqual((await target(bob)).slice(1, 2), ['alpha beta gamma']);
    await run(bob, `app.cancelReply(); return true;`);
    const one = select('alpha beta gamma', 'beta');
    const row = rowOf('alpha beta gamma');
    await replyInMenu(bob, row, 'reply', one);
    assert.equal((await target(bob))[1], 'alpha beta gamma');
    await sendReply(bob, 'plain menu reply');
    await quoteIn(bob, 'plain menu reply', '');
    await run(
      bob,
      `const box = app.chatMessages;
      const QUIET_MS = 500;
      let changedAt = performance.now();
      let top = box.scrollTop;
      const observer = new MutationObserver(() => {
        changedAt = performance.now();
      });
      observer.observe(app.messageList, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      await new Promise((resolve) => {
        const tick = () => {
          if (box.scrollTop !== top) changedAt = performance.now();
          top = box.scrollTop;
          if (performance.now() - changedAt > QUIET_MS) resolve();
          else requestAnimationFrame(tick);
        };
        tick();
      });
      observer.disconnect();
      return true;`,
    );
    const point = await run(
      bob,
      `${row}.scrollIntoView({ block: 'center' });
      ${one}
      const { x, y, width, height } = range.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };`,
    );
    const right = { ...point, button: 'right', clickCount: 1 };
    const rightClick = (type, buttons) =>
      browser.request(
        'Input.dispatchMouseEvent',
        { ...right, type, buttons },
        bob,
      );
    await rightClick('mousePressed', 2);
    await rightClick('mouseReleased', 0);
    await wait(bob, `return app.menu.target === ${row}.dataset.id;`);
    await run(
      bob,
      `window.getSelection().removeAllRanges();
      app.menuElement.querySelector('[data-action="reply-quote"]').click();`,
    );
    await wait(
      bob,
      `return composerPart(".reply-text").textContent === 'beta'
        && !composerPart(".reply-with-quote").matches('.hidden')
        && composerPart(".reply-with-quote").textContent === 'with quote';`,
    );
    await sendReply(bob, 'fragment reply');
    await quoteIn(bob, 'fragment reply', 'beta');
    await quoteIn(ada, 'fragment reply', 'beta');
    await run(bob, `window.getSelection().removeAllRanges(); return true;`);
  });

  await t.test('Reply with quote stores a normalized prefix', async () => {
    const padding = 'x'.repeat(310);
    const text = `  alpha  beta\n\ngamma\t ${padding} tail  `;
    await write(ada, 'ada', text);
    const row = rowOf(text);
    await wait(bob, `app.render(); return ${row} !== undefined;`);
    await replyInMenu(bob, row);
    const prefix = `alpha beta gamma ${padding}`.slice(0, 300);
    await wait(
      bob,
      `const target = composerPart("#reply-target");
      const mark = target.querySelector('.quote-mark');
      return mark.textContent === '“'
        && getComputedStyle(target).boxShadow === 'none'
        && composerPart(".reply-text").textContent
          === ${JSON.stringify(prefix)}
        && !composerPart(".reply-with-quote").matches('.hidden');`,
    );
    await sendReply(bob, 'prefix reply');
    await quoteIn(bob, 'prefix reply', prefix);
    await quoteIn(ada, 'prefix reply', prefix);
    await quoteIn(ada, 'hover reply', '');
  });

  await t.test('a quote missing from its message is marked', async () => {
    await write(ada, 'ada', 'Q0');
    await write(bob, 'bob', 'Q1', 'Q0', 'words never written');
    await wait(
      ada,
      `app.render();
      const quote = ${rowOf('Q1')}?.querySelector('.quote');
      const author = quote?.querySelector('.quote-author').textContent;
      const text = quote?.querySelector('.quote-text').textContent;
      return quote?.classList.contains('unconfirmed') === true
        && author === 'not in the quoted message'
        && text === 'words never written';`,
    );
  });

  await t.test('a far quote jump shows a back pill that returns', async () => {
    const preserved = await run(
      bob,
      `app.render();
      const box = app.chatMessages;
      box.scrollTop = box.scrollHeight;
      box.scrollTop -= 8;
      const before = box.scrollTop;
      app.render();
      return Math.abs(box.scrollTop - before) < 1;`,
    );
    assert.equal(preserved, true);

    await run(
      bob,
      `const box = app.chatMessages;
      box.scrollTop = box.scrollHeight;
      return true;`,
    );
    const reply = await idOf(bob, 'D3');
    await run(bob, `${rowOf('D3')}.querySelector('.quote').click();`);
    await wait(bob, `return app.selection !== null;`);
    await wait(
      bob,
      `return !document.querySelector('#back-pill').matches('.hidden');`,
    );
    await run(
      bob,
      `document.querySelector('#back-pill').click(); return true;`,
    );
    await wait(
      bob,
      `const rect = ${rowOf('D3')}.getBoundingClientRect();
      const box = app.chatMessages.getBoundingClientRect();
      return document.querySelector('#back-pill').matches('.hidden')
        && rect.top >= box.top - 1 && rect.bottom <= box.bottom + 1;`,
    );
    assert.ok(reply);
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null;`);
  });

  await t.test('new messages follow the selection', async () => {
    await run(bob, `${rowOf('D1')}.querySelector('.content').click();`);
    await write(ada, 'ada', 'new descendant', 'D1');
    await write(ada, 'ada', 'new sibling', 'D0');
    await write(ada, 'ada', 'new standalone');
    await wait(
      bob,
      `app.render(); return ${rowOf('new standalone')} !== undefined;`,
    );
    const rows = await states(bob);
    assert.equal(rows['new descendant'].inside, true);
    assert.equal(rows['new sibling'].inside, true);
    assert.equal(rows['new sibling'].dim, false);
    const shade = rows['new descendant'].background;
    assert.equal(rows['new sibling'].background, shade);
    assert.equal(rows['new standalone'].dim, true);
    const sibling = await idOf(bob, 'new sibling');
    assert.equal(await run(bob, 'return app.targetId();'), sibling);
    await run(bob, `document.querySelector('#search-btn').click();`);
    await wait(bob, `return app.selection === null && app.pops === 0;`);
    await run(bob, `document.querySelector('#search-btn').click();`);
  });

  await t.test('dragging text keeps the selected thread', async () => {
    const chosen = await idOf(bob, 'D1');
    await run(bob, `${rowOf('D1')}.querySelector('.content').click();`);
    const point = await run(
      bob,
      `const row = ${rowOf('new standalone')};
      row.scrollIntoView({ block: 'center' });
      const range = document.createRange();
      range.selectNodeContents(row.querySelector('.content'));
      const rect = range.getBoundingClientRect();
      return { x: rect.left + 1, y: rect.top + rect.height / 2 };`,
    );
    const mouse = (type, offset, buttons) =>
      browser.request(
        'Input.dispatchMouseEvent',
        {
          type,
          x: point.x + offset,
          y: point.y,
          button: type === 'mouseMoved' && !buttons ? 'none' : 'left',
          buttons,
          clickCount: type === 'mouseMoved' ? 0 : 1,
        },
        bob,
      );
    await mouse('mouseMoved', 0, 0);
    await mouse('mousePressed', 0, 1);
    await mouse('mouseMoved', 15, 1);
    await mouse('mouseMoved', 48, 1);
    await mouse('mouseReleased', 48, 0);
    const drag = await run(
      bob,
      `return [window.getSelection().toString(), app.selection?.chosen];`,
    );
    assert.ok(drag[0].length > 1, JSON.stringify(drag));
    assert.equal(drag[1], chosen);
    await run(bob, `window.getSelection().removeAllRanges();`);
    await press(bob, 'Escape');
    await wait(bob, `return app.selection === null && app.pops === 0;`);
  });

  await t.test('phone tap, long press and back', async (phone) => {
    phone.after(async () => {
      const off = { enabled: false };
      await browser.request('Emulation.setTouchEmulationEnabled', off, bob);
      await resize(bob, DESKTOP);
    });
    await resize(bob, PHONE, true);
    const enable = { enabled: true, maxTouchPoints: 1 };
    await browser.request('Emulation.setTouchEmulationEnabled', enable, bob);
    await run(bob, `app.loadOlder();`);
    const chosen = await idOf(bob, 'B1');
    await wait(
      bob,
      `const sidebar = document.querySelector('.sidebar');
      return sidebar.getBoundingClientRect().right <= 1;`,
    );
    const point = await centerOf(bob, 'B1');
    await tap(bob, point);
    await wait(
      bob,
      `return app.selection?.chosen === '${chosen}'
        && history.state?.layer === 'selection';`,
    );
    await tap(bob, await centerOf(bob, 'B2'), 650);
    await wait(
      bob,
      `return app.menu.isOpen && app.selection?.chosen === '${chosen}';`,
    );
    const reactions = await run(
      bob,
      `const bar = app.menuElement.querySelector('.menu-reactions');
      const bounds = bar.getBoundingClientRect();
      return {
        count: bar.children.length,
        fits: [...bar.children].every((button) => {
          const rect = button.getBoundingClientRect();
          return rect.left >= bounds.left && rect.right <= bounds.right &&
            rect.top >= bounds.top && rect.bottom <= bounds.bottom;
        }),
      };`,
    );
    assert.deepEqual(reactions, { count: 18, fits: true });
    await run(bob, `history.back();`);
    await wait(
      bob,
      `return !app.menu.isOpen && app.selection?.chosen === '${chosen}';`,
    );
    await run(bob, `history.back();`);
    await wait(
      bob,
      `return app.selection === null && app.chat === '${general}';`,
    );
    await new Promise((resolve) => {
      setTimeout(resolve, MULTI_CLICK_RESET_MS);
    });
    const before = await centerOf(bob, 'B1');
    await tap(bob, before);
    await tap(bob, before);
    await wait(
      bob,
      `return app.selection?.chosen === '${chosen}'
        && app.draft.quote === '${chosen}'
        && app.draft.fragment === '';`,
    );
    await press(bob, 'Escape');
    await run(bob, `history.back();`);
    await wait(bob, `return app.selection === null;`);
    await tap(bob, await centerOf(bob, 'B1'), 650);
    await wait(bob, `return app.menu.isOpen;`);
    await new Promise((resolve) => {
      setTimeout(resolve, 450);
    });
    await run(
      bob,
      `document.querySelector('#menu [data-action="selection"]').click();`,
    );
    await wait(
      bob,
      `return app.selection?.chosen === '${chosen}'
        && !app.pops && history.state?.layer === 'selection';`,
    );
    await run(bob, `history.back();`);
    await wait(bob, `return app.selection === null;`);
  });

  await t.test('article comments have their own thread selection', async () => {
    const news = await foundChat(browser, bob, { kind: 'feed', name: 'news' });
    await harness.openChat(browser, ada, news);
    await run(
      bob,
      `chatComposer.input.value = 'Title\\nbody';
      await app.sendMessage();
      return true;`,
    );
    await wait(
      bob,
      chatScript(`app.render();
      const posts = chatEntries('post');
      return posts.length === 1 && posts[0].content === 'body' &&
        posts[0].status === 'confirmed' && app.view.items.length === 1;`),
    );
    const post = await run(bob, `return app.view.items[0].id;`);
    await run(bob, `app.openArticle('${post}'); return true;`);
    await wait(bob, `return app.room.article === '${post}';`);
    const first = await run(
      bob,
      chatScript(`const post = '${post}';
      const options = { post, replyTo: post, quote: 'body' };
      return chatSend(app.chat, 'R1', options);`),
    );
    await wait(bob, chatScript(`return chatConfirmed('R1');`));
    await run(
      bob,
      chatScript(`const post = '${post}';
      await chatSend(app.chat, 'R2', { post, replyTo: '${first}' });
      await chatSend(app.chat, 'R3', { post });
      return true;`),
    );
    await wait(
      bob,
      chatScript(`app.render();
      return chatConfirmed('R3') && Boolean(${rowOf('R3')});`),
    );
    const thread = await run(
      bob,
      `const root = ${rowOf('R1')};
      const reply = ${rowOf('R2')};
      const plain = ${rowOf('R3')};
      const post = document.querySelector('.post-article');
      const color = (row) => row.style.getPropertyValue('--thread');
      return {
        token: color(root),
        share: color(root) === color(reply),
        threaded: root.matches('.threaded') && reply.matches('.threaded'),
        exempt: [plain, post].every((row) => !row.matches('.threaded')
          && !color(row)),
        count: root.querySelector('.replies .count').textContent,
        noPostCounter: !post.querySelector('.replies'),
      };`,
    );
    assert.match(thread.token, /^var\(--thread-\d+\)$/);
    assert.equal(thread.share, true);
    assert.equal(thread.threaded, true);
    assert.equal(thread.exempt, true);
    assert.equal(thread.count, '1');
    assert.equal(thread.noPostCounter, true);
    await quoteIn(bob, 'R1', 'body');
    await run(bob, `${rowOf('R1')}.querySelector('.quote').click();`);
    const flashed = await run(
      bob,
      `const post = document.querySelector('.post-article');
      return [app.selection, post.getAnimations().length > 0];`,
    );
    assert.deepEqual(flashed, [null, true]);
    await run(bob, `${rowOf('R1')}.querySelector('.replies').click();`);
    await wait(bob, `return app.selection?.root === '${first}';`);
    const shown = await run(
      bob,
      `const article = document.querySelector('.post-article');
      return [
        article.matches('.dim, .inside'),
        ${rowOf('R3')}.classList.contains('dim'),
        ${selectionControl('position')}.textContent,
      ];`,
    );
    assert.deepEqual(
      [shown[0], shown[1], shown[2].replace(/[\u2068\u2069]/g, '')],
      [false, true, '1 of 2'],
    );
    await run(bob, `document.querySelector('.post-text').click();`);
    await wait(
      bob,
      `return app.selection === null && app.room.article === '${post}'
        && !app.pops;`,
    );
    await press(bob, 'Escape');
    await wait(bob, `return app.room.article === '';`);
    const card = await run(
      bob,
      `const post = document.querySelector('.post');
      const counter = post.querySelector('.replies');
      return [
        post.matches('.threaded'),
        counter.querySelector('.count').textContent,
        counter.querySelector('path').getAttribute('d'),
      ];`,
    );
    assert.deepEqual(
      [card[0], card[1].replace(/[\u2068\u2069]/g, ''), card[2]],
      [false, '3 replies', REPLY_ARROW],
    );
    await browser.request('Page.reload', {}, ada);
    await harness.untilLoaded(browser, ada);
    await wait(ada, CHAT_READY);
    await harness.openChat(browser, ada, news);
    await wait(
      ada,
      `app.render();
      const count = document.querySelector('.post .replies .count');
      return count?.textContent.replace(/[\\u2068\\u2069]/g, '') ===
        '3 replies';`,
    );
    await harness.openChat(browser, ada, general);
    await run(bob, `app.selectById('${post}');`);
    await press(bob, 'f');
    const notice = await run(
      bob,
      `const notice = document.querySelector('#notification');
      return [app.selection, notice.textContent];`,
    );
    assert.deepEqual(notice, [null, 'No replies to this message yet']);
  });

  await t.test('article header Back clears both layers', async () => {
    const post = await run(
      bob,
      `return app.view.items.find((item) =>
      item.title === 'Title').id;`,
    );
    await run(bob, `app.openArticle('${post}'); return true;`);
    await wait(bob, `return Boolean(${rowOf('R2')});`);
    await run(
      bob,
      `${rowOf('R2')}.click();
      document.querySelector('#chat-title').click();`,
    );
    await wait(
      bob,
      `return !app.room.article && app.selection === null && !app.pops
        && app.layers.length === 0 && !history.state?.layer;`,
    );
  });

  await t.test('replies to me count, step and reset', async () => {
    const hide = (hidden) =>
      run(
        bob,
        `${
          hidden
            ? `Object.defineProperty(document, 'hidden',
                { get: () => true, configurable: true });`
            : `delete document.hidden;`
        }
        return true;`,
      );
    const feed = await run(bob, `return app.chat;`);
    await harness.openChat(browser, bob, general);
    await write(bob, 'bob', 'MINE');
    await wait(ada, chatScript(`return Boolean(chatFind('MINE'));`));
    await run(bob, `app.selectChat('${feed}'); return true;`);
    await hide(true);
    await write(ada, 'ada', 'RE1', 'MINE');
    await write(ada, 'ada', 'RE2', 'MINE');
    await write(ada, 'ada', 'RE3', 'RE1');
    const item = `const item = document.querySelector(
      '#chat-list .chat-item[data-id="${general}"]');
      const button = item.querySelector('.mine');`;
    await wait(
      bob,
      `${item} app.render();
      return button.textContent === '↩ 2'
        && !button.classList.contains('hidden');`,
    );
    const mine = await idOf(ada, 'MINE');
    const own = await run(bob, `return app.repliesCount('${general}');`);
    assert.equal(own, 2);
    await run(bob, `${item} button.click(); return true;`);
    const first = await idOf(ada, 'RE1');
    await wait(
      bob,
      `return app.chat === '${general}' && app.selection?.chosen === '${first}'
        && app.selection.root === '${mine}';`,
    );
    const header = await run(
      bob,
      `return [document.querySelector('#mine-btn').textContent,
        document.querySelector('#mine-btn').classList.contains('hidden')];`,
    );
    assert.deepEqual(header, ['↩ 2', false]);
    await run(bob, `document.querySelector('#mine-btn').click(); return true;`);
    const second = await idOf(bob, 'RE2');
    await wait(bob, `return app.selection?.chosen === '${second}';`);
    await run(bob, `document.querySelector('#mine-btn').click(); return true;`);
    await wait(bob, `return app.selection?.chosen === '${first}';`);
    await hide(false);
    await run(bob, `app.closeThread(); return true;`);
    await wait(bob, `return app.selection === null;`);
    await run(
      bob,
      `app.chatMessages.scrollTop = app.chatMessages.scrollHeight;
      app.render();
      return true;`,
    );
    await wait(
      bob,
      `app.render();
      return document.querySelector('#mine-btn').classList.contains('hidden')
        && app.repliesCount('${general}') === 0;`,
    );
  });

  await t.test('a text selection survives new messages', async () => {
    await write(ada, 'ada', 'keep this selection');
    await wait(
      bob,
      `app.render(); return ${rowOf('keep this selection')} !== undefined;`,
    );
    await run(
      bob,
      `const text = ${rowOf('keep this selection')}
        .querySelector('.content').firstChild;
      const range = document.createRange();
      range.setStart(text, 5);
      range.setEnd(text, 9);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      return true;`,
    );
    await write(ada, 'ada', 'arrives after the selection');
    await wait(
      bob,
      `app.render();
      return ${rowOf('arrives after the selection')} !== undefined;`,
    );
    const kept = await run(
      bob,
      `app.render(); return window.getSelection().toString();`,
    );
    assert.equal(kept, 'this');
    await run(bob, `window.getSelection().removeAllRanges(); return true;`);
  });
});

test('a direct reply waits for its earlier message', async (t) => {
  await harness.startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAs(t, browser, 'ada');
  await harness.wait(browser, sessionId, CHAT_READY);
  const labels = await harness.run(
    browser,
    sessionId,
    `
    const chat = 'a'.repeat(64) + '_' + 'b'.repeat(64);
    const reply = { id: 'reply', chat, replyTo: 'earlier', author: app.userId };
    const view = { ...app.view, records: new Map([['reply', reply]]) };
    const label = () => app.detailsOf(reply, view).quote?.text ?? '';
    const missing = label();
    view.records.set('earlier', { id: 'earlier', chat, content: 'parent' });
    return [missing, label()];`,
  );
  assert.deepEqual(labels, ['reply to an earlier message', '']);
  const result = await harness.run(
    browser,
    sessionId,
    `
    const chat = 'a'.repeat(64) + '_' + 'b'.repeat(64);
    const scope = 'direct:' + chat;
    const room = { found: null };
    const shown = [];
    const opened = {
      loaded: true, scope, last: 5, head: { read: 0 }, more: { after: false },
    };
    const summary = { head: { seq: 7, shown: 6 }, read: { seq: 0 }, unread: 6 };
    const summaries = new Map([[scope, summary]]);
    const api = { chat: {
      mark: async ({ seq }) => shown.push(seq),
      search: async ({ cursor = 0 }) => {
        const items = Array.from({ length: 50 }, (_, i) => {
          const seq = 50 * cursor + i + 1;
          const body = { content: 'match', timestamp: seq };
          return { seq, chat: scope, type: 'message', opId: String(seq), body };
        });
        return { items, cursor: cursor + 1 };
      },
    } };
    const view = {
      room, chat, api, summaries, marking: new Map(), unread: new Map(),
      groups: { isRequest: () => false }, loadedWindow: () => opened,
      isSearching: () => true, renderMessages: () => {},
    };
    app.markRead.call(view, true);
    for (let i = 0; i < 12; i++) {
      await app.runSearch.call(view, scope, 'match', i || null);
    }
    const count = room.found.items.length;
    view.isSearching = () => false;
    view.app = { viewName: 'dashboard' };
    app.markRead.call(view, true);
    const covered = shown.length;
    view.app.viewName = '';
    app.markRead.call(view, true);
    return { count, covered, shown, unread: summaries.get(scope).unread };
  `,
  );
  assert.deepEqual(result, { count: 500, covered: 0, shown: [5], unread: 6 });
});
