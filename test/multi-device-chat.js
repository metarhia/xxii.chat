'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');
const { DEFAULT_CHUNK } = require('../application/static/file-manifest.js');
const { chatScript } = require('./fixtures/chat-tab.js');

const { ORIGIN, launch, startCallServer } = harness;
const { READY, PERSONAL_READY, installation, linkByUrl, userOf } = kit;

const PEERS = [
  '00000000-0000-4000-8000-0000000000e1',
  '00000000-0000-4000-8000-0000000000e2',
  '00000000-0000-4000-8000-0000000000e3',
  '00000000-0000-4000-8000-0000000000e4',
  '00000000-0000-4000-8000-0000000000e5',
];
const WAIT = 120000;
const FILE_LENGTH = Number(process.env.XXII_ATTACHMENT_MB ?? 50) * 1024 ** 2;
const LARGE_ATTACHMENT = FILE_LENGTH > 1024 ** 3;
const FILE_MARKER = 'private attachment bytes';
const FILE_NAME = 'protected-sample.txt';

const link = async (admin, b, before) => {
  await admin.wait(PERSONAL_READY, 60000);
  const joiner = await linkByUrl(admin, b, before.userId);
  await joiner.wait(PERSONAL_READY, 90000);
  return { admin, joiner };
};

const hasMessage = (pair, id, test) =>
  chatScript(`const record = chatEntries('message', '${pair}')
    .find((item) => item.id === '${id}');
    return Boolean(record) && (${test})(record);`);

const send = (pair, text) => `
  const chat = ${JSON.stringify(pair)};
  if (app.chat !== chat) app.selectChat(chat);
  chatComposer.input.value = ${JSON.stringify(text)};
  chatComposer.input.dispatchEvent(new Event('input', { bubbles: true }));
  chatComposer.querySelector('#send-btn').click();
  return true;`;

const write = async (side, pair, text, timeout) => {
  await side.run(send(pair, text));
  const find = chatScript(`return chatFind(${JSON.stringify(text)});`);
  await side.wait(find, timeout);
  return side.run(find);
};

const everywhere = async (sides, body, ms = WAIT) => {
  for (const side of sides) await side.wait(body, ms);
};

const SNAPSHOT = `const list = (items) => items.map((item) =>
    [item.state, item.sent, item.blocked]);
  return { ui: list([...app.directList.values()]),
    worker: list(await app.api.direct.list()),
    last: (await app.api.direct.state()).last, chat: app.chat,
    messages: [...(app.loadedWindow(app.chat)?.keys('message') ?? [])]
      .map((id) => [id, app.recordOf(id)?.status, app.recordOf(id)?.code]),
    windows: app.windows.size, device: app.deviceId.slice(0, 6) };`;

const explain = async (sides, task) => {
  try {
    await task();
  } catch (error) {
    const found = await Promise.all(
      sides.map((side) =>
        side.run(SNAPSHOT).catch((error) => ({ error: error.message })),
      ),
    );
    error.message += ` ${JSON.stringify(found)}`;
    throw error;
  }
};

const quiet = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

