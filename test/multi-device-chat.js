'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const harness = require('./harness.js');
const kit = require('./fixtures/multi-device/pairing-kit.js');
const { DEFAULT_CHUNK } = require('../application/static/file-manifest.js');
const {
  hostedEnvironment,
  createHostedChannel,
  selectHostedChannel,
} = require('./fixtures/hosted-channel.js');

const { ORIGIN, launch, startCallServer } = harness;
const { READY, DIALOG, installation, click } = kit;
const { approve, isUser, isUpstream, userOf } = kit;

const PEERS = [
  '00000000-0000-4000-8000-0000000000e1',
  '00000000-0000-4000-8000-0000000000e2',
  '00000000-0000-4000-8000-0000000000e3',
  '00000000-0000-4000-8000-0000000000e4',
  '00000000-0000-4000-8000-0000000000e5',
];
const PERSONAL_READY = `const state = await app.api.personal.state();
  return state.state === 'ready' && state.keys.keys > 0;`;
const WAIT = 120000;
const FILE_LENGTH = Number(process.env.XXII_ATTACHMENT_MB ?? 50) * 1024 ** 2;
const LARGE_ATTACHMENT = FILE_LENGTH > 1024 ** 3;
const FILE_MARKER = 'private attachment bytes';
const FILE_NAME = 'protected-sample.txt';
const FEED = {
  entity: 'feed',
  id: 'authorship-feed',
  name: 'Authorship feed',
  icon: '',
};

const link = async (admin, b, before) => {
  await admin.wait(PERSONAL_READY, 60000);
  await admin.run(`app.openPairing('link'); return true;`);
  await admin.wait(`return ${DIALOG}.querySelector('[data-p="link"]')
    ?.value.includes('#pair=');`);
  const text = await admin.run(
    `return ${DIALOG}.querySelector('[data-p="link"]').value;`,
  );
  const joiner = await b.open(text);
  await joiner.wait(READY, 60000);
  await joiner.wait(`return ${DIALOG}?.isOpen === true;`);
  await joiner.run(click('[data-act="join"]'));
  await approve(joiner, admin);
  await approve(admin, joiner);
  await joiner.wait(isUser(before.userId), 60000);
  await joiner.wait(isUpstream(before.userId), 60000);
  await joiner.wait(PERSONAL_READY, 90000);
  return { admin, joiner };
};

const withChat = (pair, body) =>
  `const PAIR = ${JSON.stringify(pair)};
  const replica = () => app.directs.get(PAIR)?.replica;\n${body}`;

const hasMessage = (pair, id, test) =>
  withChat(
    pair,
    `const record = replica()?.get(${JSON.stringify(id)});
    return Boolean(record) && (${test})(record);`,
  );

const send = (pair, text) => `
  const chat = ${JSON.stringify(pair)};
  if (app.chat !== chat) app.selectChat(chat);
  chatComposer.input.value = ${JSON.stringify(text)};
  chatComposer.input.dispatchEvent(new Event('input', { bubbles: true }));
  chatComposer.querySelector('#send-btn').click();
  return true;`;

const write = async (side, pair, text, timeout) => {
  await side.run(send(pair, text));
  const find = withChat(
    pair,
    `const view = replica();
    return [...(view?.keys('message') ?? [])].find((id) =>
      view.get(id).content === ${JSON.stringify(text)}) ?? '';`,
  );
  await side.wait(find, timeout);
  return side.run(find);
};

const everywhere = async (sides, body, ms = WAIT) => {
  for (const side of sides) await side.wait(body, ms);
};

