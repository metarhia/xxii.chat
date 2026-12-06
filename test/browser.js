'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { materialize } = require('globalstorage');
const harness = require('./harness.js');
const {
  hostedEnvironment,
  createHostedChannel,
  selectHostedChannel,
} = require('./fixtures/hosted-channel.js');

const { ORIGIN, startServer, stopServer, launch, readServer } = harness;

const ROOT = path.join(__dirname, '..');
const MANIFEST = path.join(ROOT, 'application/static/manifest.json');
const DEV = { entity: 'chat', id: 'dev', name: 'dev', icon: '' };
const NEWS = { entity: 'feed', id: 'news', name: 'news', icon: '📣' };

test('XXII Chat in Chrome', { timeout: 240000 }, async (t) => {
  const dataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-data-'));
  t.after(() => fs.rm(dataPath, { recursive: true, force: true }));
  const environment = hostedEnvironment(DEV, NEWS);
  let server = await startServer(dataPath, environment);
  t.after(() => stopServer(server));
  const browser = await launch(t);

  const restart = async () => {
    server = await startServer(dataPath, environment);
  };

  const stop = async () => {
    await stopServer(server);
  };

  const run = (session, body) => harness.run(browser, session, body);

  const focus = (session) => browser.request('Page.bringToFront', {}, session);

  const wait = (session, body, timeoutMs = 15000) =>
    harness.wait(browser, session, body, timeoutMs);

  const untilServer = async (check, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const deltas = await readServer().catch(() => null);
      if (deltas && check(deltas)) return;
      await delay(200);
    }
    throw new Error('Server condition timed out');
  };

  const targets = new Map();

  const open = async (browserContextId = undefined) => {
    const url = `${ORIGIN}/`;
    const params = { url: 'about:blank', browserContextId };
    const { targetId } = await browser.request('Target.createTarget', params);
    const attach = { targetId, flatten: true };
    const target = await browser.request('Target.attachToTarget', attach);
    const { sessionId } = target;
    targets.set(sessionId, targetId);
    await browser.request('Runtime.enable', {}, sessionId);
    await browser.request('Page.enable', {}, sessionId);
    await browser.request('Page.navigate', { url }, sessionId);
    await harness.untilLoaded(browser, sessionId);
    await wait(
      sessionId,
      `return Boolean(app.userId && app.deviceId &&
        app.replica?.get('general'));`,
    );
    return sessionId;
  };

  const send = (session, nick, content) =>
    run(
      session,
      `const input = document.querySelector('#username-input');
      input.value = ${JSON.stringify(nick)};
      chatComposer.input.value = ${JSON.stringify(content)};
      await app.sendMessage();
      return true;`,
    );

  const findText = (content) => {
    const text = JSON.stringify(content);
    return `[...app.replica.keys('message')].find((id) =>
      app.replica.get(id).content === ${text})`;
  };

  const hasText = (content) => `return ${findText(content)} !== undefined;`;

  const shown = (content) =>
    `return app.messageList.textContent.includes(${JSON.stringify(content)});`;

  const serverHas = (content) => (deltas) =>
    deltas.some((delta) => delta.data.content?.$lww.value === content);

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

  const touch = (type, x, y) => `item.dispatchEvent(new PointerEvent('${type}',
    { bubbles: true, pointerType: 'touch', clientX: ${x}, clientY: ${y} }));`;

  const press = (key, options = {}) => {
    const init = JSON.stringify({ key, bubbles: true, ...options });
    return `document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', ${init}));`;
  };

  const first = await open();
  const second = await open();

  await t.test('general chat exists everywhere', async () => {
    const title = await run(
      first,
      'return document.querySelector("#chat-title").textContent;',
    );
    assert.equal(title, '!general');
    await untilServer((deltas) => deltas[0].target === 'general');
  });

  await t.test('tabs share messages and reactions', async () => {
    await send(first, 'ada', 'hello from tab one');
    await wait(second, shown('hello from tab one'));
    await untilServer(serverHas('hello from tab one'));
    const id = await run(first, `return ${findText('hello from tab one')};`);
    const message = `.message[data-id="${id}"]`;
    await focus(second);
    await run(
      second,
      `${menuClick(message, '[data-reaction="like"]')}
      return true;`,
    );
    const reaction = `[...app.replica.keys('reaction')]
      .map((key) => app.replica.get(key))
      .find((record) => record.message === '${id}')`;
    await wait(first, `return ${reaction}?.active === true;`);
    await focus(first);
    const chip = `document.querySelector(
      '${message} .reactions [data-reaction="like"]')`;
    const mine = `app.render(); const chip = ${chip};
      return chip?.dataset.count === '1' && chip.classList.contains('mine');`;
    await wait(first, mine);
    const title = await run(first, `return ${chip}.title;`);
    assert.equal(title, 'you reacted with 👍');
    await run(first, `${chip}.click(); return true;`);
    await wait(second, `return ${reaction}?.active === false;`);
    await wait(second, `app.render(); return ${chip} === null;`);
  });

  await t.test('new chat appears in other tab', async () => {
    await createHostedChannel(browser, first, DEV);
    await selectHostedChannel(browser, second, DEV);
    const chatId = DEV.id;
    await run(first, `app.selectChat('${chatId}');`);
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

  await t.test('plain replies share the root color and selection', async () => {
    await focus(first);
    const id = await run(first, `return ${findText('in dev chat')};`);
    const message = `.message[data-id="${id}"]`;
    await wait(first, `return document.querySelector('${message}') !== null;`);
    await run(
      first,
      `${menuClick(message, '[data-action="reply"]')}
      return true;`,
    );
    const bar = `return !composerPart("#reply-bar").matches('.hidden')
      && composerPart(".reply-text").textContent === 'in dev chat'
      && chatComposer.input.placeholder === 'reply to @ada';`;
    await wait(first, bar);
    await run(
      first,
      `chatComposer.input.value = 'thread reply';
      await app.sendMessage();
      ${menuClick(message, '[data-action="pin"]')}
      return true;`,
    );
    const replied = `return [...app.replica.keys('message')].some((key) =>
      app.replica.get(key).replyTo === '${id}');`;
    await wait(second, replied);
    await wait(second, `return app.replica.get('${id}').pinned === true;`);
    const replyId = await run(first, `return ${findText('thread reply')};`);
    const reply = `.message[data-id="${replyId}"]`;
    const threaded = `const root = document.querySelector('${message}');
      const reply = document.querySelector('${reply}');
      return composerPart("#reply-bar").matches('.hidden')
        && root.classList.contains('threaded')
        && reply?.classList.contains('threaded')
        && root.style.getPropertyValue('--thread') ===
          reply.style.getPropertyValue('--thread')
        && reply.querySelector('.quote').classList.contains('hidden');`;
    await wait(first, threaded);
    const count = `return document.querySelector('${message} .replies .count')
      ?.textContent === '1';`;
    await wait(first, count);
    await run(first, `document.querySelector('${message} .replies').click();`);
    const opened = `const items = app.messageList.querySelectorAll('.message');
      const dim = app.messageList.querySelectorAll('.dim').length;
      const position = document.getElementById('selection-position');
      const info = document.querySelector('#chat-info');
      return app.selection?.root === '${id}' && info.textContent !== ''
        && position.textContent === '1 of 2'
        && document.querySelector('#back-btn').classList.contains('hidden')
        && items.length === 2 && dim === 0
        && [...items].every((row) => row.classList.contains('inside'));`;
    await wait(first, opened);
    await run(first, `${press('Escape')} return true;`);
    await wait(
      first,
      `return app.selection === null
      && !document.querySelector('.dim');`,
    );
    await run(first, `app.togglePanel('pins'); return true;`);
    await wait(
      first,
      'return document.querySelectorAll("#pin-list .pin-item").length === 1;',
    );
    await run(first, 'app.closePanel(); return true;');
  });

  const feedId = NEWS.id;

  await t.test(
    'feed posts open in place with outline and replies',
    async () => {
      await focus(first);
      const firstChat = await run(first, 'return app.chat;');
      const secondChat = await run(second, 'return app.chat;');
      await createHostedChannel(browser, first, NEWS);
      await selectHostedChannel(browser, second, NEWS);
      await run(first, `app.selectChat('${feedId}');`);
      const text = 'Release notes\n## Intro\nfirst part\n## Next steps\nmore';
      await send(first, 'ada', text);
      const card = `app.render();
      const title = document.querySelector('.post .title');
      return title?.textContent === 'Release notes';`;
      await wait(first, card);
      await untilServer((deltas) =>
        deltas.some((delta) => {
          const title = delta.data.title?.$lww.value;
          return delta.entity === 'post' && title === 'Release notes';
        }),
      );
      const postId = await run(
        first,
        `return [...app.replica.keys('post')].find((id) => {
          const post = app.replica.get(id);
          return post.feed === '${feedId}' && post.title === 'Release notes';
        });`,
      );
      const listed = `app.render();
      const item = document.querySelector('#feed-list [data-id="${feedId}"]');
      if (!item || !app.replica.get('${postId}')) return false;
      const name = item.querySelector('.name').textContent;
      const icon = item.querySelector('.icon').textContent;
      return name === '#news' && icon === '📣';`;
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
      return app.article === '${postId}'
        && info.textContent === 'post · 0 replies'
        && outline === '→ Intro|→ Next steps';`;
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
      return count === '1 reply';`;
      await wait(first, replied);
      await run(
        first,
        `app.editDescription();
      document.querySelector('#topic-input').value = 'team news';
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

  await t.test('older messages load on demand', async () => {
    await focus(first);
    await run(first, 'app.syncUsername("ada"); return true;');
    for (let start = 0; start < 55; start += 8) {
      const end = Math.min(start + 8, 55);
      await run(
        first,
        `const writes = [];
        for (let i = ${start}; i < ${end}; i++) {
          writes.push(app.writeMessage(app.chat, 'bulk ' + i, undefined, []));
        }
        await Promise.all(writes);
        return true;`,
      );
    }
    const rows = 'app.messageList.querySelectorAll(".message").length';
    await wait(first, `return ${rows} === 50;`);
    const button = `const button = document.querySelector('#load-more-btn');
       return !button.matches('.hidden');`;
    await wait(first, button);
    await run(first, 'app.loadOlder(); return true;');
    await wait(first, `return ${rows} === 57;`);
  });

  await t.test('keyboard: Esc sidebar, select, reply, Ctrl+K', async () => {
    await focus(first);
    const chat = await run(first, 'return app.chat;');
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
    await run(first, `chatComposer.input.focus(); ${press('ArrowUp')}`);
    const last = `const items = app.messageList.querySelectorAll('.message');
      return document.activeElement === items[items.length - 1];`;
    await wait(first, last);
    await run(first, `${press('ArrowUp')} ${press('r')} return true;`);
    const quote = `return !composerPart("#reply-bar").matches('.hidden')
      && document.activeElement === chatComposer.input
      && composerPart(".reply-text").textContent === 'bulk 53';`;
    await wait(first, quote);
    await run(first, `${press('Escape')} return true;`);
    await wait(first, `return composerPart("#reply-bar").matches('.hidden');`);
    await run(
      first,
      `chatComposer.input.value = 'unsent draft';
      chatComposer.input.dispatchEvent(new Event('input'));
      ${press('k', { ctrlKey: true })}
      const input = document.querySelector('#switcher input');
      input.value = 'gene';
      input.dispatchEvent(new Event('input'));
      ${press('Enter')}
      return true;`,
    );
    const switched = `return app.chat === 'general' && !app.switcher.isOpen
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

  await t.test('touch: swipe right replies, long press lifts', async () => {
    await focus(first);
    const lastMessage = `const list = app.messageList;
      const items = list.querySelectorAll('.message');
      const item = items[items.length - 1];
      const rect = item.getBoundingClientRect();
      const y = rect.top + 4;`;
    await run(
      first,
      `${lastMessage}
      ${touch('pointerdown', 100, 'y')}
      ${touch('pointermove', 120, 'y')}
      ${touch('pointermove', 180, 'y')}
      ${touch('pointerup', 180, 'y')}
      return true;`,
    );
    const quote = `return !composerPart("#reply-bar").matches('.hidden')
      && composerPart(".reply-text").textContent === 'bulk 54';`;
    await wait(first, quote);
    await run(
      first,
      `app.setQuote(''); ${lastMessage}
      ${touch('pointerdown', 300, 'y')} return true;`,
    );
    const lifted = `return app.menu.isLifted
      && document.querySelector('#menu .lift .content')
        ?.textContent === 'bulk 54'
      && !app.backdrop.classList.contains('hidden');`;
    await wait(first, lifted);
    await run(
      first,
      `${lastMessage} ${touch('pointerup', 300, 'y')}
      ${press('Escape')} return true;`,
    );
    await wait(first, 'return !app.menu.isOpen;');
    await run(
      first,
      `document.body.dispatchEvent(new PointerEvent('pointerdown',
        { bubbles: true, pointerType: 'mouse' }));
      return true;`,
    );
  });

  await t.test('restarted worker loads its replica from OPFS', async () => {
    await stop();
    await browser.request('ServiceWorker.enable', {}, second);
    await browser.request('ServiceWorker.stopAllWorkers', {}, second);
    await browser.request('Page.reload', {}, first);
    await browser.request('Page.reload', {}, second);
    await wait(first, hasText('hello from tab one'));
    await wait(second, hasText('bulk 54'));
  });

  await t.test('offline message reaches the server later', async () => {
    await run(first, `app.selectChat('general'); return true;`);
    await send(first, 'ada', 'written while server is down');
    await wait(second, hasText('written while server is down'));
    await restart();
    await untilServer(serverHas('written while server is down'), 20000);
  });

  const contexts = new Array(2).fill('');
  for (let i = 0; i < contexts.length; i++) {
    const created = await browser.request('Target.createBrowserContext');
    contexts[i] = created.browserContextId;
  }
  const grace = await open(contexts[0]);
  const linus = await open(contexts[1]);
  const graceId = await run(grace, 'return app.userId;');
  const linusId = await run(linus, 'return app.userId;');
  const graceDevice = await run(grace, 'return app.deviceId;');
  const linusDevice = await run(linus, 'return app.deviceId;');
  const linked = (peer) =>
    `return app.mesh.links.get('${peer}')?.connected === true;`;

  await t.test('peers in two browsers link automatically', async () => {
    assert.notEqual(graceId, linusId);
    await wait(grace, hasText('written while server is down'));
    await wait(grace, linked(linusDevice), 45000);
    await wait(linus, linked(graceDevice), 45000);
    const firstId = await run(first, 'return app.deviceId;');
    await wait(grace, linked(firstId), 45000);
    await wait(linus, linked(firstId), 45000);
  });

  await t.test('direct messages stay out of public replication', async () => {
    const pair = await harness.establishDirect(browser, grace, linus);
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
    const received = `const direct = app.directs.get('${pair}');
      if (!direct) return false;
      return [...direct.replica.keys('message')].some((key) =>
        direct.replica.get(key).content === 'secret direct');`;
    await wait(linus, received, 30000);
    await focus(linus);
    const badge = `return document.querySelector(
      '.contact-item[data-peer="${graceId}"] .badge').textContent === '1';`;
    await wait(linus, badge);
    const deltas = await readServer();
    assert.equal(serverHas('secret direct')(deltas), false);
  });

  const attach = (session, name, text) =>
    run(
      session,
      `const file = new File([${JSON.stringify(text)}], '${name}');
      app.addFiles([file]);
      await app.sendMessage();
      return true;`,
    );

  const fileOf = (replica, name) => `const replica = ${replica};
    const id = [...replica.keys('file')]
      .find((key) => replica.get(key).name === '${name}');
    const file = id ? { id, ...replica.get(id) } : null;`;

  const checksumOf = (text) =>
    crypto.createHash('sha256').update(text).digest('hex');

  await t.test(
    'attached files reach other browsers through server',
    async () => {
      const text = 'notes for the team';
      await run(first, `app.selectChat('general'); return true;`);
      await run(grace, `app.selectChat('general'); return true;`);
      await attach(first, 'notes.txt', text);
      const chip = `app.render();
      const file = app.messageList.querySelector('.file');
      return file?.querySelector('.file-name').textContent === 'notes.txt';`;
      await wait(grace, chip);
      await wait(
        grace,
        `${fileOf('app.replica', 'notes.txt')}
      if (!file) return false;
      const hostedFile = app.mesh.hostedFile;
      app.mesh.hostedFile = async () => null;
      try {
        const blob = await app.loadFile(file);
        return (await blob?.text()) === ${JSON.stringify(text)};
      } finally {
        app.mesh.hostedFile = hostedFile;
      }`,
      );
      await run(
        grace,
        `app.messageList.querySelector('.file .attachment-menu').click();
      app.menuElement.querySelector('[data-action="download"]').click();
      return true;`,
      );
      const log = 'document.getElementById("output").textContent';
      const saved = `return ${log}.includes('Saved file: notes.txt');`;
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
    const sized = `${fileOf('app.replica', 'pixel.png')}
      return file?.width === 64 && file.height === 48;`;
    await wait(grace, sized);
    const preview = `app.render();
      const image = app.messageList.querySelector('.image img');
      app.chatMessages.scrollTop = app.chatMessages.scrollHeight;
      return image?.src.startsWith('blob:') === true;`;
    await wait(grace, preview, 20000);
    await run(
      grace,
      `app.messageList.querySelector('.image .image-open').click();
      return true;`,
    );
    const opened = `const image = document.querySelector('.lightbox-image');
      return app.lightbox.isOpen && image.src.startsWith('blob:');`;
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
      const direct = `app.directs.get('${pair}')?.replica`;
      const received = `${fileOf(direct, 'secret.txt')}
      if (!file) return false;
      const blob = await app.loadFile({ ...file, chat: '${pair}' });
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
      const deltas = await readServer();
      const leaked = deltas.some(
        ({ data }) => materialize(data).checksum === checksum,
      );
      assert.equal(leaked, false);
      await run(grace, `app.selectChat('general'); return true;`);
    },
  );

  const pair = [graceId, linusId].sort().join('_');
  const graceMessage = 'hosted message from offline Grace';
  const linusMessage = 'hosted message from offline Linus';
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

  await t.test('hosted attachment uses verified peer ranges', async () => {
    await wait(grace, verified(peers[0]));
    await wait(linus, verified(peers[1]));
    const byteCount = 5 * 1024 * 1024 + 3;
    await run(
      linus,
      `app.syncUsername('linus');
      app.selectChat('general');
      const bytes = 'a'.repeat(${byteCount} - 1) + 'z';
      app.addFiles([new File([bytes], 'peer-file.txt')]);
      await app.sendMessage();`,
    );
    await wait(
      grace,
      `${fileOf('app.replica', 'peer-file.txt')} return file;`,
      30000,
    );
    const result = await run(
      grace,
      `
      ${fileOf('app.replica', 'peer-file.txt')}
      const methods = [];
      const entered = ({ method }) => methods.push(method);
      app.api.peertransfer.on('request', entered);
      const link = app.mesh.links.get('${linusDevice}');
      try {
        const unrelated = { ...file, id: crypto.randomUUID() };
        const rejected = await link.hostedFile(unrelated);
        const available = await link.hostedFile(file);
        const { readFile } = await import('/files.js');
        const content = await (await readFile(file))?.text();
        const bodySize = content?.length;
        const verified = content === 'a'.repeat(${byteCount} - 1) + 'z';
        return { rejected, available, bodySize, verified, methods };
      } finally {
        app.api.peertransfer.off('request', entered);
      }`,
    );
    assert.equal(result.rejected, false);
    assert.equal(result.available, true);
    assert.equal(result.bodySize, byteCount);
    assert.equal(result.verified, true);
    assert.deepEqual(result.methods, [
      'open',
      'manifest',
      'readRange',
      'readRange',
      'release',
    ]);
  });

  await t.test('offline peers exchange only authorized data', async () => {
    for (const peer of peers) {
      await wait(peer.tab, verified(peer));
      await run(peer.tab, `app.syncUsername('${peer.nick}'); return true;`);
      await wait(
        peer.tab,
        `const { connection, resources } = await app.api.hosted.state();
        return connection === 'ready' && resources.some((row) =>
          row.scope === 'hosted:chat:general' && row.writable);`,
      );
    }
    await stop();
    for (const peer of peers) {
      await wait(
        peer.tab,
        `return !app.connected &&
          (await app.api.hosted.state()).connection === 'offline';`,
      );
    }
    const write = (tab, content) =>
      run(
        tab,
        `return app.writeMessage('general', ${JSON.stringify(content)},
          undefined, []);`,
      );
    const targets = await Promise.all([
      write(grace, graceMessage),
      write(linus, linusMessage),
    ]);
    const stored = (tab) =>
      run(
        tab,
        `const { items } = await app.api.chat.read({
          targets: ${JSON.stringify(targets)},
        });
        return items.map(({ value }) => [value.author, value.content]);`,
      );
    await run(grace, `app.selectChat('${pair}');`);
    await wait(grace, `return app.chat === '${pair}';`);
    await send(grace, 'grace', directMessage);
    await wait(
      linus,
      `const direct = app.directs.get('${pair}')?.replica;
      return Boolean(direct && [...direct.keys('message')].some((id) =>
        direct.get(id).content === ${JSON.stringify(directMessage)}));`,
      30000,
    );
    await attach(grace, 'peer-private.txt', 'encrypted bytes over offline RTC');
    await wait(
      linus,
      `
      ${fileOf(`app.directs.get('${pair}')?.replica`, 'peer-private.txt')}
      return Boolean(file?.fileId);`,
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
      ${fileOf(`app.directs.get('${pair}')?.replica`, 'peer-private.txt')}
      const body = await app.loadFile({ ...file, chat: '${pair}' });
      return (await body?.text()) === 'encrypted bytes over offline RTC';`,
      30000,
    );
    const methods = await run(
      linus,
      `app.api.peertransfer.off('request', observePeerReads);
      return peerReadMethods;`,
    );
    assert.ok(methods.includes('manifest'), JSON.stringify(methods));
    assert.ok(methods.includes('readRange'), JSON.stringify(methods));
    const offers = await Promise.all(
      peers.map(({ tab, remote }) =>
        run(
          tab,
          `const api = app.mesh.links.get('${remote}')?.remoteApi?.hostedpeer;
          return api?.pull ? [await api.pull({})] : [];`,
        ),
      ),
    );
    assert.deepEqual(offers.flat(), [null]);
    assert.deepEqual(await stored(grace), [[graceId, graceMessage]]);
    assert.deepEqual(await stored(linus), [[linusId, linusMessage]]);
  });

  await t.test('both hosted messages converge on reconnect', async () => {
    await restart();
    await untilServer(
      (deltas) =>
        serverHas(graceMessage)(deltas) && serverHas(linusMessage)(deltas),
      25000,
    );
    for (const tab of [first, second, grace, linus]) {
      await wait(tab, hasText(graceMessage));
      await wait(tab, hasText(linusMessage));
    }
    assert.equal(serverHas(directMessage)(await readServer()), false);
  });

  await t.test('dropped WebRTC link uses node signaling again', async () => {
    for (const peer of peers) await wait(peer.tab, verified(peer), 45000);
    await Promise.all(
      peers.map(({ tab, remote }) =>
        run(
          tab,
          `window.droppedLink = app.mesh.links.get('${remote}');
          app.mesh.dropDevice('${remote}');`,
        ),
      ),
    );
    await Promise.all(
      peers.map(({ tab }) =>
        run(tab, 'app.mesh.update([...app.mesh.peers.values()]);'),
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

  await t.test('clear database resets tabs, server refills them', async () => {
    for (const tab of [first, second]) {
      await wait(tab, 'return app.connected && app.replica.get("dev");');
      await run(tab, 'app.selectChat("dev");');
      await wait(tab, 'return app.chat === "dev";');
    }
    await run(first, 'await app.clearDatabase(); return true;');
    for (const tab of [first, second]) {
      await wait(tab, 'return app.chat === "general";');
    }
    await focus(second);
    await wait(
      second,
      `const title = document.querySelector('#chat-title');
      return title.textContent === '!general';`,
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
    const page = targetInfos.find(
      (info) => info.targetId === targets.get(first),
    );
    const worker = targetInfos.find((info) => {
      const isWorker = info.type === 'service_worker';
      const isOwn = info.browserContextId === page.browserContextId;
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
    assert.equal(label, `Version ${next} is ready`);
    const keys = await run(first, 'return caches.keys();');
    assert.ok(keys.includes(`${harness.RELEASE_CACHE}-${release}`));
    await run(first, 'setTimeout(() => app.restart(), 0); return true;');
    const restarted = (value) => `return app.version === '${value}'
      && Boolean(app.replica?.get('general'))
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