test(
  'two users with two devices each share one logical conversation',
  { timeout: 1500000 },
  async (t) => {
    const server = await startCallServer(t);
    const home = await harness.general();
    const browser = await launch(t, []);
    const allowLargeFile = async (side) => {
      if (!LARGE_ATTACHMENT) return;
      await browser.request(
        'Storage.overrideQuotaForOrigin',
        { origin: ORIGIN, quotaSize: 4 * 1024 ** 3 },
        side.tab,
      );
    };
    const installs = [];
    for (const peer of PEERS) {
      installs.push(await installation(t, browser, peer));
    }
    const [laptopA, phoneA, laptopB, phoneB, laptopE] = installs;
    const startA = await laptopA.openMember();
    const alice = await userOf(startA);
    const startB = await laptopB.openMember();
    const bob = await userOf(startB);
    const pairA = await link(startA, phoneA, alice);
    const pairB = await link(startB, phoneB, bob);
    const [al, bl, bp] = [pairA.admin, pairB.admin, pairB.joiner];
    const ap = pairA.joiner;
    const sides = [al, ap, bl, bp];
    for (const side of sides) await harness.openChat(browser, side.tab, home);
    const alices = [al, ap];
    const bobs = [bl, bp];
    for (const side of alices) await side.run(`app.syncUsername('Alice');`);
    for (const side of bobs) await side.run(`app.syncUsername('Bob');`);
    const pair = [alice.userId, bob.userId].sort().join('_');
    const state = { pair };

    await t.test('the app runs as the logical user', async () => {
      for (const [side, who] of [
        [al, alice],
        [ap, alice],
        [bl, bob],
        [bp, bob],
      ]) {
        const found = await side.run(
          `return { user: app.userId, device: app.deviceId };`,
        );
        assert.equal(found.user, who.userId);
        assert.match(found.device, /^[0-9a-f]{64}$/);
        assert.notEqual(found.device, found.user);
      }
    });

    await t.test('a public message names the user everywhere', async () => {
      const id = await ap.run(
        chatScript(`return chatSend(app.chat, 'public hello');`),
      );
      await explain(sides, () =>
        everywhere(
          sides,
          hasMessage(
            home,
            id,
            `(record) => record.author === '${alice.userId}'`,
          ),
        ),
      );
    });

    await t.test('a request from one device opens it on all four', async () => {
      await al.run(
        `app.selectDirect('${bob.userId}');
        await app.updateContactRequest('requested', '${bob.userId}');`,
      );
      await explain(sides, () =>
        bp.wait(
          `const item = app.directList.get('${pair}');
          return item?.state === 'incoming' && !item.blocked;`,
          WAIT,
        ),
      );
      await bp.run(
        `app.selectDirect('${alice.userId}');
        await app.updateContactRequest('accepted', '${alice.userId}');`,
      );
      await explain(sides, () =>
        everywhere(
          sides,
          `const items = await app.api.direct.list();
          const item = items[0];
          return items.length === 1 && item.conversation === '${pair}' &&
            item.state === 'open' && item.sent &&
            app.directList.size === 1 &&
            app.directList.get('${pair}')?.state === 'open';`,
        ),
      );
    });

    await t.test('each side sees one remote contact and chat', async () => {
      for (const [side, other] of [
        [al, bob],
        [ap, bob],
        [bl, alice],
        [bp, alice],
      ]) {
        const found = await side.run(
          `const list = app.listContacts();
          return { remote: list.filter(
              (item) => item.peer === '${other.userId}').length,
            devices: list.filter((item) => item.peer === app.deviceId ||
              item.peer === app.userId ||
              ${JSON.stringify(PEERS)}.includes(item.peer)).length,
            chats: [...app.directList.keys()],
            list: app.directList.size };`,
        );
        assert.equal(found.remote, 1);
        assert.equal(found.devices, 0);
        assert.equal(found.chats.length, 1);
        assert.equal(found.list, 1);
        state.pair = found.chats[0];
      }
      assert.equal(state.pair, pair);
    });

    await t.test('a message shows on every device with states', async () => {
      state.id = await write(ap, state.pair, 'hello from the phone');
      await everywhere(
        sides,
        hasMessage(
          state.pair,
          state.id,
          `(r) => r.content === 'hello from the phone' &&
            r.author === '${alice.userId}'`,
        ),
      );
      await ap.wait(
        `return ['sent', 'read'].includes(
          app.statusOf(app.recordOf('${state.id}')));`,
        WAIT,
      );
      await bl.run(`app.selectChat('${state.pair}'); return true;`);
      await bl.wait(
        `return [...document.querySelectorAll('.message .content')]
          .some((node) => node.textContent.includes('hello from the phone'));`,
        30000,
      );
    });

    const checkPrivate = async (content) => {
      const names = await fs.readdir(server.xxiiData, { recursive: true });
      for (const name of names) {
        const file = path.join(server.xxiiData, name);
        if (!(await fs.stat(file)).isFile()) continue;
        const text = await fs.readFile(file, 'latin1');
        assert.equal(text.includes(content), false, file);
      }
    };

    await t.test('the server files hold no message plaintext', async () => {
      await checkPrivate('hello from the phone');
    });

    await t.test('a failed durable send keeps the composer draft', async () => {
      const draft = 'keep this until the worker accepts it';
      await ap.run(`
        const unit = app.api.chat;
        const send = unit.send;
        const failure = Promise.withResolvers();
        unit.send = (...args) => {
          unit.send = send;
          window.testFailedSend = failure.reject;
          return failure.promise;
        };
        return true;`);
      await ap.run(send(state.pair, draft));
      await ap.wait(`return Boolean(window.testFailedSend);`);
      const pending = await ap.run(
        chatScript(`return { draft: chatComposer.input.value,
          visible: Boolean(chatFind(${JSON.stringify(draft)})) };`),
      );
      assert.deepEqual(pending, { draft: '', visible: false });
      await ap.run(`
        window.testFailedSend(new Error('simulated storage failure'));
        delete window.testFailedSend;
        return true;`);
      await ap.wait(
        `return chatComposer.input.value === ${JSON.stringify(draft)};`,
      );
      await write(ap, state.pair, draft);
      await ap.wait(`return chatComposer.input.value === '';`);
    });

    await t.test('only the author user edits', async () => {
      for (const side of sides) {
        await side.run(`app.selectChat('${state.pair}'); return true;`);
        await side.wait(`return app.chat === '${state.pair}';`);
      }
      for (const side of alices) {
        const own = await side.run(
          `return Boolean(app.editableRecord('${state.id}'));`,
        );
        assert.equal(own, true, 'the author edits on every own device');
      }
      for (const side of bobs) {
        const other = await side.run(
          `return Boolean(app.editableRecord('${state.id}'));`,
        );
        assert.equal(other, false, 'the other user does not edit');
      }
      await al.run(
        `app.itemOf('${state.id}').querySelector('.more').click();
        app.menuElement.querySelector('[data-action="edit"]').click();
        const editor = app.itemOf('${state.id}')
          .querySelector('.message-editor textarea');
        editor.value = 'edited on the laptop';
        editor.form.requestSubmit();
        return true;`,
      );
      await everywhere(
        sides,
        hasMessage(
          state.pair,
          state.id,
          `(r) => r.content === 'edited on the laptop'`,
        ),
      );
      await bp.run(
        `const chat = app.scopeOf('${state.pair}');
        const body = { content: 'hijacked', edited: Date.now() };
        const target = '${state.id}';
        await app.api.chat.send({ chat, type: 'edit', target, body })
          .catch(() => null);
        return true;`,
      );
      await quiet(3000);
      await everywhere(
        sides,
        hasMessage(
          state.pair,
          state.id,
          `(r) => r.content === 'edited on the laptop'`,
        ),
        5000,
      );
    });

    await t.test('one vote and one reaction per user', async () => {
      const poll = 'Lunch?\n\n- [ ] Pizza\n- [ ] Sushi';
      state.poll = await write(ap, state.pair, poll);
      await everywhere(sides, hasMessage(state.pair, state.poll, `() => true`));
      const box = `app.itemOf('${state.poll}')?.querySelector('.vote-choice')`;
      const cast = async (side, checked = true) => {
        await side.wait(`return Boolean(${box});`);
        await side.run(`const box = ${box};
          if (box.checked !== ${checked}) box.click();
          return true;`);
      };
      await cast(ap);
      await cast(al);
      await cast(bl);
      const tally = (count) => `const { votesOf } = await import('/voting.js');
        const replica = app.windowOf('${state.pair}');
        const votes = votesOf(replica, '${state.pair}', app.userId);
        const found = votes.get('${state.poll}') ?? [];
        const pizza = found.find((item) => item.label === 'Pizza');
        return pizza?.count === ${count};`;
      await everywhere(sides, tally(2));
      await quiet(2000);
      await everywhere(sides, tally(2), 5000);
      const active = await ap.run(
        chatScript(`return chatEntries('vote')
          .filter((item) => item.active === true).length;`),
      );
      assert.equal(active, 2);
      await cast(bl, false);
      await everywhere(sides, tally(1));
      const react = `app.itemOf('${state.id}').querySelector('.more').click();
        app.menuElement.querySelector('[data-reaction="like"]').click();
        return true;`;
      await ap.run(react);
      await bl.run(react);
      await everywhere(
        sides,
        `const chat = await import('/chat.js');
        const replica = app.windowOf('${state.pair}');
        const found = chat.reactionsOf(replica, '${state.pair}');
        return found.get('${state.id}')?.get('like')?.size === 2;`,
      );
    });

    await t.test('read state follows the user across devices', async () => {
      for (const side of bobs) await harness.openChat(browser, side.tab, home);
      const id = await write(ap, state.pair, 'read on the other phone');
      await everywhere(bobs, hasMessage(state.pair, id, '() => true'));
      const unread = `app.unreadOf('${state.pair}')`;
      await bl.wait(`return ${unread} > 0;`, WAIT);
      await browser.request('Page.bringToFront', {}, bp.tab);
      await bp.run(`
        const selector = '.nav-item[data-peer="${alice.userId}"]';
        const row = document.querySelector(selector);
        row.click(); return true;`);
      await bp.wait(`return !document.hidden && Boolean(app.itemOf('${id}'));`);
      const status = `app.statusOf(app.recordOf('${id}'))`;
      await al.wait(`return ${status} === 'read';`, WAIT);
      const failed = await al.run(`
        const message = app.recordOf('${id}');
        return app.statusOf({ ...message, code: 'chat/copy' });`);
      assert.equal(failed, 'read · copy failed');
      await bl.wait(`return ${unread} === 0;`, WAIT);
    });

    await t.test('the author deletes on another device', async () => {
      await al.run(`
        if (app.chat !== '${state.pair}') app.selectChat('${state.pair}');
        app.itemOf('${state.id}').querySelector('.more').click();
        app.menuElement.querySelector('[data-action="delete"]').click();
        document.querySelector('xxii-confirm .confirm-action')?.click();
        return true;`);
      await everywhere(
        sides,
        hasMessage(
          state.pair,
          state.id,
          `(record) => typeof record.deleted === 'number'`,
        ),
      );
    });

    await t.test(
      'an offline recipient can open a protected attachment',
      async () => {
        const navigate = async (side, url) => {
          await browser.request('Page.navigate', { url }, side.tab);
          await harness.waitHref(browser, side.tab, url);
        };
        const rejoin = async (side) => {
          await navigate(side, `${ORIGIN}/`);
          await harness.untilLoaded(browser, side.tab);
          await side.wait(READY, 60000);
        };
        for (const side of bobs) await navigate(side, 'about:blank');
        await quiet(1500);
        await ap.run(`app.selectChat('${state.pair}');`);
        const folder = harness.temporary(t, 'xxii-attach-');
        const name = path.join(folder, FILE_NAME);
        const file = await fs.open(name, 'w');
        try {
          await file.truncate(FILE_LENGTH);
          await file.write(FILE_MARKER, 0, 'utf8');
        } finally {
          await file.close();
        }
        const call = (method, args) => browser.request(method, args, ap.tab);
        const { root } = await call('DOM.getDocument', { depth: 0 });
        const { nodeId } = await call('DOM.querySelector', {
          nodeId: root.nodeId,
          selector: 'xxii-chat-composer input[type="file"]',
        });
        await call('DOM.setFileInputFiles', { files: [name], nodeId });
        await ap.wait(`return app.pendingOf('${state.pair}').length === 1;`);
        await allowLargeFile(ap);
        const id = await write(
          ap,
          state.pair,
          'sent while you were away',
          WAIT,
        );
        await ap.wait(
          chatScript(`const { sending } = await app.api.protectedfiles.state();
          const files = chatEntries('file').filter((file) =>
            file.message === '${id}' && file.blob &&
            file.size === ${FILE_LENGTH});
          return chatConfirmed('sent while you were away') &&
            files.length === 1 && sending.length === 0;`),
          WAIT,
        );
        await navigate(ap, 'about:blank');
        state.back = bobs;
        for (const side of state.back) await rejoin(side);
        await everywhere(
          state.back,
          `return [...app.directList.values()].some(
          (item) => item.state === 'open');`,
        );
        await everywhere(
          state.back,
          hasMessage(state.pair, id, `(r) => r.content.includes('away')`),
        );
        for (const side of state.back) {
          await side.run(`app.selectChat('${state.pair}');`);
          await side.wait(`return app.itemOf('${id}')?.textContent
          .includes('${FILE_NAME}');`);
        }
        const result = await state.back[0].run(`
        const { fileUrlOf } = await import('/file-playback.js');
        const file = app.view.attachments.get('${id}')[0];
        const { blob, name, scope, mime, size, message } = file;
        const url = fileUrlOf(blob, name, scope, mime, size, message);
        const reply = await fetch(url, {
          headers: { Range: 'bytes=0-${FILE_MARKER.length - 1}' },
        });
        const wrong = new URL(url, location.origin);
        wrong.searchParams.delete('chat');
        const personal = await fetch(wrong);
        const expected = reply.headers.get('Content-Range');
        return { url, status: reply.status, text: await reply.text(),
          expected, wrong: personal.status };`);
        assert.equal(result.status, 206);
        assert.equal(result.text, FILE_MARKER);
        assert.equal(
          result.expected,
          `bytes 0-${FILE_MARKER.length - 1}/${FILE_LENGTH}`,
        );
        assert.equal(result.wrong, 404);
        state.file = result.url;
        if (LARGE_ATTACHMENT) {
          const reader = state.back[0];
          await allowLargeFile(reader);
          await reader.run(`
            window.testFileReceived = null;
            async function receive() {
              const response = await fetch(${JSON.stringify(result.url)});
              if (!response.ok) throw new Error(String(response.status));
              let bytes = 0;
              for await (const part of response.body) bytes += part.length;
              window.testFileReceived = bytes;
            }
            receive().catch((error) => {
              window.testFileReceived = error.message;
            });
            return true;`);
          await reader.wait(`return window.testFileReceived !== null;`, WAIT);
          assert.equal(
            await reader.run('return window.testFileReceived;'),
            FILE_LENGTH,
          );
        }
        const binaries = path.join(
          server.xxiiData,
          'globalstorage',
          'binaries',
        );
        const names = await fs.readdir(binaries, { recursive: true });
        const blobs = names.filter((name) => {
          const [namespace, folder, body] = name.split(path.sep);
          return (
            namespace === 'files' &&
            folder === 'bodies' &&
            /^[a-f0-9-]{36}\.bin$/.test(body)
          );
        });
        assert.ok(blobs.length >= Math.ceil(FILE_LENGTH / DEFAULT_CHUNK));
        let ciphertextSize = 0;
        for (const name of blobs) {
          const bytes = await fs.readFile(path.join(binaries, name));
          ciphertextSize += bytes.length;
          assert.equal(bytes.includes(FILE_MARKER), false);
          assert.equal(bytes.includes(FILE_NAME), false);
        }
        assert.ok(ciphertextSize >= FILE_LENGTH);
        await rejoin(ap);
      },
    );

    await t.test('a third user cannot join the conversation', async () => {
      const eveSide = await laptopE.openMember();
      const eve = await userOf(eveSide);
      assert.equal(new Set([alice.userId, bob.userId, eve.userId]).size, 3);
      const found = await eveSide.run(
        `const list = await app.api.direct.list();
        const { pairOf } = await import('/pair.js');
        const denied = async (pair) => {
          try {
            const chat = 'direct:' + pair;
            await app.api.chat.page({ chat, around: '${state.id}' });
            return '';
          } catch (error) {
            return error.message;
          }
        };
        const own = await denied(pairOf(app.userId, '${alice.userId}'));
        const other = await denied('${state.pair}');
        return { count: list.length, own, other,
          chats: app.directList.size };`,
      );
      const detail = JSON.stringify(found);
      assert.equal(found.count, 0, detail);
      const refusal = 'Not a chat of this account';
      assert.equal(found.own, refusal, detail);
      assert.equal(found.other, refusal, detail);
      assert.equal(found.chats, 0, detail);
      const served = await eveSide.run(`return (await fetch(
        ${JSON.stringify(state.file)})).status;`);
      assert.equal(served, 404);
    });

    await t.test('blocking a user stops the new messages', async () => {
      const [backLaptop] = state.back;
      await backLaptop.run(`app.toggleBlock('${alice.userId}'); return true;`);
      await everywhere(
        state.back,
        `const item = [...app.directList.values()][0];
        return item?.blocked === true;`,
      );
      await ap.run(send(state.pair, 'after the block'));
      await quiet(6000);
      for (const side of state.back) {
        const seen = await side.run(
          chatScript(`return chatEntries('message', '${state.pair}')
            .some((record) => record.content === 'after the block');`),
        );
        assert.equal(seen, false);
      }
    });

    await t.test(
      'unknown private chats stay out of public storage',
      async () => {
        await harness.openChat(browser, al.tab, home);
        const result = await al.run(
          chatScript(`const { pairOf } = await import('/pair.js');
        const own = pairOf(app.userId, 'f'.repeat(64));
        const other = pairOf('c'.repeat(64), 'd'.repeat(64));
        const body = { content: 'do not publish', nick: 'Alice', timestamp: 1 };
        const denials = await Promise.all([own, other].map(async (pair) => {
          try {
            const chat = 'direct:' + pair;
            await app.api.chat.send({ chat, type: 'message', body });
            return false;
          } catch {
            return app.loadedWindow(pair) === null;
          }
        }));
        const leaked = Boolean(chatFind('do not publish'));
        return { refused: denials.every(Boolean), leaked };`),
        );
        await checkPrivate('do not publish');
        assert.deepEqual(result, { refused: true, leaked: false });
      },
    );
  },
);