const SNAPSHOT = `const list = (items) => items.map((item) =>
    [item.state, item.keys, item.sync, item.code, item.blocked]);
  return { ui: list([...app.directList.values()]),
    worker: list(await app.api.direct.list()),
    directs: app.directs.size, device: app.deviceId.slice(0, 6),
    bridge: Boolean(app.directChat) };`;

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
    const server = await startCallServer(t, {
      ...hostedEnvironment(FEED),
      XXII_PERSIST_PRIVATE_CIPHERTEXT: '1',
    });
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
    const startA = await laptopA.open(`${ORIGIN}/`);
    await startA.wait(READY, 60000);
    const alice = await userOf(startA);
    const startB = await laptopB.open(`${ORIGIN}/`);
    await startB.wait(READY, 60000);
    const bob = await userOf(startB);
    const pairA = await link(startA, phoneA, alice);
    const pairB = await link(startB, phoneB, bob);
    const [al, bl, bp] = [pairA.admin, pairB.admin, pairB.joiner];
    const ap = pairA.joiner;
    const sides = [al, ap, bl, bp];
    const alices = [al, ap];
    const bobs = [bl, bp];
    for (const side of alices) await side.run(`app.syncUsername('Alice');`);
    for (const side of bobs) await side.run(`app.syncUsername('Bob');`);
    const pair = [alice.userId, bob.userId].sort().join('_');
    const state = { pair };
    let publicMessage = '';

    const publicRecord = (id) => `app.replica.get('${id}')`;
    const authorMarker = (id) =>
      `app.messageList.querySelector('[data-id="${id}"] .author')`;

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

    await t.test(
      'unknown private chats stay out of public storage',
      async () => {
        const result = await al.run(`
        const { pairOf } = await import('/pair.js');
        const own = pairOf(app.userId, 'f'.repeat(64));
        const other = pairOf('c'.repeat(64), 'd'.repeat(64));
        const denials = await Promise.all([own, other].map(async (chat) => {
          try {
            await app.writeMessage(chat, 'do not publish', '', []);
            return false;
          } catch {
            return app.replicaOf(chat) === null;
          }
        }));
        const leaked = [...app.replica.keys('message')]
          .some((id) => app.replica.get(id).content === 'do not publish');
        return { refused: denials.every(Boolean), leaked };`);
        assert.deepEqual(result, { refused: true, leaked: false });
      },
    );

    await t.test('public authorship waits for known membership', async () => {
      publicMessage = await ap.run(
        `return app.writeMessage('general', 'public hello', '', []);`,
      );
      await ap.wait(`return Boolean(${publicRecord(publicMessage)}?.proof);`);
      await ap.run('await app.api.chat.flush();');
      await bl.run('await app.api.chat.flush();');
      await bl.wait(`return Boolean(${publicRecord(publicMessage)}?.proof);`);
      await bl.run(`app.selectChat('general'); return true;`);
      await bl.wait(
        `return ${authorMarker(publicMessage)}?.matches('.unverified');`,
      );
      const claim = await bl.run(
        `return app.trustOf({
          id: crypto.randomUUID(), chat: 'general', author: app.userId });`,
      );
      assert.equal(claim, 'unverified');
    });

    await t.test('a request from one device opens it on all four', async () => {
      await al.run(
        `app.selectDirect('${bob.userId}');
        await app.updateContactRequest('requested');`,
      );
      await bp.wait(
        `return app.directList.get('${pair}')?.state === 'incoming';`,
        WAIT,
      );
      await bp.run(
        `app.selectDirect('${alice.userId}');
        await app.updateContactRequest('accepted');`,
      );
      await explain(sides, () =>
        everywhere(
          sides,
          `const items = await app.api.direct.list();
          const item = items[0];
          return items.length === 1 && item.conversation === '${pair}' &&
            item.state === 'open' && item.keys >= 2 &&
            app.directs.size === 1 && app.directs.has('${pair}') &&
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
            chats: [...app.directs.keys()],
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
        withChat(
          state.pair,
          `return ['delivered', 'read'].includes(
            app.directChat.deliveryOf(PAIR, '${state.id}'));`,
        ),
        WAIT,
      );
      await bl.run(`app.selectChat('${state.pair}'); return true;`);
      await bl.wait(
        `return [...document.querySelectorAll('.message .content')]
          .some((node) => node.textContent.includes('hello from the phone'));`,
        30000,
      );
    });

    await t.test('the server files hold no message plaintext', async () => {
      const names = await fs.readdir(server.xxiiData, { recursive: true });
      let sealed = 0;
      for (const name of names) {
        const file = path.join(server.xxiiData, name);
        if (!(await fs.stat(file)).isFile()) continue;
        const text = await fs.readFile(file, 'latin1');
        assert.equal(text.includes('hello from the phone'), false, file);
        if (text.includes('"opaque-operation"')) sealed++;
      }
      assert.ok(sealed > 0, 'direct operations are sealed at rest');
    });

    await t.test('a failed durable send keeps the composer draft', async () => {
      const draft = 'keep this until the worker accepts it';
      await ap.run(`
        const unit = app.api.direct;
        const post = unit.post;
        const failure = Promise.withResolvers();
        unit.post = (...args) => {
          unit.post = post;
          window.testFailedSend = failure.reject;
          return failure.promise;
        };
        return true;`);
      await ap.run(send(state.pair, draft));
      await ap.wait(`return Boolean(window.testFailedSend);`);
      const pending = await ap.run(
        withChat(
          state.pair,
          `
        return { draft: chatComposer.input.value, visible:
          [...replica().keys('message')].some((id) =>
            replica().get(id).content === ${JSON.stringify(draft)}) };`,
        ),
      );
      assert.deepEqual(pending, { draft, visible: false });
      await ap.run(`
        window.testFailedSend(new Error('simulated storage failure'));
        delete window.testFailedSend;
        return true;`);
      await ap.wait(`return !app.sending.has('${state.pair}');`);
      assert.equal(await ap.run('return chatComposer.input.value;'), draft);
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
      const forged = await bp.run(
        `try {
          await app.api.direct.edit({ peer: '${alice.userId}',
            id: '${state.id}', fields: { content: 'hijacked' } });
          return 'accepted';
        } catch (error) { return error.message; }`,
      );
      assert.equal(forged, 'personal/invalid');
      await quiet(1500);
      await al.wait(
        hasMessage(
          state.pair,
          state.id,
          `(r) => r.content === 'edited on the laptop'`,
        ),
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
        const replica = app.directs.get('${state.pair}').replica;
        const votes = votesOf(replica, '${state.pair}', app.userId);
        const found = votes.get('${state.poll}') ?? [];
        const pizza = found.find((item) => item.label === 'Pizza');
        return pizza?.count === ${count};`;
      await everywhere(sides, tally(2));
      await quiet(2000);
      await everywhere(sides, tally(2), 5000);
      const active = await ap.run(
        `const replica = app.directs.get('${state.pair}').replica;
        return [...replica.keys('vote')].filter(
          (id) => replica.get(id).active === true).length;`,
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
        const replica = app.directs.get('${state.pair}').replica;
        const found = chat.reactionsOf(replica, '${state.pair}');
        return found.get('${state.id}')?.get('like')?.size === 2;`,
      );
    });

    await t.test('public records carry verifiable authorship', async () => {
      const id = publicMessage;
      await bl.run(`app.selectChat('general'); return true;`);
      await bl.wait(
        `return ${authorMarker(id)}?.matches('.unverified') === false;`,
      );
      const verify = (side) =>
        side.run(
          `const record = app.replica.get('${id}');
          const found = await app.api.authorship.verify({
            proof: record.proof, entity: 'message', id: '${id}', record });
          return { trust: found.trust, user: found.userId ?? '' };`,
        );
      await everywhere(sides, `return Boolean(${publicRecord(id)}?.proof);`);
      for (const side of sides) {
        const found = await verify(side);
        assert.equal(found.trust, 'verified');
        assert.equal(found.user, alice.userId);
      }
      const forged = await bl.run(
        `const record = { ...app.replica.get('${id}'), author: app.userId };
        const found = await app.api.authorship.verify({
          proof: record.proof, entity: 'message', id: '${id}', record });
        const before = app.replica.get('${id}').author;
        let mutation = '';
        try {
          await app.api.chat.assign({ entity: 'message', target: '${id}',
            fields: { author: app.userId } });
        } catch (error) {
          mutation = error.message;
        }
        const { items } = await app.api.chat.read({ targets: ['${id}'] });
        return { trust: found.trust, kept: items[0]?.value?.author,
          mutation, before };`,
      );
      assert.equal(forged.trust, 'unverified');
      assert.equal(forged.mutation, 'hosting/mutation');
      assert.equal(forged.kept, alice.userId);
      assert.equal(forged.before, alice.userId);
    });

    await t.test(
      'feed articles and forwarded messages acquire proofs',
      async () => {
        const feed = FEED.id;
        await createHostedChannel(browser, ap.tab, FEED);
        await selectHostedChannel(browser, bl.tab, FEED);
        const records = await ap.run(
          `const feed = '${feed}';
        app.prove(app.replica, 'feed', feed);
        const post = await app.writePost(feed, 'Proven article', []);
        const source = app.replica.get('${publicMessage}');
        const forward = await app.forwardOne(app.replica, 'general',
          { ...source, id: '${publicMessage}' }, []);
        return { post, forward };`,
        );
        const { post, forward } = records;
        for (const id of [feed, post, forward]) {
          assert.equal(typeof id, 'string');
          await bl.wait(`return Boolean(${publicRecord(id)}?.proof);`);
        }
        await bl.run(`app.selectChat('${feed}'); return true;`);
        const card = `app.messageList.querySelector(
          '[data-id="${post}"] .nick')`;
        await bl.wait(`return ${card}?.matches('.unverified') === false;`);
        await bl.run(`app.openArticle('${post}'); return true;`);
        const article = `app.messageList.querySelector('.post-article .nick')`;
        await bl.wait(`return ${article}?.matches('.unverified') === false;`);
      },
    );

    await t.test('read state follows the user across devices', async () => {
      for (const side of bobs) await side.run(`app.selectChat('general');`);
      const id = await write(ap, state.pair, 'read on the other phone');
      await everywhere(bobs, hasMessage(state.pair, id, '() => true'));
      await browser.request('Page.bringToFront', {}, bp.tab);
      await bp.run(`
        const selector = '.nav-item[data-peer="${alice.userId}"]';
        const row = document.querySelector(selector);
        row.click(); return true;`);
      await bp.wait(`return !document.hidden && Boolean(app.itemOf('${id}'));`);
      const delivery = `app.directChat.deliveryOf('${state.pair}',
        '${id}') === 'read'`;
      try {
        await al.wait(`return ${delivery};`, WAIT);
      } catch (error) {
        const found = await al.run(
          `const view = app.directs.get('${state.pair}')?.view;
          return [...view?.delivery ?? []];`,
        );
        error.message += JSON.stringify(found);
        throw error;
      }
      await bl.wait(
        `return (app.readAt.get('${state.pair}') ?? 0) > app.since;`,
        WAIT,
      );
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
        const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-attach-'));
        t.after(() => fs.rm(folder, { recursive: true, force: true }));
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
          `
        const state = await app.api.protectedfiles.state({
          conversation: '${state.pair}',
        });
        return state.files?.complete === 1 && state.pending === 0;`,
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
        const file = app.view.attachments.get('${id}')[0];
        const { url } = await app.api.protectedfiles.url({
          conversation: '${state.pair}', fileId: file.fileId,
        });
        const reply = await fetch(url, {
          headers: { Range: 'bytes=0-${FILE_MARKER.length - 1}' },
        });
        const wrong = new URL(url, location.origin);
        wrong.searchParams.delete('conversation');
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
            /^opaque-[a-f0-9]{64}$/.test(namespace) &&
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
      const eveSide = await laptopE.open(`${ORIGIN}/`);
      await eveSide.wait(READY, 60000);
      const eve = await userOf(eveSide);
      assert.equal(new Set([alice.userId, bob.userId, eve.userId]).size, 3);
      const found = await eveSide.run(
        `const list = await app.api.direct.list();
        let code = '';
        try {
          await app.api.direct.query({ peer: '${alice.userId}' });
        } catch (error) { code = error.message; }
        let other = '';
        try {
          await app.api.direct.query({ conversation: '${state.pair}' });
        } catch (error) { other = error.message; }
        return { count: list.length, code, other,
          chats: app.directs.size };`,
      );
      const detail = JSON.stringify(found);
      assert.equal(found.count, 0, detail);
      assert.equal(found.code, 'direct/closed', detail);
      assert.equal(found.other, 'direct/closed', detail);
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
          `const replica = app.directs.get('${state.pair}').replica;
          return [...replica.keys('message')].some(
            (id) => replica.get(id).content === 'after the block');`,
        );
        assert.equal(seen, false);
      }
    });
  },
);
