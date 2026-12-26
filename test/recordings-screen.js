'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { fixture: capture } = require('./recording-edit-fixture.js');

const { MEDIA_FLAGS, launch, startCallServer } = harness;

const ROW = '.recordings-list .recording-item';
const CONTROL = '.call-controls';
const MENU = '.call-bar-menu';
const PANEL = '[data-panel="capture"].panel-body';

const fixture = `
  const { RecordingWriter } = await import('/recorder.js');
  const { titleOf } = await import('/recording-files.js');
  const capture = ${capture.toString()};
  const mime = 'video/webm;codecs=vp8';
  const program = await capture(mime, true);
  const writer = new RecordingWriter();
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 180;
  const context = canvas.getContext('2d');
  context.fillStyle = '#2b6b57';
  context.fillRect(0, 0, 320, 180);
  const poster = await new Promise((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg');
  });
  const variants = [
    ['first', 'done', 'Team sync', app.chatName(), 754000],
    ['second', 'done', 'Interview with a long recording title', '@sam',
      3725000],
    ['third', 'interrupted', '', '!design', 61000],
    ['fourth', 'done', null, '!design', 5400000],
  ];
  let day = 20;
  const entries = [];
  for (const [id, state, name, chat, duration] of variants) {
    const year = new Date().getFullYear() - 1;
    const started = new Date(year, 10, day--, 14, 5).getTime();
    const title = name ?? titleOf(chat, started);
    await writer.open(id, {
      title, chatName: chat, started, extension: 'webm', mime, imported: true,
    });
    await writer.write(id, program, duration);
    if (id !== 'third') await writer.poster(id, poster);
    const entry = state === 'interrupted'
      ? await writer.abort(id, duration)
      : await writer.close(id, duration);
    entries.push([entry.id, entry.state, entry.size]);
  }
  writer.stop();
  return { entries, size: program.size };
`;

const YEAR = new Date().getFullYear() - 1;
const MENU_LABELS = `
  return Array.from(document.querySelectorAll('.recording-menu .menu-label'),
    (label) => label.textContent);
`;

const visible = (selector) => `
  const element = document.querySelector(${JSON.stringify(selector)});
  return element !== null && element.offsetWidth > 0 &&
    element.offsetHeight > 0;
`;

test('the share dialog explains failures', { timeout: 60000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t, MEDIA_FLAGS);
  const { sessionId } = await harness.openAs(t, browser, 'alex');
  const messages = await harness.run(
    browser,
    sessionId,
    `
    const { openShareLinks } = await import('/file-share-dialog.js');
    const messages = [];
    for (const code of ['files/limit', 'files/size', 'chats/rate',
      'files/missing', 'sync/offline', 'internal/detail', 'file/quota',
      'files/no-access', 'files/unavailable', 'admission/required']) {
      const make = async () => {
        throw Object.assign(new Error('internal/detail'), { code });
      };
      const dialog = openShareLinks('Lesson', { list: async () => [], make });
      const status = dialog.querySelector('[role=status]');
      await new Promise(requestAnimationFrame);
      dialog.querySelector('.collection-toolbar button').click();
      await new Promise(requestAnimationFrame);
      messages.push(status.textContent);
      dialog.close();
    }
    return messages;`,
  );
  assert.match(messages[0], /512.*withdraw/i);
  assert.match(messages[1], /size|too large/i);
  assert.match(messages[2], /busy|later/i);
  assert.match(messages[3], /unavailable/i);
  assert.match(messages[4], /connect/i);
  assert.match(messages[5], /try again/i);
  assert.match(messages[6], /storage.*full/i);
  assert.match(messages[7], /account/i);
  assert.match(messages[8], /unavailable/i);
  assert.match(messages[9], /accepted/i);
  for (const message of messages) assert.doesNotMatch(message, /\//);
});