test(
  'a linked full device shows the whole direct chat offline',
  { timeout: 240000 },
  async (t) => {
    const server = await startCallServer(t);
    const browser = await launch(t, []);
    const first = await installation(t, browser, PEERS[0]);
    const second = await installation(t, browser, PEERS[1]);
    const linked = await installation(t, browser, PEERS[2]);
    const alice = await first.openMember();
    const bob = await second.openMember();
    const a = await userOf(alice);
    const b = await userOf(bob);
    const pair = await harness.establishDirect(browser, alice.tab, bob.tab);
    const scope = `direct:${pair}`;
    await alice.run(`
    for (let i = 1; i <= 101; i++) {
      const timestamp = i === 101 ? 1 : 86400000 + i;
      const body = { nick: 'alice', content: 'line ' + i, timestamp };
      await app.api.chat.send({ chat: '${scope}', type: 'message', body });
    }
    return true;`);
    await bob.wait(
      `const { items } = await app.api.chat.summary({ chats: ['${scope}'] });
    return items[0]?.head.shown === 101;`,
      WAIT,
    );
    const { joiner } = await link(bob, linked, b);
    await joiner.wait(
      `return app.directList.get('${pair}')?.state === 'open';`,
    );
    await joiner.run(`app.openSettings('storage'); return true;`);
    await joiner.wait(`return !app.settings.storage.isCounting;`);
    const progress = '1 of 1 direct chats complete';
    await joiner.wait(
      `return app.settings.storage.textContent
        .replace(/[\\u2068\\u2069]/g, '').includes('${progress}');`,
      60000,
    );
    await harness.stopServer(server);
    await joiner.wait(
      `return (await app.api.identity.upstream()).state !== 'authenticated';`,
    );
    await joiner.run(
      `app.closeSettings(); app.selectDirect('${a.userId}'); return true;`,
    );
    await joiner.wait(`return app.loadedWindow('${pair}')?.more.before;`);
    assert.equal(await joiner.run('return app.loadOlder();'), true);
    const rows = await joiner.run(`
    return [...document.querySelectorAll('.message .content')].map(
      (node) => node.textContent.trim());
  `);
    const ordered = Array.from({ length: 100 }, (_, i) => `line ${i + 1}`);
    assert.deepEqual(rows, ['line 101', ...ordered]);
    const days = await joiner.run(
      `return app.chatMessages.querySelectorAll('.day-label').length;`,
    );
    assert.equal(days, 2);
    const found = await joiner.run(`
    const query = { chat: '${scope}', text: 'line 101' };
    const result = await app.api.chat.search(query);
    return result.items.map((item) => item.body.content);`);
    assert.deepEqual(found, ['line 101']);
  },
);
