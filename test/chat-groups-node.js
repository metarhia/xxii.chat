'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { foundChat } = require('./fixtures/chat-found.js');
const { HOVER_SETTINGS, chatScript } = require('./fixtures/chat-tab.js');

const { launch, startCallServer, establishDirect } = harness;

const EARLY = 'Messages from before you joined are not available';
const ACCEPT = 'Accept this group to see its messages.';

const q = JSON.stringify;

test('groups with a node', { timeout: 300000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t, [`--blink-settings=${HOVER_SETTINGS}`]);

  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body, ms = 30000) =>
    harness.wait(browser, session, body, ms);

  const open = async (nick) => {
    const { sessionId } = await harness.openAs(t, browser, nick);
    return sessionId;
  };

  const ann = await open('ann');
  const bob = await open('bob');
  const eve = await open('eve');
  const userOf = (session) => run(session, 'return app.userId;');
  const [bobId, eveId] = await Promise.all([bob, eve].map(userOf));
  await establishDirect(browser, ann, bob);

  const create = async (name, kind = 'group') => {
    const chat = await foundChat(browser, ann, { kind, name });
    await wait(ann, `return app.groups.roleOf(${q(chat)}) === 'owner';`);
    return chat;
  };

  const addTo = (chat, userId, role = 'member') =>
    run(
      ann,
      `const add = [{ userId: ${q(userId)}, role: ${q(role)} }];
      const body = { add, remove: [] };
      return app.api.chat.send({ chat: ${q(chat)}, type: 'members', body });`,
    );

  const write = (session, chat, content, replyTo = '') =>
    run(
      session,
      chatScript(`return chatSend(${q(chat)}, ${q(content)},
        { replyTo: ${q(replyTo)} });`),
    );

  const select = async (session, chat) => {
    await run(session, `app.selectChat(${q(chat)}); return true;`);
    await wait(session, `return app.chat === ${q(chat)};`);
  };

  const rowOf = (text) =>
    `[...app.messageList.querySelectorAll('.message')].find((row) =>
      row.querySelector('.content')?.textContent === ${q(text)})`;

  const shown = (session, text) =>
    wait(session, `app.render(); return Boolean(${rowOf(text)});`);

  const confirm = (session) =>
    wait(
      session,
      `const action = document.querySelector('xxii-confirm .confirm-action');
      if (!action) return false;
      action.click();
      return true;`,
    );

  const bar = `document.querySelector('#contact-request')`;
  const groupRow = (chat) =>
    `document.querySelector('#group-list [data-id="${chat}"]')`;

  const accept = async (session, chat) => {
    await run(
      session,
      `${bar}.querySelector('[data-action="accept"]').click();`,
    );
    await wait(session, `return !app.groups.isRequest(${q(chat)});`);
  };

  const team = await create('Team');
  const general = await harness.general();
  await t.test('a request waits for Accept', async () => {
    await write(ann, team, 'hello team');
    await shown(ann, 'hello team');
    await addTo(team, eveId);
    await wait(eve, `return app.groups.isRequest(${q(team)});`);
    await wait(
      eve,
      `app.render();
    return ${groupRow(team)}?.querySelector('.time').textContent ===
      'request';`,
    );
    await select(eve, team);
    const request = await run(
      eve,
      `app.render();
    const texts = [...${bar}.querySelectorAll('p')]
      .map((node) => node.textContent);
    return { hidden: ${bar}.classList.contains('hidden'), texts,
      rows: app.messageList.querySelectorAll('.message').length,
      unread: app.unreadOf(${q(team)}) };`,
    );
    const [text, detail] = request.texts;
    assert.equal(text, ACCEPT);
    assert.match(detail.replace(/[\u2068\u2069]/g, ''), /^Added by @/);
    assert.deepEqual(
      [request.hidden, request.rows, request.unread],
      [false, 0, 0],
    );
    await accept(eve, team);
    await shown(eve, 'hello team');
    assert.equal(
      await run(eve, `return ${bar}.classList.contains('hidden');`),
      true,
    );
  });

  await t.test('a group of a contact waits for Accept', async () => {
    await addTo(team, bobId);
    await wait(bob, `return app.groups.roleOf(${q(team)}) === 'member';`);
    assert.equal(
      await run(bob, `return app.groups.isRequest(${q(team)});`),
      true,
    );
    await select(bob, team);
    const page = await run(
      bob,
      `return app.api.chat.page({ chat: ${q(team)} });`,
    );
    assert.deepEqual(page.items, []);
    await accept(bob, team);
    await shown(bob, 'hello team');
  });

  await t.test('an owner deletes a message of a member', async () => {
    const id = await write(bob, team, 'remove me');
    await shown(eve, 'remove me');
    await write(eve, team, 'a reply keeps it', id);
    await shown(bob, 'a reply keeps it');
    await select(ann, team);
    await shown(ann, 'remove me');
    const tools = await run(
      ann,
      `app.render();
      const tool = ${rowOf('remove me')}.querySelector('.tool.deletable');
      return Boolean(tool) && getComputedStyle(tool).display !== 'none';`,
    );
    assert.equal(tools, true);
    await run(ann, `app.deleteMessages([${q(id)}]); return true;`);
    await wait(ann, `return Boolean(document.querySelector('xxii-confirm'));`);
    const lines = await run(
      ann,
      `return document.querySelector('xxii-confirm .confirm-body')
        .textContent;`,
    );
    assert.ok(lines.includes('It goes for everybody in this chat.'), lines);
    await confirm(ann);
    await wait(
      bob,
      `app.render();
      const row = app.itemOf(${q(id)});
      return row?.classList.contains('deleted') &&
        row.querySelector('.note').textContent
          .replace(/[\\u2068\\u2069]/g, '') === 'message deleted by @ann';`,
    );
    await wait(
      ann,
      `return app.recordOf(${q(id)})?.markStatus === 'confirmed';`,
    );
    assert.equal(
      await run(eve, `return app.deleteMessages([${q(id)}]);`),
      false,
    );
  });

  await t.test('a closed group hides what came before joining', async () => {
    const vault = await create('Vault', 'closed');
    await write(ann, vault, 'secret before');
    await wait(ann, chatScript(`return chatConfirmed('secret before');`));
    await addTo(vault, bobId);
    await wait(bob, `return app.groups.roleOf(${q(vault)}) === 'member';`);
    await select(bob, vault);
    await accept(bob, vault);
    await wait(
      bob,
      `app.render();
      return app.messageList.textContent.includes(${q(EARLY)});`,
    );
    assert.equal(
      await run(
        bob,
        `return app.messageList.textContent.includes('secret before');`,
      ),
      false,
    );
    await write(ann, vault, 'after joining');
    await shown(bob, 'after joining');
  });

  await t.test('a member leaves and deletes the group', async () => {
    await select(bob, team);
    await run(bob, `app.groups.leave(${q(team)}); return true;`);
    await confirm(bob);
    await wait(bob, `return app.groups.stateOf(${q(team)}) === 'removed';`);
    const removed = await run(
      bob,
      `app.render();
      const actions = [...${bar}.querySelectorAll('button')]
        .map((node) => node.dataset.action);
      return { actions, writes: app.groups.canWrite(${q(team)}),
        kept: Boolean(${rowOf('hello team')}) };`,
    );
    const expected = { actions: ['delete'], writes: false, kept: true };
    assert.deepEqual(removed, expected);
    await run(bob, `${bar}.querySelector('[data-action="delete"]').click();`);
    await confirm(bob);
    await wait(
      bob,
      `app.render();
      return app.chat === ${q(general)} && !app.summaries.has(${q(team)}) &&
        ${groupRow(team)} === null;`,
    );
  });

  await t.test('leaving a request takes it from the device', async () => {
    const asked = await create('Asked');
    await addTo(asked, eveId);
    await wait(eve, `return app.groups.isRequest(${q(asked)});`);
    await select(eve, asked);
    await run(eve, `${bar}.querySelector('[data-action="leave"]').click();`);
    await confirm(eve);
    await wait(
      eve,
      `app.render();
      return !app.summaries.has(${q(asked)}) && ${groupRow(asked)} === null;`,
    );
    const after = await run(
      eve,
      `return document.querySelector('xxii-confirm') === null;`,
    );
    assert.equal(after, true);
  });

  await t.test('deleting a feed post keeps its comments', async () => {
    const feed = await create('News', 'feed');
    await addTo(feed, bobId, 'admin');
    const post = await run(
      ann,
      chatScript(`return chatPublish(app.chat, 'Title\\nBody');`),
    );
    await harness.openChat(browser, bob, feed);
    await harness.openChat(browser, eve, feed);
    await wait(bob, `return app.groups.roleOf(app.chat) === 'admin';`);
    const row = `app.itemOf(${q(post)})`;
    for (const tab of [ann, bob, eve]) {
      await wait(tab, `app.render(); return ${row}?.matches('.post');`);
    }
    const denied = `const items = app.menuItems(${row}, [false, false]);
      return !items.some((item) => item.action === 'delete') &&
        app.deletableRecords([${q(post)}]).length === 0;`;
    assert.equal(await run(eve, denied), true);
    const admin = `Object.defineProperty(app.access, 'isAdministrator',
      { value: true, configurable: true });
      try { ${denied} } finally { delete app.access.isAdministrator; }`;
    assert.equal(await run(eve, admin), true);
    const remove = async (tab) => {
      await run(
        tab,
        `${row}.querySelector('.more').click();
        app.menuElement.querySelector('[data-action="delete"]').click();`,
      );
      await confirm(tab);
    };
    await remove(ann);
    await wait(
      ann,
      `return ${row}.querySelector('.note')?.textContent ===
      'message deleted';`,
    );
    await run(ann, `${row}.querySelector('[data-action="restore"]').click();`);
    await wait(
      ann,
      `return ${row}.querySelector('.title')?.textContent ===
      'Title';`,
    );
    await run(bob, `${row}.click();`);
    await run(
      bob,
      chatScript(`return chatSend(app.chat, 'kept', { post: ${q(post)} });`),
    );
    await shown(bob, 'kept');
    await remove(bob);
    const deleted = `app.render();
      const row = ${row};
      return row?.classList.contains('deleted') && !row.querySelector('.more')
        && row.querySelector('.note').textContent
          .replace(/[\\u2068\\u2069]/g, '') ===
          'message deleted by a moderator';`;
    await wait(bob, deleted);
    await shown(bob, 'kept');
    await wait(eve, deleted);
    await run(eve, `${row}.querySelector('.replies').click();`);
    await shown(eve, 'kept');
    await wait(eve, deleted);
  });

  assert.deepEqual(browser.errors, []);
});
