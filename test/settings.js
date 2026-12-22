'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { HOVER_SETTINGS, chatScript } = require('./fixtures/chat-tab.js');
const { foundChat } = require('./fixtures/chat-found.js');

const {
  ORIGIN,
  MEDIA_FLAGS,
  launch,
  startCallServer,
  READY_SW: READY,
} = harness;

const SECTIONS = [
  'profile',
  'appearance',
  'notifications',
  'media',
  'network',
  'periods',
  'recordings',
  'streaming',
  'storage',
  'conflicts',
  'security',
  'shortcuts',
  'about',
];

const CHOOSE_PHOTO = `
  const canvas = document.createElement('canvas');
  canvas.width = 240;
  canvas.height = 160;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#369';
  ctx.fillRect(0, 0, 240, 160);
  const photo = await new Promise((resolve) => canvas.toBlob(resolve));
  const data = new DataTransfer();
  data.items.add(new File([photo], 'photo.png', { type: 'image/png' }));
  const input = document.getElementById('profile-photo-input');
  input.files = data.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
`;

const SEED_RECORDINGS = `
  const { RecordingWriter } = await import('/recorder.js');
  const writer = new RecordingWriter();
  const variants = [
    ['first', 'done', 'Team sync'],
    ['second', 'done', 'Interview'],
    ['third', 'interrupted', 'Cut short'],
  ];
  for (const [id, state, title] of variants) {
    await writer.open(id, {
      title, chatName: app.chatName(), started: Date.now(),
      extension: 'webm', mime: 'video/webm', imported: true,
    });
    await writer.write(id, new Uint8Array(300000), 61000);
    if (state === 'done') await writer.close(id, 61000);
    else await writer.abort(id, 61000);
  }
  return true;
`;

const visible = (selector) => `
  const element = document.querySelector(${JSON.stringify(selector)});
  return element !== null && element.offsetWidth > 0 &&
    element.offsetHeight > 0;
`;

const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');

test('profile photo waits for the local identity', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, [`--blink-settings=${HOVER_SETTINGS}`]);
  const pauseIdentity = `
    const send = MessagePort.prototype.postMessage;
    const pending = [];
    const method = '"method":"identity/identity"';
    MessagePort.prototype.postMessage = function (data, ...rest) {
      if (typeof data === 'string' && data.includes(method)) {
        pending.push(() => send.call(this, data, ...rest));
        return;
      }
      send.call(this, data, ...rest);
    };
    window.hasPendingIdentity = () => pending.length > 0;
    window.releaseIdentity = () => {
      MessagePort.prototype.postMessage = send;
      for (const post of pending) post();
    };
  `;
  const { sessionId } = await harness.openAt(
    browser,
    `${ORIGIN}/?settings=profile`,
    pauseIdentity,
  );
  const wait = (body) => harness.wait(browser, sessionId, body, 30000);
  const run = (body) => harness.run(browser, sessionId, body);
  const choose = `document.querySelector('#profile-photo-choose')`;
  await wait(`return window.hasPendingIdentity() && !app.deviceId &&
    app.settings.isOpen && app.settings.section === 'profile';`);
  assert.equal(await run(`return ${choose}.disabled;`), true);
  await run('window.releaseIdentity();');
  await wait(`return !${choose}.disabled && Boolean(app.deviceId);`);
  const profile = await run(`
    const avatar = document.getElementById('profile-preview');
    const { x, y, width, height, bottom } = avatar.getBoundingClientRect();
    const actions = document.querySelectorAll('.profile-photo-actions button');
    const edit = actions[0].getBoundingClientRect();
    const person = document.getElementById('person-id');
    const title = document.querySelector(
      '.profile-card [data-setting="title"]');
    navigator.clipboard.writeText = async (value) => { window.copied = value; };
    document.getElementById('person-copy').click();
    return {
      center: { x: x + width / 2, y: y + height / 2 },
      editCenter: { x: edit.x + edit.width / 2, y: edit.y + edit.height / 2 },
      size: [width, height],
      label: person.closest('.row').querySelector('.row-label').textContent,
      fullId: person.textContent === app.userId,
      overflow: getComputedStyle(person).textOverflow,
      actions: [...actions].map((button) => {
        const rect = button.getBoundingClientRect();
        const overlaps = rect.top < bottom && rect.bottom > bottom;
        return [rect.width, rect.height, overlaps];
      }),
      copied: window.copied === app.userId,
      title: title.closest('.row').querySelector('.row-label').textContent,
      helper: Boolean(document.querySelector('#device-id')
        .closest('.row').querySelector('.row-note')),
    };
  `);
  const { center, editCenter, ...fields } = profile;
  assert.deepEqual(fields, {
    size: [96, 96],
    label: 'Person ID',
    fullId: true,
    overflow: 'ellipsis',
    actions: [
      [22, 22, true],
      [22, 22, true],
    ],
    copied: true,
    title: 'Title',
    helper: false,
  });
  const opacity = `getComputedStyle(document
    .querySelector('.profile-photo-actions')).opacity`;
  const move = (position) =>
    browser.request(
      'Input.dispatchMouseEvent',
      { type: 'mouseMoved', ...position },
      sessionId,
    );
  await move({ x: 0, y: 0 });
  await wait(`return ${opacity} === '0';`);
  await move(center);
  assert.equal(await run(`return ${opacity};`), '1');
  const fill = `getComputedStyle(${choose}).backgroundColor`;
  assert.equal(await run(`return ${fill};`), 'rgba(0, 0, 0, 0)');
  await move(editCenter);
  assert.match(await run(`return ${fill};`), /^rgb\(/);
  await move({ x: 0, y: 0 });
  await run(`${choose}.focus();`);
  assert.equal(await run(`return ${opacity};`), '1');
  await run(`${choose}.blur();`);
  await browser.request(
    'Emulation.setTouchEmulationEnabled',
    { enabled: true },
    sessionId,
  );
  assert.equal(await run(`return ${opacity};`), '1');
  await browser.request(
    'Emulation.setTouchEmulationEnabled',
    { enabled: false },
    sessionId,
  );
  await run(CHOOSE_PHOTO);
  await wait(`return document.querySelector('#profile-photo-status')
    .textContent === '' && document.querySelector(
    '#profile-preview img')?.naturalWidth === 128;`);
});