test('refused and pending links do not block withdrawal', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, MEDIA_FLAGS);
  const { sessionId } = await harness.openAs(t, browser, 'alex');
  const result = await harness.run(
    browser,
    sessionId,
    `
    const { openShareLinks } = await import('/file-share-dialog.js');
    const old = { hash: 'old', url: '/watch.html#old', linked: true };
    const pending = { hash: 'new', url: '/watch.html#new', linked: false };
    const calls = [];
    const dialog = openShareLinks('Lesson', {
      list: async () => [{ hash: 'refused' }, old],
      make: async () => pending,
      show: async (hash) => {
        if (hash === 'refused') throw new Error('files/limit');
        return hash === old.hash ? old : pending;
      },
      withdraw: async (hash) => {
        calls.push(hash);
        return false;
      },
    });
    await new Promise(requestAnimationFrame);
    const status = dialog.querySelector('[role=status]');
    const error = status.textContent;
    dialog.querySelector('.collection-toolbar button').click();
    await new Promise(requestAnimationFrame);
    dialog.querySelector('.collection-row > button')?.click();
    await new Promise(requestAnimationFrame);
    const message = status.textContent;
    dialog.close();
    return { error, calls, message };`,
  );
  assert.match(result.error, /512/);
  assert.deepEqual(result.calls, ['old']);
  assert.match(result.message, /may still work/);
});

