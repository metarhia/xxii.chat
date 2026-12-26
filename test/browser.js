'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const harness = require('./harness.js');
const { CHAT_READY, chatScript } = require('./fixtures/chat-tab.js');
const { foundChat } = require('./fixtures/chat-found.js');

const { ORIGIN, startCallServer, stopServer, launch } = harness;

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(ROOT, 'application/static/manifest.json');
const HELLO = JSON.stringify('hello from tab one');
const PAGE = 100;
const PINS = 65;
const BULK = PINS + PAGE;
const PINS_PAGE = 64;

test('XXII Chat in Chrome', { timeout: 420000 }, async (t) => {
  let server = await startCallServer(t);
  const dataPath = server.xxiiData;
  const general = await harness.general();
  const browser = await launch(t);

  const restart = async () => {
    t.signal.throwIfAborted();
    server = await startCallServer(t, {}, dataPath);
  };

  const stop = () => stopServer(server);

  const run = (session, body) => harness.run(browser, session, body);

  const focus = (session) => browser.request('Page.bringToFront', {}, session);

  const wait = (session, body, timeoutMs = 15000) =>
    harness.wait(browser, session, body, timeoutMs);

  const send = (session, nick, content) =>
    run(
      session,
      `const input = document.querySelector('#username-input');
      input.value = ${JSON.stringify(nick)};
      chatComposer.input.value = ${JSON.stringify(content)};
      await app.sendMessage();
      return true;`,
    );

  const hasText = (content) =>
    chatScript(`return Boolean(chatFind(${JSON.stringify(content)}));`);

  const confirmed = (content) =>
    chatScript(`return chatConfirmed(${JSON.stringify(content)});`);

  const shown = (content) =>
    `return app.messageList.textContent.includes(${JSON.stringify(content)});`;

  const nodeHolds = async (text) => {
    const root = path.join(dataPath, 'globalstorage');
    const names = await fs.readdir(root, { recursive: true });
    for (const name of names) {
      const file = path.join(root, name);
      const stat = await fs.stat(file).catch(() => null);
      if (!stat?.isFile()) continue;
      const data = await fs.readFile(file).catch(() => Buffer.alloc(0));
      if (data.includes(text)) return true;
    }
    return false;
  };

  const menuClick = (selector, button) => `{
    const item = document.querySelector('${selector}');
    const rect = item.getBoundingClientRect();
    const x = rect.left + 120;
    const y = rect.top + 4;
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y };
    const line = item.querySelector('.line, .title');
    line.dispatchEvent(new MouseEvent('contextmenu', init));
    document.querySelector('#menu ${button}').click();
  }`;

  const press = (key, options = {}) => {
    const init = JSON.stringify({ key, bubbles: true, ...options });
    return `document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', ${init}));`;
  };

  const ada = await harness.openAs(t, browser, 'ada');
  const { sessionId: first, browserContextId } = ada;
  const another = await harness.openTab(browser, browserContextId);
  const second = another.sessionId;
  await harness.loadAs(browser, second, 'ada');
  await harness.acceptPerson(browser, second);
  await harness.openChat(browser, second, general);
  let chatId;

  await t.test('tabs share messages and reactions', async () => {
    await send(first, 'ada', 'hello from tab one');
    await wait(second, shown('hello from tab one'));
    await wait(first, confirmed('hello from tab one'));
    const id = await run(first, chatScript(`return chatFind(${HELLO});`));
    const message = `.message[data-id="${id}"]`;
    await focus(second);
    await run(
      second,
      `${menuClick(message, '[data-reaction="like"]')}
      return true;`,
    );
    const reaction = (active) =>
      chatScript(`const found = chatEntries('reaction')
        .some((record) => record.message === '${id}');
      return found === ${active};`);
    await wait(first, reaction(true));
    await focus(first);
    const chip = `document.querySelector(
      '${message} .reactions [data-reaction="like"]')`;
    const mine = `app.render(); const chip = ${chip};
      return chip?.dataset.count === '1' && chip.classList.contains('mine');`;
    await wait(first, mine);
    const title = await run(first, `return ${chip}.title;`);
    assert.equal(title.replace(/[\u2068\u2069]/g, ''), 'you reacted with 👍');
    await run(first, `${chip}.click(); return true;`);
    await wait(second, reaction(false));
    await wait(second, `app.render(); return ${chip} === null;`);
  });

  await t.test('new chat appears in other tab', async () => {
    chatId = await foundChat(browser, first, { name: 'dev' });
    await send(first, 'ada', 'in dev chat');
    await focus(second);
    const item = `return document.querySelector(
      '.chat-item[data-id="${chatId}"] .name').textContent === '!dev';`;
    await wait(second, item);
    await run(second, `app.selectChat('${chatId}'); return true;`);
    await wait(second, shown('in dev chat'));
    const badge = `return document.querySelector(
      '.chat-item[data-id="${chatId}"] .badge').classList.contains('hidden');`;
    await wait(second, badge);
  });

  await t.test(
    'feed posts open in place with outline and replies',
    async () => {
      await focus(first);
      const firstChat = await run(first, 'return app.chat;');
      const secondChat = await run(second, 'return app.chat;');
      const feedId = await foundChat(browser, first, {
        kind: 'feed',
        name: 'news',
      });
      const text = 'Release notes\n## Intro\nfirst part\n## Next steps\nmore';
      await send(first, 'ada', text);
      const card = `app.render();
      const title = document.querySelector('.post .title');
      return title?.textContent === 'Release notes';`;
      await wait(first, card);
      const post = `chatEntries('post', '${feedId}')
        .find((post) => post.title === 'Release notes')`;
      await wait(first, chatScript(`return ${post}?.status === 'confirmed';`));
      const postId = await run(first, chatScript(`return ${post}.id;`));
      const listed = `app.render();
      const item = document.querySelector('#feed-list [data-id="${feedId}"]');
      if (!item || !app.windowOf('${feedId}')?.has('${postId}')) return false;
      const name = item.querySelector('.name').textContent;
      const icon = item.querySelector('.icon').textContent;
      return name === '#news' && icon === '📢';`;
      await wait(second, listed);
      await run(second, `app.selectChat('${feedId}');`);
      const postTitle = `document.querySelector(
        '.post[data-id="${postId}"] .title')`;
      await wait(second, `return Boolean(${postTitle});`);
      await run(second, `${postTitle}.click();`);
      const details = `const links = document.querySelectorAll(
        '.post-article .outline button');
      const outline = [...links].map((item) => item.textContent).join('|');
      const info = document.querySelector('#chat-info');
      return app.room.article === '${postId}'
        && info.textContent.replace(/[\u2068\u2069]/g, '') ===
          'post · 0 replies'
        && outline.replace(/[\\u2068\\u2069]/g, '') ===
          '→ Intro|→ Next steps';`;
      await wait(second, details);
      await run(
        second,
        `const input = document.querySelector('#username-input');
      input.value = 'ada';
      chatComposer.input.value = 'nice post';
      await app.sendMessage();
      return true;`,
      );
      await wait(second, `app.render(); ${shown('nice post')}`);
      const replied = `app.render();
      const post = document.querySelector('.post[data-id="${postId}"]');
      const count = post?.querySelector('.replies .count').textContent;
      return count?.replace(/[\\u2068\\u2069]/g, '') === '1 reply';`;
      await wait(first, replied);
      const opened = await run(
        first,
        `document.activeElement.blur();
      const post = MessagePort.prototype.postMessage;
      const calls = [];
      MessagePort.prototype.postMessage = function (data, ...rest) {
        if (typeof data === 'string' && data.includes('"method":')) {
          calls.push(JSON.parse(data).method);
        }
        post.call(this, data, ...rest);
      };
      try {
        document.querySelector('#chat-info').click();
        return { editing: app.header.editingTopic, calls };
      } finally {
        MessagePort.prototype.postMessage = post;
      }`,
      );
      assert.deepEqual(opened, { editing: true, calls: [] });
      await run(
        first,
        `document.querySelector('#topic-input').value = 'team news';
      document.querySelector('#topic-form').requestSubmit();
      return true;`,
      );
      await run(second, 'app.closeArticle(); return true;');
      await wait(
        second,
        `app.render();
        const info = document.querySelector('#chat-info');
        return info.textContent === 'team news';`,
      );
      const keys = await run(
        second,
        `return [
        app.isSendKey(new KeyboardEvent('keydown', { key: 'Enter' })),
        app.isSendKey(new KeyboardEvent('keydown', { ctrlKey: true })),
      ];`,
      );
      assert.deepEqual(keys, [false, true]);
      await run(second, `app.selectChat('${secondChat}');`);
      await run(first, `app.selectChat('${firstChat}'); return true;`);
    },
  );

  const writeRange = async (from, to) => {
    for (let start = from; start < to; start += 10) {
      const end = Math.min(start + 10, to);
      await run(
        first,
        chatScript(`const writes = [];
        for (let i = ${start}; i < ${end}; i++) {
          writes.push(chatSend(app.chat, 'bulk ' + i));
        }
        await Promise.all(writes);
        return true;`),
      );
      await wait(first, confirmed(`bulk ${end - 1}`));
    }
  };

  await t.test('older messages load on demand', async () => {
    await focus(first);
    await run(first, 'app.syncUsername("ada"); return true;');
    await writeRange(0, PINS);
    const pinned = await run(
      first,
      chatScript(`return Array.from({ length: ${PINS} }, (_, i) =>
        chatFind('bulk ' + i));`),
    );
    for (let start = 0; start < PINS; start += 10) {
      const ids = JSON.stringify(pinned.slice(start, start + 10));
      const ops = await run(
        first,
        `const chat = app.chat;
        const pins = await Promise.all(${ids}.map((target) =>
          app.api.chat.send({ chat, type: 'pin', target, body: { at: 1 } })));
        return pins.map((pin) => pin.opId);`,
      );
      await wait(
        first,
        `const opened = app.windowOf(app.chat);
        return ${JSON.stringify(ops)}.every((id) =>
          opened.itemOf(id)?.status === 'confirmed');`,
      );
    }
    const isPinned = `return ${JSON.stringify(pinned)}
      .every((id) => app.recordOf(id)?.pinned === true);`;
    await wait(first, isPinned);
    await writeRange(PINS, BULK);
    await browser.request('Page.reload', {}, first);
    await harness.untilLoaded(browser, first);
    await wait(first, CHAT_READY);
    const rows = 'app.messageList.querySelectorAll(".message").length';
    await wait(first, `app.render(); return ${rows} === ${PAGE};`);
    const oldest = JSON.stringify(pinned[0]);
    const pins = '#pin-list .pin-item';
    const listed = (count) => `return !app.windowOf(app.chat).has(${oldest})
      && document.querySelectorAll('${pins}').length === ${count};`;
    await run(first, `app.showPanel('pins'); return true;`);
    await wait(first, listed(PINS_PAGE));
    await run(first, `document.querySelector('.pins-more').click();`);
    await wait(first, listed(PINS));
    const texts = await run(
      first,
      `const rows = [...document.querySelectorAll('${pins} .text')];
      return [rows.map((row) => row.textContent).includes('bulk 0'),
        Boolean(document.querySelector('.pins-more'))];`,
    );
    assert.deepEqual(texts, [true, false]);
    await run(first, 'app.closePanel(); return true;');
    const button = `const button = document.querySelector('#load-more-btn');
       return !button.matches('.hidden');`;
    await wait(first, button);
    await run(first, 'app.loadOlder(); return true;');
    const total = chatScript(`app.render();
      const total = chatEntries('message').length;
      return total > ${PAGE} && ${rows} === total;`);
    await wait(first, total);
  });

  await t.test('keyboard: Esc sidebar and Ctrl+K keep the draft', async () => {
    await focus(first);
    const chat = await run(first, 'return app.chat;');
    await wait(first, `return app.groups.isFollowing('${general}');`);
    const isNarrow = await run(
      first,
      'return matchMedia("(max-width: 900px)").matches;',
    );
    const toggled = isNarrow ? 'menu-open' : 'sidebar-hidden';
    await run(
      first,
      `document.activeElement.blur();
      ${press('Escape')}
      return true;`,
    );
    await wait(first, `return app.app.classList.contains('${toggled}');`);
    await run(first, `${press('Escape')} return true;`);
    await wait(first, `return !app.app.classList.contains('${toggled}');`);
    await run(
      first,
      `chatComposer.input.value = 'unsent draft';
      chatComposer.input.dispatchEvent(new Event('input'));
      ${press('k', { ctrlKey: true })}
      const input = document.querySelector('#switcher input');
      input.value = app.groups.nameOf('${general}');
      input.dispatchEvent(new Event('input'));
      const names = document.querySelectorAll('#switcher .name');
      const matches = (el) => el.textContent === input.value;
      const index = [...names].findIndex(matches);
      if (index < 0) throw new Error('Chat missing from the switcher');
      for (let i = 0; i < index; i++) {
        ${press('ArrowDown')}
      }
      ${press('Enter')}
      return true;`,
    );
    const switched = `return app.chat === '${general}' && !app.switcher.isOpen
      && chatComposer.input.value === '';`;
    await wait(first, switched);
    await run(first, `app.selectChat('${chat}'); return true;`);
    const draft = await run(first, 'return chatComposer.input.value;');
    assert.equal(draft, 'unsent draft');
    await run(
      first,
      `chatComposer.input.value = '';
      chatComposer.input.dispatchEvent(new Event('input'));
      return true;`,
    );
  });

  await t.test('worker reloads chat history from OPFS', async () => {
    await stop();
    await browser.request('ServiceWorker.enable', {}, second);
    await browser.request('ServiceWorker.stopAllWorkers', {}, second);
    await browser.request('Page.reload', {}, first);
    await browser.request('Page.reload', {}, second);
    for (const tab of [first, second]) {
      await wait(tab, `return app.windowOf('${chatId}')?.loaded;`);
      await wait(tab, hasText(`bulk ${BULK - 1}`));
    }
  });

  await t.test('offline message reaches the server later', async () => {
    await harness.openChat(browser, first, general);
    await harness.openChat(browser, second, general);
    await send(first, 'ada', 'written while server is down');
    await wait(second, hasText('written while server is down'));
    await restart();
    await wait(first, confirmed('written while server is down'));
  });

  const { sessionId: grace } = await harness.openAs(t, browser, 'grace');
  const { sessionId: linus } = await harness.openAs(t, browser, 'linus');
  const graceId = await run(grace, 'return app.userId;');
  const linusId = await run(linus, 'return app.userId;');
  const graceDevice = await run(grace, 'return app.deviceId;');
  const linusDevice = await run(linus, 'return app.deviceId;');
  const linked = (peer) =>
    `return app.mesh.links.get('${peer}')?.connected === true;`;

  await t.test('peers in two browsers link automatically', async () => {
    assert.notEqual(graceId, linusId);
    await harness.establishDirect(browser, grace, linus);
    await harness.establishDirect(browser, first, grace);
    await harness.establishDirect(browser, first, linus);
    await wait(grace, hasText('written while server is down'));
    await wait(grace, linked(linusDevice), 45000);
    await wait(linus, linked(graceDevice), 45000);
    const firstId = await run(first, 'return app.deviceId;');
    await wait(grace, linked(firstId), 45000);
    await wait(linus, linked(firstId), 45000);
  });

  const pair = [graceId, linusId].sort().join('_');

  await t.test('direct messages stay out of public replication', async () => {
    await run(
      grace,
      `const input = document.querySelector('#username-input');
      input.value = 'grace';
      app.selectDirect('${linusId}');
      if (app.chat !== '${pair}') throw new Error('Direct chat is not open');
      chatComposer.input.value = 'secret direct';
      await app.sendMessage();
      return true;`,
    );
    const received = chatScript(`return chatEntries('message', '${pair}')
      .some((record) => record.content === 'secret direct');`);
    await wait(linus, received, 30000);
    await focus(linus);
    const badge = `return document.querySelector(
      '.contact-item[data-peer="${graceId}"] .badge').textContent === '1';`;
    await wait(linus, badge);
    assert.equal(await nodeHolds('secret direct'), false);
  });

  const attach = (session, name, text) =>
    run(
      session,
      `const file = new File([${JSON.stringify(text)}], '${name}');
      app.addFiles([file]);
      await app.sendMessage();
      return true;`,
    );

  const fileOf = (chat, name) => `const { fileUrlOf } =
      await import('/file-playback.js');
    const readFile = async (file) => {
      const { blob, name, scope, mime, size, message } = file;
      const url = fileUrlOf(blob, name, scope, mime, size, message);
      const response = await fetch(url);
      return response.ok ? response.blob() : null;
    };
    const opened = app.windowOf(${chat});
    const id = [...(opened?.keys('file') ?? [])]
      .find((key) => opened.get(key).name === '${name}');
    const file = id ? { id, ...opened.get(id) } : null;`;

  const checksumOf = (text) =>
    crypto.createHash('sha256').update(text).digest('hex');

  await t.test(
    'attached files reach other browsers through server',
    async () => {
      const text = 'notes for the team';
      await harness.openChat(browser, first, general);
      await harness.openChat(browser, grace, general);
      await attach(first, 'notes.txt', text);
      const chip = `app.render();
      const file = app.messageList.querySelector('.file');
      return file?.querySelector('.file-name').textContent === 'notes.txt';`;
      await wait(grace, chip);
      await wait(
        grace,
        `${fileOf('app.chat', 'notes.txt')}
      if (!file) return false;
      const blob = await readFile(file);
      return (await blob?.text()) === ${JSON.stringify(text)};`,
      );
      await run(
        grace,
        `app.messageList.querySelector('.file .attachment-menu').click();
      app.menuElement.querySelector('[data-action="download"]').click();
      return true;`,
      );
      const log = 'document.getElementById("output").textContent';
      const saved = `${fileOf('app.chat', 'notes.txt')}
        return ${log}.includes('Saved file: ' + file.id);`;
      await wait(grace, saved);
    },
  );

  await t.test('images show previews and open in the viewer', async () => {
    await focus(first);
    await run(
      first,
      `const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 48;
      const context = canvas.getContext('2d');
      context.fillStyle = '#10b981';
      context.fillRect(0, 0, 64, 48);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve));
      const type = 'image/png';
      app.addFiles([new File([blob], 'pixel.png', { type })]);
      await app.sendMessage();
      return true;`,
    );
    await focus(grace);
    const sized = `${fileOf('app.chat', 'pixel.png')}
      return file?.width === 64 && file.height === 48;`;
    await wait(grace, sized);
    const loaded = `image?.naturalWidth === 64 && image.naturalHeight === 48
      && image.src.startsWith(location.origin + '/protected-files/')`;
    const preview = `app.render();
      const image = app.messageList.querySelector('.image img');
      app.chatMessages.scrollTop = app.chatMessages.scrollHeight;
      return ${loaded};`;
    await wait(grace, preview, 20000);
    await run(
      grace,
      `app.messageList.querySelector('.image .image-open').click();
      return true;`,
    );
    const opened = `const image = document.querySelector('.lightbox-image');
      return app.lightbox.isOpen && ${loaded};`;
    await wait(grace, opened);
    await run(grace, `${press('Escape')} return true;`);
    await wait(grace, 'return !app.lightbox.isOpen;');
  });

  await t.test(
    'direct attachments stay out of the public file store',
    async () => {
      const text = 'private bytes';
      const checksum = checksumOf(text);
      await run(grace, `app.selectDirect('${linusId}'); return true;`);
      await attach(grace, 'secret.txt', text);
      const pair = await run(grace, 'return app.chat;');
      const received = `${fileOf(`'${pair}'`, 'secret.txt')}
      if (!file) return false;
      const blob = await readFile(file);
      return blob !== null && (await blob.text()) === '${text}';`;
      await wait(linus, received, 30000);
      const binaries = path.join(dataPath, 'globalstorage', 'binaries');
      const files = await fs
        .readdir(binaries, { recursive: true })
        .catch((error) => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
      const descriptor = `${checksum}.json`;
      const stored = files.some(
        (name) =>
          path.basename(path.dirname(name)) === 'sealed' &&
          path.basename(name) === descriptor,
      );
      assert.equal(stored, false);
      assert.equal(await nodeHolds(checksum), false);
      assert.equal(await nodeHolds(text), false);
      await harness.openChat(browser, grace, general);
    },
  );

  const graceMessage = 'open chat message from offline Grace';
  const linusMessage = 'open chat message from offline Linus';
  const directMessage = 'encrypted message over an existing offline link';
  const peers = [
    { tab: grace, remote: linusDevice, user: linusId, nick: 'grace' },
    { tab: linus, remote: graceDevice, user: graceId, nick: 'linus' },
  ];
  const verified = ({ remote, user }) => `const link = app.mesh.links.get(
    '${remote}');
    return link?.connected === true &&
      link.principal?.deviceId === '${remote}' &&
      link.principal?.userId === '${user}';`;

  await t.test('direct attachment uses verified peer ranges', async () => {
    for (const peer of peers) {
      await wait(peer.tab, verified(peer));
      await run(peer.tab, `app.syncUsername('${peer.nick}'); return true;`);
      await wait(
        peer.tab,
        `return app.connected && app.chat === '${general}' &&
          app.groups.isFollowing(app.chat) &&
          app.groups.canWrite(app.chat) && !app.composerView.input.disabled;`,
      );
    }
    const byteCount = 5 * 1024 * 1024 + 3;
    await run(
      linus,
      `app.selectDirect('${graceId}');
      const bytes = 'a'.repeat(${byteCount} - 1) + 'z';
      app.addFiles([new File([bytes], 'peer-file.txt')]);
      await app.sendMessage();`,
    );
    const lookup = fileOf(`'${pair}'`, 'peer-file.txt');
    await wait(
      grace,
      `${lookup} return file?.blob &&
        app.recordOf(file.message)?.status === 'confirmed';`,
      30000,
    );
    const file = await run(grace, `${lookup} return file;`);
    await stop();
    for (const peer of peers) await wait(peer.tab, 'return !app.connected;');
    const result = await run(
      linus,
      `const { randomId } = await import('/ids.js');
      const { scope, message, blob } = ${JSON.stringify(file)};
      const have = async (operation) => {
        const args = { device: '${graceDevice}', scope, operation, blob,
          ids: [blob] };
        return (await app.api.peerfiles.serveHave(args)).ids.includes(blob);
      };
      return [await have(randomId()), await have(message)];`,
    );
    assert.deepEqual(result, [false, true]);
    const read = await run(
      grace,
      `${lookup}
      const methods = [];
      const entered = ({ method }) => methods.push(method);
      app.api.peertransfer.on('request', entered);
      try {
        const { scope: chat, message: operation, blob, size } = file;
        const args = { chat, operation, blob, size };
        const { state } = await app.api.protectedfiles.fetch(args);
        const content = await (await readFile(file))?.text();
        const verified = content === 'a'.repeat(${byteCount} - 1) + 'z';
        return { size: content?.length, verified, methods, state };
      } finally {
        app.api.peertransfer.off('request', entered);
      }`,
    );
    assert.equal(read.state, 'complete');
    assert.equal(read.size, byteCount);
    assert.equal(read.verified, true);
    const range = ['open', 'manifest', 'readRanges', 'release'];
    const count = 1 + Math.ceil(byteCount / (1024 * 1024));
    assert.deepEqual(read.methods, Array(count).fill(range).flat());
  });

  await t.test('offline peers exchange only authorized data', async () => {
    await harness.openChat(browser, linus, general);
    const write = (tab, content) =>
      run(
        tab,
        chatScript(`return chatSend(app.chat, ${JSON.stringify(content)});`),
      );
    await Promise.all([write(grace, graceMessage), write(linus, linusMessage)]);
    const written = JSON.stringify([graceMessage, linusMessage]);
    const stored = (tab) =>
      run(
        tab,
        chatScript(`return chatEntries('message', '${general}')
          .filter((record) => ${written}.includes(record.content))
          .map((record) => [record.author, record.content]);`),
      );
    await run(grace, `app.selectChat('${pair}');`);
    await wait(grace, `return app.chat === '${pair}';`);
    await send(grace, 'grace', directMessage);
    await wait(
      linus,
      chatScript(`return chatEntries('message', '${pair}').some((record) =>
        record.content === ${JSON.stringify(directMessage)});`),
      30000,
    );
    await attach(grace, 'peer-private.txt', 'encrypted bytes over offline RTC');
    await wait(
      linus,
      `
      ${fileOf(`'${pair}'`, 'peer-private.txt')}
      return Boolean(file?.blob);`,
      30000,
    );
    await run(
      linus,
      `window.peerReadMethods = [];
      window.observePeerReads = ({ method }) => peerReadMethods.push(method);
      app.api.peertransfer.on('request', observePeerReads);`,
    );
    await wait(
      linus,
      `
      ${fileOf(`'${pair}'`, 'peer-private.txt')}
      const body = await readFile(file);
      return (await body?.text()) === 'encrypted bytes over offline RTC';`,
      30000,
    );
    const methods = await run(
      linus,
      `app.api.peertransfer.off('request', observePeerReads);
      return peerReadMethods;`,
    );
    assert.ok(methods.includes('manifest'), JSON.stringify(methods));
    assert.ok(methods.includes('readRanges'), JSON.stringify(methods));
    const limit = 1024 * 1024;
    const large = 2 * limit + 5;
    const largeText = `'b'.repeat(${large} - 1) + 'y'`;
    await run(
      linus,
      `await app.api.protectedfiles.configure({ limits: { total: ${limit} } });
      return true;`,
    );
    await run(
      grace,
      `app.addFiles([new File([${largeText}], 'peer-large.txt')]);
      await app.sendMessage();
      return true;`,
    );
    await wait(
      linus,
      `
      ${fileOf(`'${pair}'`, 'peer-large.txt')}
      const body = file?.blob ? await readFile(file) : null;
      return (await body?.text()) === ${largeText};`,
      60000,
    );
    const cache = await run(
      linus,
      `const { bytes } = await app.api.protectedfiles.state();
      await app.api.protectedfiles.configure({ limits: { total: 0 } });
      return { bytes };`,
    );
    assert.ok(cache.bytes < large, JSON.stringify(cache));
    await harness.openChat(browser, grace, general);
    const offers = await Promise.all(
      peers.map(({ tab, remote }) =>
        run(
          tab,
          `${fileOf(`'${general}'`, 'notes.txt')}
          const { scope, message: operation, blob } = file;
          const device = '${remote}';
          const args = { device, scope, operation, blob, ids: [blob] };
          return app.mesh.protectedFile(args);`,
        ),
      ),
    );
    assert.deepEqual(offers, [[], []]);
    assert.deepEqual(await stored(grace), [[graceId, graceMessage]]);
    assert.deepEqual(await stored(linus), [[linusId, linusMessage]]);
  });

  await t.test('both open chat messages converge on reconnect', async () => {
    await restart();
    await harness.openChat(browser, grace, general);
    await wait(grace, confirmed(graceMessage));
    await wait(linus, confirmed(linusMessage));
    for (const tab of [first, second, grace, linus]) {
      await wait(tab, hasText(graceMessage));
      await wait(tab, hasText(linusMessage));
    }
    assert.equal(await nodeHolds(directMessage), false);
  });

  await t.test('dropped WebRTC link uses node signaling again', async () => {
    for (const peer of peers) await wait(peer.tab, verified(peer), 45000);
    await Promise.all(
      peers.map(({ tab, remote }) =>
        run(
          tab,
          `window.droppedLink = app.mesh.links.get('${remote}');
          droppedLink.close();`,
        ),
      ),
    );
    for (const peer of peers) {
      await wait(
        peer.tab,
        `if (app.mesh.links.get('${peer.remote}') === droppedLink) {
          return false;
        }
        ${verified(peer)}`,
        45000,
      );
    }
  });

  const previous = new Set();

  await t.test('clear device resets tabs, server refills them', async () => {
    for (const tab of [first, second]) {
      const shown = `app.groups.isShown('${chatId}')`;
      await wait(tab, `return app.connected && ${shown};`);
      await harness.openChat(browser, tab, chatId);
    }
    const before = await run(first, 'return app.userId;');
    const targets = await browser.request('Target.getTargets');
    for (const info of targets.targetInfos) previous.add(info.targetId);
    await run(first, 'app.deviceActions.clearDevice();');
    for (const tab of [first, second]) {
      await wait(tab, `return app.userId && app.userId !== '${before}';`);
      await harness.acceptPerson(browser, tab);
      await harness.openChat(browser, tab, general);
      await wait(tab, `return app.chat === '${general}';`);
    }
    await focus(second);
    await wait(
      second,
      `const title = document.querySelector('#chat-title');
      return title.textContent === '!Chat';`,
    );
    await send(second, 'ada', 'after clear');
    await wait(first, hasText('after clear'));
    await wait(first, hasText('hello from tab one'));
  });

  await t.test('new version installs by itself and applies', async () => {
    await focus(first);
    const { version } = JSON.parse(await fs.readFile(MANIFEST, 'utf8'));
    const shown = await run(
      first,
      'return document.getElementById("version-text").textContent;',
    );
    assert.equal(shown, `v${version}`);
    const { targetInfos } = await browser.request('Target.getTargets');
    const worker = targetInfos.find((info) => {
      if (previous.has(info.targetId)) return false;
      const isWorker = info.type === 'service_worker';
      const isOwn = info.browserContextId === browserContextId;
      return isWorker && isOwn && info.url === `${ORIGIN}/worker.js`;
    });
    const attach = { targetId: worker.targetId, flatten: true };
    const { sessionId } = await browser.request(
      'Target.attachToTarget',
      attach,
    );
    const next = '9.9.9';
    const release = await harness.mockRelease(browser, sessionId, next);
    await run(first, `window.dispatchEvent(new PointerEvent('pointerdown'));`);
    const ready = await run(first, 'return app.checkUpdate(true);');
    assert.equal(ready, next);
    const label = await run(
      first,
      'return document.getElementById("version-state").textContent;',
    );
    assert.equal(
      label.replace(/[\u2068\u2069]/g, ''),
      `Version ${next} is ready`,
    );
    const keys = await run(first, 'return caches.keys();');
    assert.ok(keys.includes(`${harness.RELEASE_CACHE}-${release}`));
    await run(first, 'setTimeout(() => app.restart(), 0); return true;');
    const restarted = (value) => `return app.version === '${value}'
      && app.chatsBound
      && document.getElementById('version-text').textContent === 'v${value}';`;
    await wait(first, restarted(next), 30000);
    await wait(second, restarted(next), 30000);
    await browser.request('Fetch.disable', {}, sessionId);
    const back = await run(first, 'return app.checkUpdate(true);');
    assert.equal(back, version);
    await run(first, 'setTimeout(() => app.restart(), 0); return true;');
    await wait(first, restarted(version), 30000);
    await wait(second, restarted(version), 30000);
  });

  assert.deepEqual(browser.errors, []);
});