test('storage breakdown measures files and pending transfers', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { sessionId } = await harness.openAs(t, browser, 'alex');
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body, 30000);
  await wait(READY);
  const usage = await run(`
    navigator.storage.estimate = async () => ({
      usage: 3.8 * 1024 ** 3, quota: 13.8 * 1024 ** 3,
    });
    const { RecordingWriter } = await import('/recorder.js');
    const writer = new RecordingWriter();
    const record = async (id, size) => {
      await writer.open(id, {
        id, title: 'Usage', chat: app.chat, chatName: app.chatName(),
        call: '',
        started: Date.now(), mime: 'video/mp4', extension: 'mp4',
        options: {}, people: [],
      });
      await writer.write(id, new Uint8Array(size), 1000);
    };
    await record('usage-saved', 2097152);
    await writer.close('usage-saved', 1000);
    await record('usage-pending', 1048576);
    const usage = await app.api.chat.storageDetails({ id: 'breakdown' });
    app.openSettings('storage');
    return usage;
  `);
  await wait(`return document.querySelector('.usage-details dt') !== null;`);
  const rows = await run(`
    const labels = document.querySelectorAll('.usage-details dt');
    return Object.fromEntries([...labels].map((label) => [
      label.textContent,
      label.nextElementSibling.textContent,
    ]));
  `);
  assert.equal(rows['Saved files and media'], '2.0 MB');
  assert.equal(rows['Temporary files'], '1.0 MB');
  const history = await run(`
    const page = app.settings.storage;
    const status = { complete: 1, total: 3, problem: 'space' };
    page.showHistory(status);
    const text = page.historyRow.textContent;
    const before = page.retryHistory.hidden;
    const calls = [];
    const read = app.readHistory;
    app.readHistory = (retry) => calls.push(retry);
    page.retryHistory.click();
    app.readHistory = read;
    page.showHistory({ ...status, problem: 'rewritten' });
    const warning = page.historyRow.textContent;
    const after = page.retryHistory.hidden;
    page.showHistory({ complete: 0, total: 0, problem: '' });
    return { text, before, calls, warning, after };
  `);
  assert.match(plain(history.text), /1 of 3 direct chats complete/);
  assert.match(history.text, /Free some space/);
  assert.equal(history.before, false);
  assert.deepEqual(history.calls, [true]);
  assert.match(history.warning, /node changed/);
  assert.equal(history.after, true);
  const layout = await run(`
    const details = document.querySelector('.usage-details');
    const usage = details.closest('.usage');
    const legend = details.querySelector('dl');
    const columns = () => getComputedStyle(legend)
      .gridTemplateColumns.split(' ').length;
    const divider = () => getComputedStyle(legend, '::after').content;
    const wide = columns();
    const wideDivider = divider();
    const bars = [...usage.querySelectorAll('.usage-bar span')];
    const colored = [...legend.children].every((entry, index) => {
      const dot = getComputedStyle(entry.firstElementChild, '::before');
      const fill = getComputedStyle(bars[index]).backgroundColor;
      return dot.backgroundColor === fill;
    });
    usage.style.width = '320px';
    const narrow = columns();
    const narrowDivider = divider();
    usage.style.width = '';
    return {
      wide, narrow, colored, wideDivider, narrowDivider,
      title: details.querySelector('h4')?.textContent ?? '',
      measured: usage.querySelector('.usage-text').textContent,
      available: usage.querySelector('.usage-available').textContent,
      aligned: getComputedStyle(legend.querySelector('dd')).textAlign,
      duplicates: Boolean(usage.querySelector('.usage-parts')),
    };
  `);
  const { measured, available, ...shown } = layout;
  const total = usage.reduce((sum, row) => sum + (row.bytes ?? 0), 0);
  const estimate = usage.some((row) => row.estimated || row.bytes === null);
  const size = (total / 1024 ** 2).toFixed(1);
  assert.equal(
    plain(measured),
    `Local files · ${estimate ? 'about ' : ''}${size} MB`,
  );
  assert.deepEqual(shown, {
    wide: 2,
    narrow: 1,
    colored: true,
    wideDivider: 'none',
    narrowDivider: 'none',
    title: '',
    aligned: 'end',
    duplicates: false,
  });
  assert.equal(plain(available), '10.0 GB available (estimate)');
});