test('recordings screen', { timeout: 240000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t, MEDIA_FLAGS);

  const context = await harness.newContext(t, browser);
  const general = await harness.general();
  const open = async (mobile = false) => {
    const size = mobile
      ? { width: 390, height: 844, mobile }
      : { width: 1280, height: 800, mobile };
    const session = await harness.openSized(browser, context, size, 'alex');
    await harness.openChat(browser, session, general);
    return session;
  };

  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body, ms) => harness.wait(browser, session, body, ms);
  const click = (session, selector) =>
    run(
      session,
      `document.querySelector(${JSON.stringify(selector)}).click();
      return true;`,
    );
  const press = (session, key, extra = '') =>
    run(
      session,
      `document.dispatchEvent(new KeyboardEvent('keydown',
        { key: ${JSON.stringify(key)}, bubbles: true, ${extra} }));
      return true;`,
    );
  const isClosed = `return !app.recordingsView.isOpen &&
    app.layers.length === 0 && app.pops === 0 &&
    document.getElementById('chat-view').offsetWidth > 0;`;

  const first = await open();
  const { entries, size } = await run(first, fixture);
  assert.ok(size > 1024 && size < 1024 ** 2);
  assert.deepEqual(entries, [
    ['first', 'done', size],
    ['second', 'done', size],
    ['third', 'interrupted', size],
    ['fourth', 'done', size],
  ]);
  const sizeLabel = `${Math.round(size / 1024)} KB`;

  await t.test('the screen reconnects with stable controls', async () => {
    const result = await run(
      first,
      `const view = app.recordingsView;
      const { parentNode, nextSibling } = view;
      const close = view.querySelector('#recordings-close');
      const player = view.querySelector('.recordings-player');
      const picker = view.querySelector('#recordings-files');
      let closed = 0;
      const count = () => closed++;
      view.addEventListener('xxii-recordings-close', count);
      try {
        for (let i = 0; i < 3; i++) {
          view.remove();
          close.click();
          parentNode.insertBefore(view, nextSibling);
        }
        const detached = closed;
        close.click();
        return {
          detached, closed,
          player: player === view.querySelector('.recordings-player'),
          picker: picker === view.querySelector('#recordings-files'),
        };
      } finally {
        view.removeEventListener('xxii-recordings-close', count);
      }`,
    );
    assert.deepEqual(result, {
      detached: 0,
      closed: 1,
      player: true,
      picker: true,
    });
  });

  await t.test('the collections entry opens the screen', async () => {
    assert.equal(await run(first, visible('#recordings-view')), false);
    await click(first, '#recordings-btn');
    await wait(
      first,
      `return app.recordingsView.isOpen &&
      app.app.dataset.view === 'recordings' &&
      document.querySelectorAll('${ROW}').length >= 4 &&
      document.querySelector('${ROW} img')?.naturalWidth > 0;`,
    );
    assert.equal(await run(first, visible('#recordings-view')), true);
    assert.equal(await run(first, visible('#chat-view')), false);
    const state = await run(
      first,
      `return {
        active: document.getElementById('recordings-btn')
          .classList.contains('active'),
        layers: app.layers.join(),
        title: document.querySelector('#recordings-view h2').textContent,
        columns: getComputedStyle(document.querySelector(
          '.recordings-list')).gridTemplateColumns.split(' ').length,
        border: getComputedStyle(document.querySelector('${ROW}'))
          .borderTopWidth,
        poster: document.querySelector('${ROW} img').naturalWidth > 0,
        boxes: [...document.querySelectorAll('${ROW} .recording-poster')]
          .filter((box) => Math.abs(box.offsetHeight -
            box.offsetWidth * 9 / 16) <= 1).length,
        placeholder: getComputedStyle(document.querySelector(
          '${ROW}[data-id=third] .recording-poster')).backgroundColor,
      };`,
    );
    assert.deepEqual(state, {
      active: true,
      layers: 'recordings',
      title: 'Recordings',
      columns: 3,
      border: '0px',
      poster: true,
      boxes: 4,
      placeholder: 'rgb(15, 20, 24)',
    });
  });

  await t.test(
    'cards show the chat once, with the duration on the poster',
    async () => {
      const cards = await run(
        first,
        `return Array.from(document.querySelectorAll('${ROW}'), (row) => {
        const rectOf = (selector) =>
          row.querySelector(selector).getBoundingClientRect();
        const poster = rectOf('.recording-poster');
        const duration = rectOf('.recording-duration');
        const state = row.querySelector('.recording-state');
        const box = state.getBoundingClientRect();
        return {
          id: row.dataset.id,
          title: row.querySelector('.recording-title').textContent,
          meta: row.querySelector('.recording-meta').textContent
            .replace(/\\s+/g, ' ').trim(),
          duration: row.querySelector('.recording-duration').textContent,
          bottomRight: poster.right - duration.right < 12 &&
            poster.bottom - duration.bottom < 12,
          badge: state.hidden ? '' : state.textContent,
          topLeft: state.hidden || (box.left - poster.left < 12 &&
            box.top - poster.top < 12),
          tip: state.title,
          note: row.querySelector('.recording-note'),
          select: row.querySelector('select'),
          text: row.textContent,
        };
      }).sort((a, b) => a.id.localeCompare(b.id));`,
      );
      const byId = Object.fromEntries(cards.map((card) => [card.id, card]));
      assert.equal(byId.first.title, 'Team sync');
      assert.equal(byId.first.meta, `!Chat · Nov 20, ${YEAR} · ${sizeLabel}`);
      assert.equal(byId.first.duration, '12:34');
      assert.equal(byId.second.title, 'Interview with a long recording title');
      assert.equal(byId.second.meta, `@sam · Nov 19, ${YEAR} · ${sizeLabel}`);
      assert.equal(byId.second.duration, '1:02:05');
      assert.equal(byId.third.title, '!design');
      assert.equal(byId.third.meta, `Nov 18, ${YEAR} · ${sizeLabel}`);
      assert.equal(byId.fourth.title, '!design');
      assert.equal(byId.fourth.meta, `Nov 17, ${YEAR} · ${sizeLabel}`);
      const largeSize = await run(
        first,
        `const { sizeText } = await import('/recording-files.js');
        return [sizeText(48200000), sizeText(1500000000)];`,
      );
      assert.deepEqual(largeSize, ['46.0 MB', '1.4 GB']);
      for (const card of cards) {
        assert.equal(card.bottomRight, true, card.id);
        assert.equal(card.topLeft, true, card.id);
        assert.equal(card.note, null);
        assert.equal(card.select, null);
        assert.equal(card.text.includes('Done'), false);
        assert.equal(card.text.includes('Browser storage'), false);
        assert.equal(card.text.includes('Recording ended'), false);
      }
      assert.equal(byId.third.badge, 'interrupted');
      assert.equal(byId.third.tip, 'Recording ended unexpectedly');
      for (const id of ['first', 'second', 'fourth']) {
        assert.equal(byId[id].badge, '', id);
      }
      assert.equal(byId.fourth.meta.includes('!design'), false);
    },
  );

  await t.test(
    'icon buttons have names and the menu holds the rest',
    async () => {
      const names = await run(
        first,
        `const row = document.querySelector('${ROW}[data-id=first]');
      return Array.from(row.querySelectorAll('.recording-actions > *'),
        (control) => [control.tagName, control.getAttribute('aria-label'),
          control.title, control.hidden]);`,
      );
      const expected = ['Play', 'Edit', 'Download', 'Delete', 'More actions'];
      assert.deepEqual(
        names.map(([, label]) => label),
        expected,
      );
      for (const [, label, title, hidden] of names) {
        assert.equal(title, label);
        assert.equal(hidden, false);
      }
      assert.deepEqual(
        names.map(([tag]) => tag),
        ['BUTTON', 'BUTTON', 'A', 'BUTTON', 'BUTTON'],
      );
      await click(first, `${ROW}[data-id=first] .recording-more`);
      await wait(
        first,
        `return !!document.querySelector('.recording-menu .menu-item');`,
      );
      assert.deepEqual(await run(first, MENU_LABELS), [
        'Play',
        'Edit',
        'Share video',
        'Publish to chat or feed…',
        'Properties',
        'Attach to chat',
        'Download',
        'Save as…',
        'Rename',
        'Delete',
      ]);
      assert.equal(
        await run(
          first,
          `return document.querySelector(
          '${ROW}[data-id=first] .recording-more',
        ).getAttribute('aria-expanded');`,
        ),
        'true',
      );
      await press(first, 'Escape');
      await wait(
        first,
        `return app.recordingsView.isOpen && document.querySelector(
          '.recording-menu').classList.contains('hidden');`,
      );
    },
  );

  await t.test('a poster click or Enter plays the recording', async () => {
    const real = async (selector, type) => {
      const point = await run(
        first,
        `const element = document.querySelector(${JSON.stringify(selector)});
        const box = element.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };`,
      );
      const types =
        type === 'move' ? ['mouseMoved'] : ['mousePressed', 'mouseReleased'];
      for (const kind of types) {
        const params = { ...point, type: kind, button: 'left', clickCount: 1 };
        await browser.request('Input.dispatchMouseEvent', params, first);
      }
    };
    const poster = `${ROW}[data-id=first] .recording-poster`;
    const arrow = `getComputedStyle(
      document.querySelector('${poster}-play')).opacity`;
    const rule = `Array.from(document.styleSheets).some((sheet) =>
      Array.from(sheet.cssRules).some((rule) =>
        rule.media?.mediaText === '(hover: none)' &&
        rule.cssText.includes('.recording-poster-play')))`;
    assert.equal(await run(first, `return ${rule};`), true);
    const rest = await run(
      first,
      `return matchMedia('(hover: none)').matches
      ? '1' : '0';`,
    );
    assert.equal(await run(first, `return ${arrow};`), rest);
    await real(poster, 'move');
    assert.equal(await run(first, `return ${arrow};`), '1');
    await real(poster, 'click');
    await wait(
      first,
      `return app.recordings.selected === 'first' &&
      new URL(app.recordings.player.src).pathname ===
      '/recordings/first/program.webm' &&
      app.recordings.player.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;`,
    );
    await run(
      first,
      `app.recordings.stopPlayback();
      document.querySelector(
        '${ROW}[data-id=second] .recording-poster-play').focus();
      return true;`,
    );
    for (const type of ['keyDown', 'keyUp']) {
      const key = {
        type,
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        text: type === 'keyDown' ? '\r' : undefined,
      };
      await browser.request('Input.dispatchKeyEvent', key, first);
    }
    await wait(first, `return app.recordings.selected === 'second';`);
    await run(first, `app.recordings.stopPlayback(); return true;`);
  });

  await t.test('arrows and modifiers select videos in the grid', async () => {
    const selected = await run(
      first,
      `const rows = [...document.querySelectorAll('${ROW}')];
      const pick = (index, options = {}, target = '.recording-title') =>
        rows[index].querySelector(target).dispatchEvent(new MouseEvent(
          'click', { bubbles: true, cancelable: true, ...options },
        ));
      const key = (key, options = {}) => document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true,
          cancelable: true, ...options }),
      );
      const marked = () => rows
        .filter((row) => row.classList.contains('linked'))
        .map((row) => row.dataset.id);
      pick(0);
      key('ArrowDown');
      const down = marked();
      key('ArrowUp');
      const up = marked();
      key('ArrowRight');
      const right = marked();
      key('ArrowLeft');
      key('ArrowRight', { shiftKey: true });
      const extended = marked();
      key('ArrowLeft', { shiftKey: true });
      const shrunk = marked();
      key('ArrowRight', { ctrlKey: true });
      const focused = document.activeElement.dataset.id;
      const beforeToggle = marked();
      key(' ', { ctrlKey: true });
      const keyboardToggle = marked();
      const [selected, current, ordinary] = rows.slice(0, 3)
        .map((row) => getComputedStyle(row));
      const backgrounds = [selected, current, ordinary]
        .map((style) => style.backgroundColor);
      const separateBackgrounds = new Set(backgrounds).size === 3;
      const noOutline = current.outlineStyle === 'none' &&
        current.boxShadow === 'none' && current.borderWidth === '0px';
      pick(3, { ctrlKey: true }, '.recording-poster-play');
      const toggled = marked();
      pick(2, { shiftKey: true });
      const ranged = marked();
      const playerHidden = !app.recordings.player.checkVisibility();
      key('a', { ctrlKey: true });
      const all = marked();
      key('Escape');
      return { down, up, right, extended, shrunk, focused, beforeToggle,
        keyboardToggle, toggled, ranged, all, playerHidden, cleared: marked(),
        separateBackgrounds, noOutline };
      `,
    );
    assert.deepEqual(selected, {
      down: ['fourth'],
      up: ['first'],
      right: ['second'],
      extended: ['first', 'second'],
      shrunk: ['first'],
      focused: 'second',
      beforeToggle: ['first'],
      keyboardToggle: ['first', 'second'],
      toggled: ['first', 'second', 'fourth'],
      ranged: ['third', 'fourth'],
      all: ['first', 'second', 'third', 'fourth'],
      playerHidden: true,
      cleared: [],
      separateBackgrounds: true,
      noOutline: true,
    });
  });

  await t.test(
    'a right click opens the card menu and Rename edits in place',
    async () => {
      await run(
        first,
        `const row = document.querySelector('${ROW}[data-id=first]');
      const box = row.getBoundingClientRect();
      const options = { bubbles: true, cancelable: true,
        clientX: box.x + 20, clientY: box.y + 20 };
      row.querySelector('.recording-title').dispatchEvent(
        new MouseEvent('contextmenu', options));
      return true;`,
      );
      await wait(
        first,
        `return !!document.querySelector('.recording-menu .menu-item');`,
      );
      await run(
        first,
        `const items = Array.from(
        document.querySelectorAll('.recording-menu .menu-item'));
      items.find((item) => item.textContent === 'Rename').click();
      return true;`,
      );
      await wait(
        first,
        `const row = document.querySelector('${ROW}[data-id=first]');
      const form = row.querySelector('form');
      return !form.classList.contains('hidden') && form.offsetWidth > 0 &&
        row.querySelector('.recording-title').offsetWidth === 0 &&
        document.activeElement === form.querySelector('input');`,
      );
      await press(first, 'Escape');
      await wait(
        first,
        `const row = document.querySelector('${ROW}[data-id=first]');
      return row.querySelector('form').classList.contains('hidden') &&
        row.querySelector('.recording-title').offsetWidth > 0;`,
      );
    },
  );

  await t.test('new capture opens the capture panel', async () => {
    assert.equal(await run(first, visible('#recordings-capture')), true);
    await click(first, '#recordings-capture');
    await wait(
      first,
      `return app.panel === 'capture' && app.capture !== null &&
      document.querySelector('.capture-panel').offsetWidth > 0 &&
      document.getElementById('recordings-view').offsetWidth > 0;`,
    );
    await click(first, '#panel-close-btn');
    await wait(first, `return app.panel === '' && app.capture === null;`);
    assert.equal(await run(first, 'return app.recordingsView.isOpen;'), true);
  });

  await t.test('Esc closes a rename form, then the screen', async () => {
    await click(first, `${ROW}[data-id=first] .recording-more`);
    await run(
      first,
      `const items = Array.from(
        document.querySelectorAll('.recording-menu .menu-item'));
      items.find((item) => item.textContent === 'Rename').click();
      return true;`,
    );
    await wait(
      first,
      `return document.querySelector('${ROW}[data-id=first] form')
      .classList.contains('hidden') === false;`,
    );
    await press(first, 'Escape');
    await wait(
      first,
      `return document.querySelector('${ROW}[data-id=first] form')
      .classList.contains('hidden') && app.recordingsView.isOpen;`,
    );
    await press(first, 'Escape');
    await wait(first, isClosed);
    assert.equal(await run(first, 'return app.chat;'), general);
    assert.equal(
      await run(first, `return !!document.querySelector('${ROW}');`),
      false,
    );
  });

  await t.test('Ctrl+K commands open the screen and the capture', async () => {
    const command = async (text) => {
      await press(first, 'k', 'ctrlKey: true');
      await wait(first, 'return app.switcher.isOpen;');
      await run(
        first,
        `const input = document.querySelector('#switcher input');
        input.value = ${JSON.stringify(text)};
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new KeyboardEvent('keydown',
          { key: 'Enter', bubbles: true }));
        return true;`,
      );
    };
    await command('recordings');
    await wait(
      first,
      `return app.recordingsView.isOpen && !app.switcher.isOpen
      && document.querySelectorAll('${ROW}').length >= 4;`,
    );
    await press(first, 'Escape');
    await wait(first, isClosed);
    await command('new capture');
    await wait(
      first,
      `return app.panel === 'capture' && app.capture !== null;`,
    );
    await click(first, '#panel-close-btn');
    await wait(first, `return app.panel === '' && app.capture === null;`);
  });

  await t.test('the settings link opens the screen', async () => {
    await run(first, `app.openSettings('recordings'); return true;`);
    await wait(
      first,
      `return app.settings.isOpen &&
      document.getElementById('open-recordings').offsetWidth > 0;`,
    );
    await click(first, '#open-recordings');
    await wait(
      first,
      `return app.recordingsView.isOpen && !app.settings.isOpen &&
      app.layers.join() === 'recordings' && app.pops === 0 &&
      document.querySelectorAll('${ROW}').length >= 4;`,
    );
    await click(first, '#recordings-close');
    await wait(first, isClosed);
  });

  await t.test('settings replace the screen and back', async () => {
    await click(first, '#recordings-btn');
    await wait(first, 'return app.recordingsView.isOpen;');
    await run(first, `app.openSettings('profile'); return true;`);
    await wait(
      first,
      `return app.settings.isOpen && !app.recordingsView.isOpen &&
      app.layers.join() === 'settings' && app.pops === 0;`,
    );
    await click(first, '#recordings-btn');
    await wait(
      first,
      `return app.recordingsView.isOpen && !app.settings.isOpen &&
      app.layers.join() === 'recordings' && app.pops === 0;`,
    );
    await run(first, `app.selectChat(app.chat); return true;`);
    await wait(first, isClosed);
  });

  await t.test('a solo capture colors the collections entry', async () => {
    const button = `document.getElementById('recordings-btn')
      .classList.contains('recording')`;
    const color = `return ${button};`;
    assert.equal(await run(first, color), false);
    await run(first, `app.openCapture(''); return true;`);
    await wait(
      first,
      `return app.capture.media.micTrack?.readyState === 'live';`,
    );
    await click(first, `${PANEL} [data-action="record"]`);
    await wait(first, `return app.capture.recorder?.state === 'recording';`);
    await wait(first, color);
    await click(first, `${PANEL} [data-action="record"]`);
    await wait(first, `return app.capture.isActive === false;`);
    await wait(first, `return !${button};`);
    await click(first, '#panel-close-btn');
    await wait(first, `return app.panel === '' && app.capture === null;`);
  });

  await t.test('in a call the entry collapses the call', async () => {
    await run(first, `await app.startCall(app.chat); return true;`);
    await click(first, '#prejoin [data-action=join]');
    await wait(
      first,
      `return app.callStage?.mode === 'call' &&
      app.callStage.media.cameraTrack?.readyState === 'live';`,
    );
    await click(first, `${CONTROL} [data-action=more]`);
    await click(first, `${MENU} [data-action=recordings]`);
    await wait(
      first,
      `return app.callStage.mode === 'mini' && app.recordingsView.isOpen &&
      document.querySelectorAll('${ROW}').length >= 4;`,
    );
    const button = await run(
      first,
      `const button = document.getElementById('recordings-capture');
      return [button.disabled, button.title];`,
    );
    assert.deepEqual(button, [true, 'Use the record control in your call']);
    await press(first, 'Escape');
    await wait(first, `return !app.recordingsView.isOpen && app.pops === 0;`);
    await run(first, `await app.closeCall(); return true;`);
    await wait(first, `return app.callStage?.mode !== 'mini';`);
  });

  await t.test('on a phone Back closes the screen', async () => {
    const phone = await open(true);
    await click(phone, '#menu-btn');
    await wait(phone, `return app.layers.includes('sidebar');`);
    await click(phone, '#recordings-btn');
    await wait(
      phone,
      `return app.recordingsView.isOpen && app.pops === 0 &&
      app.layers.join() === 'recordings' &&
      document.querySelectorAll('${ROW}').length >= 4;`,
    );
    const columns = await run(
      phone,
      `return getComputedStyle(document.querySelector('.recordings-list'))
        .gridTemplateColumns.split(' ').length;`,
    );
    assert.equal(columns, 1);
    await run(
      phone,
      `const row = document.querySelector('${ROW}[data-id=first]');
      const box = row.getBoundingClientRect();
      const init = { pointerType: 'touch', bubbles: true, isPrimary: true,
        clientX: box.x + 40, clientY: box.y + 20 };
      row.querySelector('.recording-title').dispatchEvent(
        new PointerEvent('pointerdown', init));
      return true;`,
    );
    await wait(
      phone,
      `const menu = document.querySelector('.recording-menu');
      return !menu.classList.contains('hidden') &&
        menu.classList.contains('sheet') && app.layers.includes('menu');`,
    );
    await run(
      phone,
      `document.dispatchEvent(new PointerEvent('pointerup',
        { pointerType: 'touch', bubbles: true }));
      return true;`,
    );
    await run(phone, `app.recordings.menu.dismiss('escape'); return true;`);
    await wait(phone, `return !app.layers.includes('menu') && app.pops === 0;`);
    await run(
      phone,
      `await new Promise((r) => setTimeout(r, 500)); return true;`,
    );
    await click(phone, '#recordings-capture');
    await wait(
      phone,
      `return app.panel === 'capture' &&
      app.layers.join() === 'recordings,panel';`,
    );
    await run(phone, 'history.back(); return true;');
    await wait(
      phone,
      `return app.panel === '' && app.recordingsView.isOpen &&
      app.layers.join() === 'recordings';`,
    );
    await run(phone, 'history.back(); return true;');
    await wait(
      phone,
      `return !app.recordingsView.isOpen &&
      app.layers.length === 0;`,
    );
  });

  await t.test('the selected group can be attached or deleted', async () => {
    await browser.request('Page.bringToFront', {}, first);
    const openLibrary = async () => {
      await click(first, '#recordings-btn');
      await wait(
        first,
        `return !!document.querySelector(
        '${ROW}[data-id=second]');`,
      );
    };
    const selectGroup = () =>
      run(
        first,
        `
      const title = (id) => document.querySelector(
        '${ROW}[data-id=' + id + '] .recording-title');
      title('second').click();
      title('first').dispatchEvent(new MouseEvent('click', {
        ctrlKey: true, bubbles: true, cancelable: true,
      }));
      return app.recordings.view.selection;
    `,
      );
    await openLibrary();
    assert.deepEqual(await selectGroup(), ['first', 'second']);
    await run(first, 'await app.recordings.refresh();');
    const summary = await run(
      first,
      `return document.querySelector(
        '.recordings-selection-summary').textContent;`,
    );
    assert.equal(
      summary.replace(/[\u2068\u2069]/g, ''),
      `2 selected · ${Math.round((size * 2) / 1024)} KB`,
    );
    await click(first, '.settings-header [data-selection="attach"]');
    await wait(
      first,
      `
      return !app.recordingsView.isOpen && app.pendingOf(app.chat).length === 2;
    `,
    );
    assert.deepEqual(
      await run(
        first,
        'return app.pendingOf(app.chat).map(({ name }) => name);',
      ),
      ['Team sync.webm', 'Interview with a long recording title.webm'],
    );
    await openLibrary();
    await selectGroup();
    await click(first, '.settings-header [data-selection="delete"]');
    await wait(
      first,
      `return document.querySelector('.confirm-title')
      ?.textContent.replace(/[\\u2068\\u2069]/g, '')
      .includes('2 selected recordings');`,
    );
    await click(first, '.confirm-cancel');
    await wait(first, 'return !app.recordings.isChanging;');
    assert.deepEqual(
      await run(first, 'return app.recordings.view.selection;'),
      ['first', 'second'],
    );
    await click(first, '.settings-header [data-selection="delete"]');
    await wait(first, visible('.confirm-action'));
    await click(first, '.confirm-action');
    await wait(
      first,
      `return !app.recordings.isChanging &&
      !document.querySelector('${ROW}[data-id=first]') &&
      !document.querySelector('${ROW}[data-id=second]') &&
      !!document.querySelector('${ROW}[data-id=third]');`,
    );
  });

  assert.deepEqual(browser.errors, []);
});