test('settings screen', { timeout: 360000 }, async (t) => {
  await startCallServer(t);
  const general = await harness.general();
  const browser = await launch(t, MEDIA_FLAGS);

  const { sessionId: first, browserContextId } = await harness.openAs(
    t,
    browser,
    '',
  );
  const open = async (url = `${ORIGIN}/`, phone = false) => {
    const { sessionId } = await harness.openTab(browser, browserContextId);
    await browser.request('Page.bringToFront', {}, sessionId);
    if (phone) {
      await browser.request(
        'Emulation.setDeviceMetricsOverride',
        { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
        sessionId,
      );
    }
    await browser.request('Page.navigate', { url }, sessionId);
    await harness.wait(browser, sessionId, READY, 30000);
    await harness.acceptPerson(browser, sessionId);
    return sessionId;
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
  const pressReal = async (session, key, code, windowsVirtualKeyCode) => {
    for (const type of ['keyDown', 'keyUp']) {
      const event = { type, key, code, windowsVirtualKeyCode };
      await browser.request('Input.dispatchKeyEvent', event, session);
    }
  };

  await browser.request(
    'Emulation.setDeviceMetricsOverride',
    { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false },
    first,
  );
  const step = (name, body) =>
    t.test(name, async () => {
      await browser.request('Page.bringToFront', {}, first);
      await body();
    });

  await step('the profile row is display only and shows the nick', async () => {
    assert.equal(await run(first, visible('#profile-main')), true);
    assert.equal(
      await run(
        first,
        `return document.getElementById('profile-nick')
        .textContent;`,
      ),
      'set your nick',
    );
    const row = await run(
      first,
      `const main = document.getElementById('profile-main');
      const dot = document.getElementById('profile-dot');
      return {
        buttons: main.querySelectorAll('button, a, [role=button]').length,
        tag: main.tagName,
        titled: main.title !== '',
        label: dot.getAttribute('aria-label') === main.title,
        recordings: document.getElementById('recordings-btn')
          .dataset.collection,
        settings: document.getElementById('settings-btn').tagName,
      };`,
    );
    assert.deepEqual(row, {
      buttons: 0,
      tag: 'BUTTON',
      titled: true,
      label: true,
      recordings: 'recordings',
      settings: 'BUTTON',
    });
    for (const id of ['profile-main', 'profile-avatar', 'profile-nick']) {
      await click(first, `#${id}`);
    }
    await click(first, '#profile-dot');
    await wait(
      first,
      `return app.settings.isOpen && app.settings.section === 'profile';`,
    );
    await wait(
      first,
      `return app.settings.isOpen && app.settings.section ===
      'profile' && document.getElementById('username-input').offsetWidth > 0;`,
    );
    const second = await open();
    await run(
      first,
      `const input = document.getElementById('username-input');
      input.value = 'alex';
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.blur();
      return true;`,
    );
    await wait(
      first,
      `return document.getElementById('profile-nick').textContent === '@alex'
        && document.getElementById('profile-avatar').textContent === 'AL';`,
    );
    await wait(
      first,
      `return document.querySelector('[data-page=profile] .saved')
        .textContent === 'saved';`,
    );
    await wait(
      second,
      `return document.getElementById('profile-nick').textContent === '@alex';`,
      20000,
    );
    await run(first, 'app.closeSettings(); return true;');
  });

  await step('profile photos persist and sync to contacts', async () => {
    const { sessionId: peer } = await harness.openAs(t, browser, 'bob');
    const pair = await harness.establishDirect(browser, peer, first);
    await wait(first, `return Boolean(app.scopeOf('${pair}'));`);
    const personId = await run(first, 'return app.userId;');
    const selector = `.contact-item[data-peer="${personId}"] img`;
    await run(first, `app.openSettings('profile');`);
    await run(first, CHOOSE_PHOTO);
    await wait(
      first,
      `
      const photo = document.querySelector('#profile-preview img');
      return photo?.naturalWidth === 128 && photo.naturalHeight === 128 &&
        photo.src === document.querySelector('#profile-avatar img')?.src;
    `,
    );
    const [avatar, url] = await run(
      first,
      `
      const { items } = await app.api.personal.query({
        entity: 'profile', target: 'profile:main',
      });
      return [items[0].value.avatar.blob, app.ownProfile.photo];`,
    );
    assert.match(avatar, /^[0-9a-f]{64}$/);
    assert.ok(url.includes(avatar));
    const readPhoto = `const response = await fetch(${JSON.stringify(url)});
      return response.status;`;
    assert.equal(await run(first, readPhoto), 200);
    assert.equal(await run(peer, readPhoto), 404);
    const share = (text) =>
      run(
        first,
        chatScript(`
      return chatSend('${pair}', ${JSON.stringify(text)});`),
      );
    await share('with a photo');
    const otherTab = await open();
    await wait(
      otherTab,
      `
      const photo = document.querySelector('#profile-avatar img');
      return photo?.naturalWidth === 128;
    `,
    );
    await wait(
      peer,
      `
      return document.querySelector(${JSON.stringify(selector)})?.naturalWidth
        === 128;
    `,
    );
    await click(first, '#profile-photo-remove');
    for (const session of [first, otherTab]) {
      await wait(
        session,
        `
        return document.getElementById('profile-avatar').textContent === 'AL';
      `,
      );
    }
    await wait(
      first,
      `const query = { entity: 'profile', target: 'profile:main' };
      const { items } = await app.api.personal.query(query);
      return items[0].value.avatar === '';`,
    );
    await share('without a photo');
    await browser.request('Page.bringToFront', {}, peer);
    await wait(
      peer,
      `const chat = app.scopeOf('${pair}');
      const authors = ['${personId}'];
      const { items } = await app.api.chat.profiles({ chat, authors });
      return items[0]?.picture === null;`,
    );
    await wait(
      peer,
      `return !document.querySelector(${JSON.stringify(selector)});`,
    );
    await browser.request('Page.close', {}, peer);
    await browser.request('Page.close', {}, otherTab);
    await run(first, 'app.closeSettings();');
  });

  await step('every section opens from the list', async () => {
    await click(first, '#settings-btn');
    await wait(first, 'return app.settings.isOpen;');
    for (const id of SECTIONS) {
      await click(first, `.settings-list [data-section="${id}"]`);
      const shown = await run(
        first,
        `const page = document.querySelector('[data-page="${id}"]');
        const current = document.querySelector('[aria-current=page]');
        return !page.hidden && page.offsetHeight > 0 &&
          current.dataset.section === '${id}';`,
      );
      assert.equal(shown, true, id);
    }
    await run(first, 'app.closeSettings(); return true;');
  });

  await step('settings stay beside the other sidebar lists', async () => {
    await click(first, '#settings-btn');
    await wait(first, 'return app.settings.isOpen;');
    await click(first, '.settings-list [data-section="profile"]');
    assert.equal(await run(first, visible('#sidebar .settings-list')), true);
    const lists = ['contact-list', 'feed-list', 'chat-list', 'collection-list'];
    for (const id of lists) {
      const shown = await run(
        first,
        `const list = document.getElementById('${id}');
        const section = list.closest('.section');
        return list.checkVisibility() && section.offsetHeight > 0 &&
          section.offsetWidth > 0;`,
      );
      assert.equal(shown, true, id);
    }
    assert.equal(await run(first, visible('#sidebar .brand')), true);
    assert.equal(
      await run(
        first,
        `return document.querySelector('.brand').innerText
        .replace(/\\s+/g, ' ').trim();`,
      ),
      'xxii.chat',
    );
    assert.equal(
      await run(first, visible('.settings-view .settings-list')),
      false,
    );
    assert.equal(
      await run(
        first,
        `return document.querySelectorAll('.settings-list').length;`,
      ),
      1,
    );
    assert.equal(await run(first, visible('#settings-exit')), false);
    const layout = await run(
      first,
      `const rect = (selector) => document.querySelector(selector)
        .getBoundingClientRect();
      const button = document.getElementById('settings-btn');
      return {
        gap: Math.abs(rect('.settings-content').left - rect('#sidebar').right),
        zones: [rect('#sidebar').width, rect('.settings-view').width],
        row: rect('.profile-row').bottom === innerHeight,
        title: document.getElementById('settings-section-name').textContent,
        name: [...document.querySelectorAll('.settings-view .settings-title')]
          .map((node) => node.textContent.trim()).join(),
        close: document.getElementById('settings-close').offsetWidth > 0,
        menu: document.getElementById('settings-menu').offsetWidth > 0,
        active: button.classList.contains('active'),
        pressed: button.getAttribute('aria-pressed'),
      };`,
    );
    assert.equal(layout.gap < 30, true, 'no middle column');
    assert.equal(layout.zones[0], 288);
    assert.equal(layout.row, true);
    assert.equal(layout.title, 'Profile');
    assert.equal(layout.name, 'Settings / Profile');
    assert.equal(layout.close, true);
    assert.equal(layout.menu, true);
    assert.equal(layout.active, true);
    assert.equal(layout.pressed, 'true');
    await click(first, '#brand-home');
    await wait(
      first,
      `return !app.settings.isOpen && app.layers.length === 0 &&
      app.pops === 0;`,
    );
    assert.equal(await run(first, visible('#chat-list')), true);
    assert.equal(await run(first, visible('#sidebar .settings-list')), true);
    assert.equal(
      await run(
        first,
        `const button = document.getElementById('settings-btn');
        return button.classList.contains('active') ||
          button.getAttribute('aria-pressed') !== 'false';`,
      ),
      false,
    );
  });

  await step('a hidden sidebar shows while settings are open', async () => {
    await run(first, 'app.toggleSidebar(); return true;');
    assert.equal(await run(first, visible('#sidebar')), false);
    await click(first, '#settings-btn');
    await wait(first, 'return app.settings.isOpen;');
    assert.equal(await run(first, visible('#sidebar .settings-list')), true);
    assert.equal(await run(first, visible('#settings-view')), true);
    assert.equal(
      await run(
        first,
        `return document.querySelector('.settings-view')
        .getBoundingClientRect().left;`,
      ),
      288,
    );
    await click(first, '#brand-home');
    await wait(first, 'return !app.settings.isOpen && app.pops === 0;');
    assert.equal(await run(first, visible('#sidebar')), true);
    assert.equal(
      await run(first, `return app.app.classList.contains('sidebar-hidden');`),
      false,
    );
  });

  await step('opening a chat with Ctrl+K closes settings', async () => {
    const second = await foundChat(browser, first, { name: 'second' });
    await run(first, `app.selectChat('${general}'); return true;`);
    await click(first, '#settings-btn');
    await wait(first, 'return app.settings.isOpen;');
    await press(first, 'k', 'ctrlKey: true');
    await wait(first, 'return app.switcher.isOpen;');
    await run(
      first,
      `const input = document.querySelector('#switcher input');
      input.value = 'second';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Enter', bubbles: true }));
      return true;`,
    );
    await wait(
      first,
      `return app.chat === ${JSON.stringify(second)} && !app.settings.isOpen
      && app.pops === 0 && app.layers.length === 0;`,
    );
    assert.equal(await run(first, visible('#chat-list')), true);
    assert.equal(await run(first, visible('#sidebar .settings-list')), true);
    assert.equal(await run(first, visible('#chat-view')), true);
    await run(first, `app.selectChat('${general}'); return true;`);
  });

  await step('a deep link opens the section and is replaced', async () => {
    const network = await open(`${ORIGIN}/?settings=network`);
    await wait(network, `return app.settings.section === 'network';`);
    assert.equal(
      await run(
        network,
        `return [location.search, app.settings.isOpen,
        document.getElementById('ice-url').offsetWidth > 0];`,
      ).then(String),
      ['', true, true].join(),
    );
    const unknown = await open(`${ORIGIN}/?settings=nothing`);
    await wait(unknown, `return app.settings.section === 'profile';`);
    assert.equal(
      await run(unknown, `return app.settings.isOpen && !location.search;`),
      true,
    );
  });

  await step(
    'network form emits its fields across the host boundary',
    async () => {
      const result = await run(
        first,
        `
      const root = document.createElement('div');
      const page = document.createElement('xxii-settings-network');
      root.hidden = true;
      root.append(page);
      document.body.append(root);
      const form = page.querySelector('#ice-form');
      const input = form.querySelector('#ice-url');
      input.value = ' turn:example.test ';
      const actions = [];
      root.addEventListener('xxii-network-add', (event) => {
        actions.push([event.detail.url, event.composed]);
        event.preventDefault();
      });
      page.remove();
      root.append(page);
      form.querySelector('#ice-add').click();
      const preserved = input.value;
      root.remove();
      return { actions, preserved };
    `,
      );
      assert.deepEqual(result, {
        actions: [['turn:example.test', true]],
        preserved: ' turn:example.test ',
      });
      await run(first, `app.openSettings('network');`);
      const layout = await run(
        first,
        `
        const forms = document.querySelectorAll('xxii-settings-network form');
        const center = (element) => {
          const { top, height } = element.getBoundingClientRect();
          return top + height / 2;
        };
        return [...forms].map((form) => {
          const input = [...form.querySelectorAll('input')].at(-1);
          const button = form.querySelector('button');
          const { minHeight, paddingInline } = getComputedStyle(button);
          const panel = input.closest('.network-panel');
          const anchor = form.id === 'ice-form'
            ? form.querySelector('h3') : input;
          const painted = getComputedStyle(panel)
            .backgroundColor.startsWith('rgb(');
          return [form.id, Math.abs(center(anchor) - center(button)) < 1,
            minHeight, paddingInline, painted];
        });
      `,
      );
      assert.deepEqual(layout, [
        ['node-form', true, '28px', '10px', true],
        ['ice-form', true, '28px', '10px', true],
      ]);
      await run(first, 'app.closeSettings();');
    },
  );

  await step('Esc closes the screen and keeps the chat and draft', async () => {
    await run(
      first,
      `const input = document.getElementById('message-input');
      input.value = 'half written';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return true;`,
    );
    await click(first, '#settings-btn');
    await wait(first, 'return app.settings.isOpen;');
    assert.equal(await run(first, visible('#chat-view')), false);
    await press(first, 'Escape');
    await wait(
      first,
      `return !app.settings.isOpen && app.layers.length === 0 &&
        app.pops === 0 &&
        document.getElementById('message-input').value === 'half written'
        && document.getElementById('chat-view').offsetWidth > 0;`,
    );
    assert.equal(await run(first, 'return app.chat;'), general);
  });

  await step('Ctrl+K command opens Settings', async () => {
    await press(first, 'k', 'ctrlKey: true');
    await wait(first, 'return app.switcher.isOpen;');
    await run(
      first,
      `const input = document.querySelector('#switcher input');
      input.value = 'settings';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Enter', bubbles: true }));
      return true;`,
    );
    await wait(first, `return app.settings.isOpen && !app.switcher.isOpen;`);
    await press(first, ',', 'ctrlKey: true');
    await press(first, 'Escape');
    await wait(first, 'return !app.settings.isOpen && app.pops === 0;');
    await press(first, ',', 'ctrlKey: true');
    await wait(first, 'return app.settings.isOpen;');
    await run(first, 'app.closeSettings(); return true;');
    await wait(first, 'return !app.settings.isOpen && app.pops === 0;');
  });

  await step(
    'Audio and video asks for access, then shows a meter',
    async () => {
      await run(
        first,
        `const devices = navigator.mediaDevices;
      const original = devices.getUserMedia.bind(devices);
      const list = devices.enumerateDevices.bind(devices);
      window.opened = [];
      window.calls = 0;
      window.hideNames = true;
      devices.getUserMedia = async (constraints) => {
        window.calls++;
        const stream = await original(constraints);
        window.opened.push(...stream.getTracks());
        window.hideNames = false;
        return stream;
      };
      devices.enumerateDevices = async () => {
        const items = await list();
        if (!window.hideNames) return items;
        return items.map(({ kind }) => ({ kind, deviceId: '', label: '' }));
      };
      app.openSettings('media');
      return true;`,
      );
      await wait(
        first,
        `const select = document.querySelector('[data-device=mic]');
      return select.disabled && select.options.length === 1 &&
        select.options[0].textContent ===
        'Allow camera and microphone to see device names' &&
        document.querySelector('[data-device=camera]').disabled;`,
      );
      assert.equal(
        await run(
          first,
          `const allow = document.querySelectorAll('.allow-devices');
        return [allow.length, allow[0].hidden, allow[1].hidden,
          window.calls, app.preferences.preview.isOn];`,
        ).then(String),
        '2,false,false,0,false',
      );
      await run(first, 'await new Promise((r) => setTimeout(r, 500));');
      assert.equal(await run(first, 'return window.calls;'), 0);
      await click(first, '.allow-devices');
      await wait(
        first,
        `const select = document.querySelector('[data-device=mic]');
      return !select.disabled && select.options.length > 1 &&
        document.querySelector('.allow-devices').hidden;`,
      );
      await wait(first, 'return app.preferences.preview.isOn;');
      const audio = await run(
        first,
        `
        const media = document.querySelector('xxii-settings-media');
        const mic = media.querySelector('[data-device="mic"]');
        const meter = mic.nextElementSibling;
        const center = (node) => {
          const rect = node.getBoundingClientRect();
          return rect.y + rect.height / 2;
        };
        const inline = (a, b) => Math.abs(center(a) - center(b)) < 1;
        media.style.width = '320px';
        const languages = [...media.querySelectorAll('[data-language]')];
        const layout = {
          mic: [meter.getAttribute('role'), meter.offsetWidth,
            meter.textContent, inline(mic, meter),
            mic.closest('.row').querySelector('.row-label').textContent],
          languages: languages.map((select) => {
            const row = select.closest('.row');
            const label = row.querySelector('.row-label');
            const text = document.createRange();
            text.selectNodeContents(label);
            return [label.textContent, text.getClientRects().length,
              inline(label, select), Boolean(row.querySelector('.row-note'))];
          }),
        };
        media.style.width = '';
        return layout;
      `,
      );
      assert.deepEqual(audio, {
        mic: ['meter', 96, '', true, 'Microphone'],
        languages: [
          ['Read aloud language', 1, true, false],
          ['Speech to text language', 1, true, false],
        ],
      });
      assert.deepEqual(
        await run(
          first,
          `
          return ['.device-preview', '.settings-meter'].map((selector) =>
            getComputedStyle(document.querySelector(selector)).borderRadius);
        `,
        ),
        ['10px', '4px'],
      );
      await wait(
        first,
        `const bar = document.querySelector('.settings-meter .level-bar');
      return parseFloat(bar.style.width) > 0;`,
        30000,
      );
      await wait(
        first,
        `const video = document.querySelector('.device-preview');
      return video.srcObject?.getVideoTracks()[0]?.readyState === 'live' &&
        video.videoWidth > 0 && video.classList.contains('mirrored') &&
        video.offsetWidth > 0;`,
      );
      assert.equal(
        await run(
          first,
          `const video = document.querySelector('.device-preview');
          const buttons = video.closest('.row').querySelectorAll('button');
          return [...buttons].some((button) => button.offsetWidth > 0);`,
        ),
        false,
      );
      const kinds = await run(
        first,
        `return window.opened.filter((track) => track.readyState === 'live')
        .map((track) => track.kind).sort().join();`,
      );
      assert.equal(kinds, 'audio,video');
      await run(first, 'app.closeSettings(); return true;');
      await wait(
        first,
        `return window.opened.every((track) => track.readyState === 'ended') &&
        !app.preferences.preview.isOn;`,
      );
      await run(first, `app.openSettings('media'); return true;`);
      await wait(first, 'return app.preferences.preview.isOn;');
      await click(first, '.settings-list [data-section="network"]');
      await wait(
        first,
        `return !app.preferences.preview.isOn && window.opened.every(
        (track) => track.readyState === 'ended');`,
      );
      await run(first, 'app.closeSettings(); return true;');
    },
  );

  await step(
    'no preview in a call and tracks stop when it starts',
    async () => {
      await run(
        first,
        `app.openSettings('media');
      return true;`,
      );
      await wait(first, 'return app.preferences.preview.isOn;');
      await run(first, `await app.startCall(app.chat); return true;`);
      await wait(
        first,
        `return !app.settings.isOpen && !app.preferences.preview.isOn;`,
      );
      await click(first, '#prejoin [data-action=join]');
      await wait(first, `return app.callStage?.mode === 'call';`);
      await run(first, `app.openSettings('media'); return true;`);
      await wait(
        first,
        `return app.settings.isOpen && app.callStage.mode === 'mini' &&
        document.querySelector('[data-device=mic]').options.length > 1;`,
      );
      assert.equal(
        await run(first, 'return app.preferences.preview.isOn;'),
        false,
      );
      await run(
        first,
        `app.closeSettings(); await app.closeCall(); return true;`,
      );
      await wait(
        first,
        `return app.callStage?.mode !== 'mini' && !app.callSession;`,
      );
    },
  );

  await step('Audio and video lists devices and stores the mic', async () => {
    await run(
      first,
      `await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
      app.openSettings('media');
      return true;`,
    );
    await wait(
      first,
      `const select = document.querySelector('[data-device=mic]');
      return select.options.length > 1;`,
    );
    const chosen = await run(
      first,
      `const select = document.querySelector('[data-device=mic]');
      select.selectedIndex = select.options.length - 1;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return select.value;`,
    );
    assert.notEqual(chosen, '');
    await wait(
      first,
      `const { preferences } = await import('/preferences.js');
      return JSON.parse(preferences.getItem('xxii:devices')).mic ===
        ${JSON.stringify(chosen)};`,
    );
    const camera = await run(
      first,
      `return document.querySelector('[data-device=camera]').options.length;`,
    );
    assert.equal(camera > 1, true);
    await run(first, 'app.closeSettings(); return true;');
  });

  await step('About shows the version and the update dot', async () => {
    await wait(
      first,
      `
      const button = document.getElementById('profile-version');
      const version = 'v' + app.version;
      return button.checkVisibility() && button.textContent === version;
    `,
    );
    assert.equal(
      await run(
        first,
        `
      const actions = app.deviceActions;
      const request = actions.checkNow;
      let checked = false;
      actions.checkNow = async () => { checked = true; };
      document.getElementById('profile-version').click();
      actions.checkNow = request;
      return checked;
    `,
      ),
      true,
    );
    assert.equal(
      await run(
        first,
        `
        const get = (id) => document.getElementById(id);
        const rect = (id) => get(id).getBoundingClientRect();
        const version = rect('profile-version');
        const gear = rect('settings-btn');
        return version.top >= gear.bottom &&
          Math.abs(version.left + version.width / 2 -
            gear.left - gear.width / 2) < 1;
      `,
      ),
      true,
    );
    await run(first, `app.openSettings('about'); return true;`);
    const { version } = await run(first, 'return { version: app.version };');
    await wait(
      first,
      `return document.getElementById('version-text').textContent === 'v' +
        app.version;`,
    );
    assert.equal(version.length > 0, true);
    assert.equal(
      await run(
        first,
        `return document.getElementById('settings-dot').hidden;`,
      ),
      true,
    );
    await run(
      first,
      `app.nextVersion = '9.9.9';
      app.deviceActions.showVersion({ version: app.version, next: '9.9.9' });
      return true;`,
    );
    assert.equal(
      plain(
        await run(
          first,
          `return [document.getElementById('settings-dot').hidden,
          document.getElementById('version-state').textContent,
          document.getElementById('version-btn').textContent,
          document.getElementById('settings-btn')
            .getAttribute('aria-label'),
          document.getElementById('notification').textContent].join('|');`,
        ),
      ),
      'false|Version 9.9.9 is ready|restart now|Settings, update ready|' +
        'Version 9.9.9 is ready · restart',
    );
    assert.equal(
      await run(
        first,
        `
      const restart = app.restart;
      let started = false;
      app.restart = async () => { started = true; };
      const button = document.getElementById('profile-version');
      button.click();
      app.restart = restart;
      return started && button.textContent === 'v9.9.9 ↑' &&
        button.previousElementSibling.id === 'settings-btn';
    `,
      ),
      true,
    );
    await run(
      first,
      `document.getElementById('notification').textContent = '';
      app.deviceActions.showVersion({ version: app.version, next: '9.9.9' });
      return true;`,
    );
    assert.equal(
      await run(
        first,
        `return document.getElementById('notification')
        .textContent;`,
      ),
      '',
    );
    await run(
      first,
      `app.nextVersion = '';
      app.deviceActions.showVersion({ version: app.version, next: '' });
      return true;`,
    );
  });

  await step('Diagnostics shows a line logged after opening', async () => {
    await run(first, `app.openSettings('about'); return true;`);
    await run(first, `app.logger.log('settings-test-line'); return true;`);
    assert.equal(
      await run(
        first,
        `return document.getElementById('output').textContent
          .includes('settings-test-line');`,
      ),
      true,
    );
    await run(first, 'app.closeSettings(); return true;');
  });

  const choose = (session, name, value) =>
    run(
      session,
      `const input = document.querySelector(
        '[data-appearance="${name}"][value="${value}"]');
      input.click();
      return input.checked;`,
    );
  const attribute = (session, name) =>
    run(session, `return document.documentElement.dataset.${name};`);
  const sizeOf = (session, selector) =>
    run(
      session,
      `return getComputedStyle(document.querySelector(
        ${JSON.stringify(selector)})).fontSize;`,
    );
  const emulate = (session, value) =>
    browser.request(
      'Emulation.setEmulatedMedia',
      { features: [{ name: 'prefers-color-scheme', value }] },
      session,
    );

  await step('an appearance deep link supports radio arrow keys', async () => {
    const tab = await open(`${ORIGIN}/?settings=appearance`);
    await wait(tab, `return app.settings.section === 'appearance';`);
    const focused = await run(
      tab,
      `const input = document.querySelector(
        '[data-appearance=theme][value=dark]');
      input.focus();
      return input.checked && document.activeElement === input;`,
    );
    assert.equal(focused, true);
    await pressReal(tab, 'ArrowRight', 'ArrowRight', 39);
    const result = await run(
      tab,
      `const input = document.querySelector(
        '[data-appearance=theme][value=light]');
      return [input.checked, document.activeElement === input,
        document.documentElement.dataset.theme];`,
    );
    assert.deepEqual(result, [true, true, 'light']);
    await wait(
      first,
      `return document.documentElement.dataset.theme === 'light';`,
    );
    await choose(tab, 'theme', 'dark');
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'dark';`,
    );
  });

  await step('appearance emits once after reconnect', async () => {
    await run(first, `app.openSettings('appearance'); return true;`);
    const result = await run(
      first,
      `const page = document.querySelector('xxii-settings-appearance');
      const parent = page.parentNode;
      const next = page.nextSibling;
      const dark = page.querySelector('[data-appearance=theme][value=dark]');
      const light = page.querySelector('[data-appearance=theme][value=light]');
      const system = page.querySelector(
        '[data-appearance=theme][value=system]');
      const changes = [];
      const personal = app.api.personal;
      const mutate = personal.mutate;
      const saved = Promise.withResolvers();
      personal.mutate = (args) => {
        const result = mutate(args);
        const setting = args.target === 'app-settings:main';
        if (setting && args.fields?.theme === 'dark') {
          saved.resolve(result);
        }
        return result;
      };
      const onChange = (event) => changes.push(event.detail);
      page.addEventListener('xxii-appearance-change', onChange);
      try {
        const previous = [dark.checked, light.checked].join();
        page.remove();
        app.settings.appearance.set('theme', 'light');
        const inactive = [dark.checked, light.checked].join() === previous;
        system.click();
        parent.insertBefore(page, next);
        for (let i = 0; i < 3; i++) {
          page.remove();
          parent.insertBefore(page, next);
        }
        const restored = light.checked;
        const sameControl = page.querySelector(
          '[data-appearance=theme][value=dark]') === dark;
        dark.click();
        await saved.promise;
        return { inactive, restored, sameControl, changes,
          theme: document.documentElement.dataset.theme };
      } finally {
        personal.mutate = mutate;
        page.removeEventListener('xxii-appearance-change', onChange);
        if (!page.isConnected) parent.insertBefore(page, next);
      }`,
    );
    assert.deepEqual(result, {
      inactive: true,
      restored: true,
      sameControl: true,
      changes: [{ name: 'theme', value: 'dark' }],
      theme: 'dark',
    });
  });

  await step('light theme is set before the body is parsed', async () => {
    await run(first, `app.openSettings('appearance'); return true;`);
    assert.equal(await attribute(first, 'theme'), 'dark');
    assert.equal(await choose(first, 'theme', 'light'), true);
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'light';`,
    );
    assert.deepEqual(
      await run(
        first,
        `return [
          document.querySelector('meta[name=color-scheme]').content,
          document.querySelector('meta[name=theme-color]').content,
          getComputedStyle(document.documentElement).colorScheme,
          getComputedStyle(document.body).backgroundColor,
          app.settings.appearance.settings.theme,
        ];`,
      ),
      ['light', '#eef1f4', 'light', 'rgb(238, 241, 244)', 'light'],
    );
    await wait(
      first,
      `const query = { entity: 'app-settings', target: 'app-settings:main' };
      const saved = await app.api.personal.query(query).catch(() => null);
      if (saved?.items[0]?.value?.theme === 'light') return true;
      const { binding } = await app.api.localprefs.state();
      const { items } = await app.api.localprefs.page({
        binding, group: 'account',
      });
      const text = items.find(([key]) => key === 'xxii:settings')?.[1];
      return Boolean(text && JSON.parse(text).theme === 'light');`,
    );
    const source = `new MutationObserver((records, observer) => {
      if (!document.body) return;
      globalThis.__xxiiFirstTheme = document.documentElement.dataset.theme;
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });`;
    await browser.request('Page.enable', {}, first);
    const added = await browser.request(
      'Page.addScriptToEvaluateOnNewDocument',
      { source },
      first,
    );
    await browser.request('Page.reload', {}, first);
    await wait(
      first,
      `return typeof globalThis.__xxiiFirstTheme === 'string';`,
      30000,
    );
    await wait(first, READY, 30000);
    assert.equal(
      await run(first, `return globalThis.__xxiiFirstTheme;`),
      'light',
    );
    await browser.request(
      'Page.removeScriptToEvaluateOnNewDocument',
      { identifier: added.identifier },
      first,
    );
    await harness.openChat(browser, first, general);
    await run(
      first,
      `await app.personalReady;
      await app.personal.refresh('app-settings');
      app.openSettings('appearance'); return true;`,
    );
    await wait(
      first,
      `return document.querySelector(
        '[data-appearance=theme][value=light]').checked;`,
    );
    assert.equal(await attribute(first, 'theme'), 'light');
    await choose(first, 'theme', 'dark');
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'dark';`,
    );
  });

  await step('system follows prefers-color-scheme live', async () => {
    await run(first, `app.openSettings('appearance'); return true;`);
    await emulate(first, 'light');
    await choose(first, 'theme', 'system');
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'light';`,
    );
    assert.equal(
      await run(
        first,
        `return document.querySelector('meta[name=color-scheme]').content;`,
      ),
      'light',
    );
    await emulate(first, 'dark');
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'dark';`,
    );
    await emulate(first, 'light');
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'light';`,
    );
    await choose(first, 'theme', 'dark');
    await wait(
      first,
      `return document.documentElement.dataset.theme ===
      'dark';`,
    );
    await emulate(first, 'light');
    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });
    assert.equal(await attribute(first, 'theme'), 'dark');
    await emulate(first, '');
  });

  await step('text size changes messages and not the chrome', async () => {
    await run(
      first,
      chatScript(`app.closeSettings(); app.selectChat('${general}');
      await chatSend(app.chat, 'size sample'); return true;`),
    );
    await wait(first, `return document.querySelector('.message .content');`);
    const content = '.message .content';
    const chrome = '#chat-list .name';
    assert.equal(await sizeOf(first, content), '13px');
    await run(first, `app.openSettings('appearance'); return true;`);
    assert.equal(await choose(first, 'textSize', 'xl'), true);
    await wait(
      first,
      `return document.documentElement.dataset.text ===
      'xl';`,
    );
    assert.equal(await sizeOf(first, content), '17px');
    assert.equal(await sizeOf(first, '#message-input'), '17px');
    assert.equal(await sizeOf(first, '.sample'), '17px');
    assert.equal(await sizeOf(first, chrome), '13px');
    assert.equal(await sizeOf(first, '.settings-list button'), '13px');
    await choose(first, 'textSize', 's');
    assert.equal(await sizeOf(first, content), '12px');
    await choose(first, 'density', 'compact');
    await wait(
      first,
      `return document.documentElement.dataset.density ===
      'compact';`,
    );
    assert.equal(
      await run(
        first,
        `return getComputedStyle(document.querySelector('.message'))
          .paddingTop;`,
      ),
      '1px',
    );
    await choose(first, 'textSize', 'm');
    await choose(first, 'density', 'comfortable');
    assert.equal(await sizeOf(first, content), '13px');
    await run(first, 'app.closeSettings(); return true;');
  });

  await step('another tab follows shared appearance changes', async () => {
    const other = await open();
    await run(first, `app.openSettings('appearance'); return true;`);
    await choose(first, 'theme', 'light');
    await choose(first, 'textSize', 'l');
    await wait(
      other,
      `return document.documentElement.dataset.theme === 'light' &&
        document.documentElement.dataset.text === 'l';`,
      20000,
    );
    await run(other, `app.openSettings('appearance'); return true;`);
    assert.equal(
      await run(
        other,
        `return [
          document.querySelector('[data-appearance=theme][value=light]')
            .checked,
          document.querySelector('[data-appearance=textSize][value=l]')
            .checked,
        ].join();`,
      ),
      'true,true',
    );
    await run(
      other,
      `app.settings.appearance.set('theme', 'dark');
      return app.settings.appearance.set('textSize', 'm');`,
    );
    await wait(
      first,
      `return document.documentElement.dataset.theme === 'dark' &&
        document.documentElement.dataset.text === 'm' &&
        document.querySelector('[data-appearance=theme][value=dark]')
          .checked;`,
      20000,
    );
    await run(first, `app.closeSettings(); return true;`);
  });

  await step(
    'streaming destinations sync and preserve an open draft',
    async () => {
      const selector = '#settings-streaming';
      const box = `const box = document.querySelector('${selector}');`;
      const action = (session, name) =>
        click(
          session,
          `${selector} [data-stream-action="${name}-destination"]`,
        );
      const hasName = (name) => `${box}
        const label = box.querySelector('.check');
        return label?.textContent === ${JSON.stringify(name)};`;
      const other = await open(`${ORIGIN}/?settings=streaming`);
      await run(first, `app.openSettings('streaming'); return true;`);
      await action(first, 'add');
      await run(
        first,
        `${box}
      const values = {
        name: 'Test destination', url: 'https://example.test/whip',
        token: 'test-token', bitrate: '4',
      };
      for (const [name, value] of Object.entries(values)) {
        box.querySelector('[data-stream=' + name + ']').value = value;
      }
      return true;`,
      );
      await action(first, 'save');
      await wait(other, hasName('Test destination'));
      await action(first, 'edit');
      await click(first, `${selector} [data-stream-action="toggle-token"]`);
      assert.deepEqual(
        await run(
          first,
          `${box}
        const token = box.querySelector('[data-stream=token]');
        box.querySelector('[data-stream=name]').value = 'Unsaved draft';
        return [token.type, token.value];`,
        ),
        ['text', 'test-token'],
      );
      await click(other, `${selector} [data-stream=enabled]`);
      await wait(
        first,
        `${box}
      return box.querySelector('[data-stream=enabled]').checked;`,
      );
      assert.equal(
        await run(
          first,
          `${box}
        return box.querySelector('[data-stream=name]').value;`,
        ),
        'Unsaved draft',
      );
      await action(first, 'cancel');
      await action(first, 'edit');
      assert.deepEqual(
        await run(
          first,
          `${box}
        return [box.querySelector('[data-stream=name]').value,
          box.querySelector('[data-stream=token]').type];`,
        ),
        ['Test destination', 'password'],
      );
      await run(
        first,
        `${box}
      box.querySelector('[data-stream=name]').value = 'Renamed destination';
      return true;`,
      );
      const failed = await run(
        first,
        `${box}
        const { preferences } = await import('/preferences.js');
        const write = preferences.setItem;
        preferences.setItem = (key, value) => {
          if (key === 'xxii:destinations') throw new Error('storage full');
          write(key, value);
        };
        try {
          box.querySelector('[data-stream-action=save-destination]').click();
          return [box.querySelector('[data-stream-editor]').hidden,
            box.querySelector('.check').textContent,
            box.querySelector('[data-stream=name]').value,
            box.querySelector('[role=status]').textContent];
        } finally {
          preferences.setItem = write;
        }`,
      );
      assert.deepEqual(failed, [
        false,
        'Test destination',
        'Renamed destination',
        'Could not save destinations in this browser',
      ]);
      await action(first, 'save');
      await wait(other, hasName('Renamed destination'));

      const result = await run(
        first,
        `${box}
      const { preferences } = await import('/preferences.js');
      const page = box.closest('xxii-settings-streaming');
      const parent = page.parentNode;
      const next = page.nextSibling;
      const list = box.querySelector('.call-roster');
      const key = 'xxii:destinations';
      const saved = preferences.getItem(key);
      const refresh = () =>
        window.dispatchEvent(new Event('xxii:destinations-changed'));
      try {
        page.remove();
        preferences.removeItem(key);
        refresh();
        const inactive = list.childElementCount === 1;
        parent.insertBefore(page, next);
        return [inactive, list.childElementCount === 0,
          page.querySelector('.call-roster') === list];
      } finally {
        if (!page.isConnected) parent.insertBefore(page, next);
        preferences.setItem(key, saved);
        refresh();
      }`,
      );
      assert.deepEqual(result, [true, true, true]);
      await wait(other, hasName('Renamed destination'));
      await action(other, 'delete');
      await wait(first, `${box} return !box.querySelector('.check');`);
      await run(first, 'app.closeSettings(); return true;');
    },
  );

  await step(
    'on a phone the gear opens profile and Back leaves settings',
    async () => {
      const phone = await open(`${ORIGIN}/`, true);
      await click(phone, '#menu-btn');
      await wait(phone, `return app.layers.includes('sidebar');`);
      await click(phone, '#settings-btn');
      await wait(
        phone,
        `return app.settings.isOpen && app.settings.section === 'profile' &&
        app.pops === 0 && app.layers.join() === 'settings' &&
        !app.layers.includes('sidebar');`,
      );
      await wait(
        phone,
        `const view = document.querySelector('.settings-view');
        return view.offsetWidth === innerWidth &&
          document.getElementById('username-input').offsetWidth > 0 &&
          document.querySelector('.settings-list [data-section="profile"]')
            .getAttribute('aria-current') === 'page';`,
        10000,
      );
      await click(phone, '.settings-list [data-section="network"]');
      await wait(
        phone,
        `return app.settings.section === 'network' &&
        document.getElementById('ice-url').offsetWidth > 0 &&
        app.layers.join() === 'settings';`,
      );
      await wait(
        phone,
        `const view = document.querySelector('.settings-view');
        return view.offsetWidth === innerWidth &&
          document.getElementById('settings-section-name').textContent ===
          'Network' &&
          document.getElementById('settings-menu').offsetWidth > 0;`,
        10000,
      );
      assert.equal(
        await run(
          phone,
          `const add = document.querySelector('#ice-add')
            .getBoundingClientRect();
          const heading = document.querySelector('#ice-form h3')
            .getBoundingClientRect();
          return add.left > heading.right && add.right <= innerWidth &&
            add.top <= heading.top && add.bottom >= heading.bottom;`,
        ),
        true,
      );
      await run(phone, 'history.back(); return true;');
      await wait(
        phone,
        `return !app.settings.isOpen && app.layers.length === 0;`,
      );
      await click(phone, '#menu-btn');
      await wait(phone, `return app.layers.includes('sidebar');`);
      await run(phone, `app.openSettings('profile'); return true;`);
      await wait(
        phone,
        `return app.settings.isOpen && app.settings.section === 'profile' &&
        app.layers.join() === 'settings';`,
      );
      await run(phone, `app.openSettings('media');`);
      await wait(
        phone,
        `const meter = document.querySelector('.settings-meter');
        const bounds = meter.getBoundingClientRect();
        return bounds.width === 96 && bounds.left >= 0 &&
          bounds.right <= innerWidth;`,
      );
      await click(phone, '#settings-close');
      await wait(
        phone,
        `return !app.settings.isOpen && app.layers.length === 0 &&
        app.pops === 0;`,
      );
    },
  );

  const confirmDialog = 'document.querySelector("xxii-confirm dialog")';
  const dialogOpen = `return ${confirmDialog}?.open === true;`;
  const dialogGone = `return ${confirmDialog} === null;`;
  const text = (session, selector) =>
    run(session, `return document.querySelector('${selector}').textContent;`);
  const storageRow = (kind) =>
    `[...document.querySelectorAll('[data-page=storage] .row')].find(
      (row) => row.querySelector('.row-label').textContent ===
        ${JSON.stringify(kind)})`;
  const countOf = `const { items } = await app.api.recordingstore.list();
    return items.length;`;

  await step('Storage shows the total and a breakdown', async () => {
    await run(first, SEED_RECORDINGS);
    await run(
      first,
      chatScript(`app.username = 'alex';
      await chatSend(app.chat, 'keep me');
      return true;`),
    );
    await run(first, `app.openSettings('storage'); return true;`);
    await wait(
      first,
      `const total = document.querySelector('.usage-text').textContent;
      const parts = document.querySelectorAll('.usage-entry');
      const shown = total.replace(/[\u2068\u2069]/g, '');
      return shown.startsWith('Local files · ') && parts.length > 0 &&
        !app.settings.storage.isCounting;`,
      30000,
    );
    const legend = await run(
      first,
      `const bar = document.querySelector('.usage-bar');
        const entries = [...document.querySelectorAll('.usage-entry')];
        return {
          role: bar.getAttribute('role'),
          breakdown: entries.map((entry) => entry.dataset.part).join(),
          segments: [...bar.children].map((segment) => segment.dataset.part)
            .join(),
          active: app.settings.storage.isActive,
        };`,
    );
    assert.equal(legend.role, 'img');
    assert.equal(legend.breakdown, legend.segments);
    assert.equal(legend.active, true);
    await wait(
      first,
      `return ${storageRow('Delete recordings in this browser')}
        .querySelector('.row-note').textContent.replace(/[\u2068\u2069]/g, '')
        .startsWith('3 recordings');`,
    );
    await run(first, `app.closeSettings(); return true;`);
    await wait(first, 'return !app.settings.storage.isActive;');
  });

  await step('Storage cancels a detached scan and restarts it', async () => {
    const result = await run(
      first,
      `const page = app.settings.storage;
      const parent = page.parentNode;
      const next = page.nextSibling;
      const usage = page.querySelector('.usage-text');
      const available = page.querySelector('.usage-available');
      const storage = navigator.storage;
      const delayed = Promise.withResolvers();
      const delayedEstimate = Promise.withResolvers();
      let scans = 0;
      const original = app.api.chat.storageDetails;
      const sizes = (bytes) => [{
        key: 'other', label: 'Other local files', bytes,
      }];
      app.api.chat.storageDetails = async ({ cancel }) => {
        if (cancel) return null;
        scans++;
        return scans === 1 ? delayed.promise : sizes(4096);
      };
      storage.estimate = () => scans === 0
        ? delayedEstimate.promise
        : Promise.resolve({ usage: 8192, quota: 4096 });
      try {
        app.openSettings('storage');
        const started = page.isCounting;
        page.remove();
        const stopped = !page.isActive && !page.isCounting;
        parent.insertBefore(page, next);
        const restarted = page.isCounting;
        await new Promise(requestAnimationFrame);
        delayed.resolve(sizes(8192));
        delayedEstimate.resolve({ usage: 4096, quota: 8192 });
        await new Promise(requestAnimationFrame);
        app.settings.refresh();
        return [started, stopped, restarted, scans,
          usage.textContent.replace(/[\u2068\u2069]/g, '') ===
            'Local files · 4 KB',
          available.textContent.replace(/[\u2068\u2069]/g, '') ===
            '0 B available (estimate)',
          page.querySelector('.usage-text') === usage];
      } finally {
        app.api.chat.storageDetails = original;
        delete storage.estimate;
        delayed.resolve(null);
        delayedEstimate.resolve(null);
        if (!page.isConnected) parent.insertBefore(page, next);
        app.closeSettings();
      }`,
    );
    assert.deepEqual(result, [true, true, true, 2, true, true, true]);
    await wait(first, 'return !app.settings.storage.isActive;');
  });

  await step('Keep data asks the browser and reports the answer', async () => {
    await run(first, `app.openSettings('storage'); return true;`);
    await wait(first, `return !app.settings.storage.isCounting;`, 30000);
    await run(
      first,
      `const keep = document.querySelector('[data-setting=keep]');
      keep.click();
      return true;`,
    );
    await wait(
      first,
      `const keep = document.querySelector('[data-setting=keep]');
      const note = keep.closest('.row').querySelector('.row-note')
        .textContent;
      return keep.checked
        ? keep.disabled && note === "The browser keeps this site's data"
        : !keep.disabled && note.startsWith('The browser declined');`,
    );
    assert.equal(
      await run(
        first,
        `const keep = document.querySelector('[data-setting=keep]');
        return keep.checked === await navigator.storage.persisted();`,
      ),
      true,
    );
    await run(first, `app.closeSettings(); return true;`);
  });

  await step('Clear all data asks first', async () => {
    await run(first, `app.openSettings('storage'); return true;`);
    await wait(first, `return !app.settings.storage.isCounting;`, 30000);
    const clear = `${storageRow('Clear all data on this device')}
      .querySelector('button')`;
    await run(first, `${clear}.click(); return true;`);
    await wait(first, dialogOpen);
    assert.equal(
      plain(
        await run(
          first,
          `const dialog = ${confirmDialog};
        const action = dialog.querySelector('.confirm-action');
        return [
          dialog.querySelector('.confirm-title').textContent,
          dialog.querySelector('.confirm-body').textContent,
          document.activeElement.classList.contains('confirm-cancel'),
          getComputedStyle(action).backgroundColor,
          action.textContent,
          getComputedStyle(dialog).borderTopWidth,
        ].join('|');`,
        ),
      ),
      'Clear all data?|Everything this browser keeps for ' +
        `${new URL(ORIGIN).host} ` +
        'is deleted: messages, files, recordings, account keys, settings, ' +
        'cookies and files the app does not know. XXII Chat then starts as ' +
        'a new install.Data that exists only here is lost. Linked devices ' +
        'keep their data and still list this device until the managing ' +
        'device revokes it.|true|rgb(255, 59, 48)|clear all|0px',
    );
    await pressReal(first, 'Escape', 'Escape', 27);
    await wait(first, dialogGone);
    assert.equal(await run(first, 'return app.settings.isOpen;'), true);
    await run(first, `${clear}.click(); return true;`);
    await wait(first, dialogOpen);
    await click(first, 'xxii-confirm .confirm-cancel');
    await wait(first, dialogGone);
    await run(
      first,
      `Object.defineProperty(navigator, 'onLine', {
        get: () => false, configurable: true });
      ${clear}.click();
      return true;`,
    );
    await wait(first, dialogOpen);
    assert.equal(
      (await text(first, 'xxii-confirm .confirm-body')).endsWith(
        'You are offline: the app cannot load again until you reconnect.',
      ),
      true,
    );
    await click(first, 'xxii-confirm .confirm-cancel');
    await wait(first, dialogGone);
    await run(first, `delete navigator.onLine; return true;`);
    assert.equal(
      await run(
        first,
        chatScript(`return chatEntries('message')
          .some((record) => record.content === 'keep me');`),
      ),
      true,
    );
  });

  await step('Clear all data starts a fresh installation', async () => {
    const { sessionId: tab } = await harness.openAs(t, browser, 'sam');
    const user = await run(tab, 'return app.userId;');
    await run(tab, SEED_RECORDINGS);
    assert.equal(await run(tab, countOf), 3);
    await run(tab, `app.openSettings('storage');`);
    await wait(tab, `return !app.settings.storage.isCounting;`, 30000);
    const row = storageRow('Clear all data on this device');
    await run(tab, `${row}.querySelector('button').click();`);
    await wait(tab, dialogOpen);
    await click(tab, 'xxii-confirm .confirm-action');
    await wait(tab, `return app.userId && app.userId !== '${user}';`, 30000);
    await harness.acceptPerson(browser, tab);
    await harness.openChat(browser, tab, general);
    await wait(tab, chatScript(`return chatConfirmed('keep me');`), 30000);
    assert.equal(await run(tab, countOf), 0);
    assert.equal(await run(first, countOf), 3);
    await browser.request('Page.close', {}, tab);
  });

  await step('Reset settings keeps the nick and destinations', async () => {
    const other = await open();
    await browser.request('Page.bringToFront', {}, first);
    await run(first, `app.openSettings('appearance'); return true;`);
    await choose(first, 'theme', 'light');
    await wait(
      other,
      `return document.documentElement.dataset.theme === 'light';`,
      20000,
    );
    const kept = JSON.stringify(
      JSON.stringify([{ id: 'd1', name: 'main', url: 'https://x.test/w' }]),
    );
    await run(
      first,
      `const { preferences } = await import('/preferences.js');
      preferences.setItem('xxii:destinations', ${kept});
      preferences.setItem('xxii:call-volume:p-a', '150');
      preferences.setItem('xxii:devices', '{"mic":"x"}');
      app.settings.appearance.set('dictationLanguage', 'fr-FR');
      app.preferences.set('noise', 'strong');
      preferences.setItem('xxii:ice', JSON.stringify({
        publicStun: true, forceRelay: false, servers: [] }));
      app.deviceActions.renderIce();
      app.openSettings('storage');
      return true;`,
    );
    await wait(first, `return !app.settings.storage.isCounting;`, 30000);
    const reset = `${storageRow('Reset settings')}.querySelector('button')`;
    await run(first, `${reset}.click(); return true;`);
    await wait(first, dialogOpen);
    const body = await text(first, 'xxii-confirm .confirm-body');
    assert.equal(body.includes('Your nick, Person ID, drafts'), true);
    await click(first, 'xxii-confirm .confirm-cancel');
    await wait(first, dialogGone);
    assert.equal(await attribute(first, 'theme'), 'light');
    await run(first, `${reset}.click(); return true;`);
    await wait(first, dialogOpen);
    await click(first, 'xxii-confirm .confirm-action');
    await wait(
      first,
      `return document.documentElement.dataset.theme === 'light' &&
        document.querySelector('#notification').textContent ===
        'Settings reset';`,
      45000,
    );
    assert.equal(
      await run(
        first,
        `const { preferences } = await import('/preferences.js');
        return [
          preferences.getItem('xxii:settings'),
          preferences.getItem('xxii:call-settings'),
          preferences.getItem('xxii:devices'),
          preferences.getItem('xxii:ice'),
          preferences.getItem('xxii:call-volume:p-a'),
          preferences.getItem('xxii:speech-language:fr-FR'),
          app.preferences.settings.noise,
          document.getElementById('ice-public-stun').checked,
          app.username,
          preferences.getItem('xxii:destinations') === ${kept},
        ].join();`,
      ),
      ',,,,,,strong,false,alex,true',
    );
    await wait(
      other,
      `return document.documentElement.dataset.theme === 'light';`,
      20000,
    );
    await run(first, `app.closeSettings(); return true;`);
  });

  await step('Delete recordings clears the library', async () => {
    await run(first, `app.openSettings('storage'); return true;`);
    await wait(
      first,
      `return ${storageRow('Delete recordings in this browser')}
        .querySelector('.row-note').textContent.replace(/[\u2068\u2069]/g, '')
        .startsWith('3 recordings');`,
      30000,
    );
    const row = storageRow('Delete recordings in this browser');
    await run(
      first,
      `app.capture = { isActive: true, context: () => ({}) };
      app.renderRecordingsState();
      return true;`,
    );
    assert.equal(
      await run(
        first,
        `const button = ${row}.querySelector('button');
        return [button.disabled, button.title].join();`,
      ),
      'true,Allowed only while not recording',
    );
    await run(
      first,
      `app.capture = null;
      app.renderRecordingsState();
      return true;`,
    );
    await wait(first, `return !${row}.querySelector('button').disabled;`);
    await run(first, `${row}.querySelector('button').click();`);
    await wait(first, dialogOpen);
    const body = await text(first, 'xxii-confirm .confirm-body');
    assert.equal(
      /^3 recordings \(.+\) will be deleted from this browser\./.test(
        plain(body),
      ),
      true,
    );
    assert.equal(body.includes('Exported copies are kept'), true);
    await click(first, 'xxii-confirm .confirm-cancel');
    await wait(first, dialogGone);
    assert.equal(await run(first, countOf), 3);
    await run(first, `${row}.querySelector('button').click(); return true;`);
    await wait(first, dialogOpen);
    await click(first, 'xxii-confirm .confirm-action');
    await wait(
      first,
      `const plain = (text) => text.replace(/[\u2068\u2069]/g, '');
      return plain(document.querySelector('#notification').textContent) ===
        'Deleted 3 recordings' && ${row}.querySelector('.row-note')
        .textContent === 'No recordings in this browser';`,
      30000,
    );
    assert.equal(await run(first, countOf), 0);
    await run(first, `app.openLibrary(); return true;`);
    await wait(
      first,
      `return app.recordingsView.isOpen &&
        document.querySelectorAll('.recordings-list .recording-item')
        .length === 0 && document.querySelector('.recordings-status')
        .textContent === 'No recordings yet.';`,
    );
    await run(first, `app.closeRecordings(); return true;`);
  });

  assert.deepEqual(browser.errors, []);
});
