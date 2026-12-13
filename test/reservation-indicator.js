'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const harness = require('./harness.js');

const { ORIGIN, launch } = harness;

const FAKE = `
  const holds = [];
  const shows = [];
  const state = { released: 0 };
  app.reservations = {
    hold: async (target, show) => {
      holds.push(target);
      shows.push(show);
      show(['Reserved by Phone until 09:05', 'Being edited on Laptop']);
      return { release: async () => { state.released++; } };
    },
  };
  window.__holds = { holds, shows, state };
  return true;
`;

test('edit forms show reservations and never block saving', async (t) => {
  await harness.startCallServer(t, { XXII_HOSTED: 'hosted:chat:general' });
  const browser = await launch(t);
  const state = { session: '' };
  const run = (body) => harness.run(browser, state.session, body);
  const wait = (body) => harness.wait(browser, state.session, body, 30000);
  const created = await browser.request('Target.createTarget', {
    url: `${ORIGIN}/`,
  });
  const attach = { targetId: created.targetId, flatten: true };
  const target = await browser.request('Target.attachToTarget', attach);
  const { sessionId: session } = target;
  state.session = session;
  await browser.request('Runtime.enable', {}, session);
  await browser.request('Page.enable', {}, session);
  await harness.untilLoaded(browser, session);
  await wait('return Boolean(app.replica?.get("general"));');

  await run(`app.username = 'ada';
    app.writeMessage(app.chat, 'reserved line', undefined, []);
    return true;`);
  await wait(`return [...app.replica.keys('message')].length === 1;`);
  const id = await run(`return [...app.replica.keys('message')][0];`);
  await wait(`app.render(); return Boolean(app.itemOf('${id}'));`);

  await t.test(
    'the worker holds a real reservation while editing',
    async () => {
      await run(`app.startEdit('${id}'); return true;`);
      await wait(`return Boolean(app.claims?.get('edit')?.handle);`);
      await run(`app.cancelEdit(); return true;`);
      assert.equal(await run(`return app.claims.size;`), 0);
    },
  );

  await run(FAKE);

  await t.test('the message form shows other registrations', async () => {
    await run(`app.startEdit('${id}'); return true;`);
    const note = await run(`
      const node = app.itemOf('${id}').querySelector('.edit-note');
      return [node.hidden, node.textContent];`);
    assert.deepEqual(note, [
      false,
      'Reserved by Phone until 09:05. Being edited on Laptop',
    ]);
    const held = await run('return window.__holds.holds;');
    assert.deepEqual(held, [
      { entity: 'message', scope: 'hosted:chat:general', id },
    ]);
    const buttons = await run(`
      const form = app.itemOf('${id}').querySelector('.message-editor');
      return [...form.querySelectorAll('button')].map((b) => b.disabled);`);
    assert.deepEqual(buttons, [false, false]);
    await run(`
      const row = app.itemOf('${id}');
      const input = row.querySelector('.message-editor textarea');
      input.value = 'edited while reserved';
      input.dispatchEvent(new KeyboardEvent('keydown',
        { key: 'Enter', bubbles: true }));
      return true;`);
    await wait(
      `return app.replica.get('${id}')?.content === 'edited while reserved';`,
    );
    await wait(`return window.__holds.state.released === 1;`);
    assert.equal(
      await run(`return app.messageList.querySelector('.edit-note') === null ||
        app.messageList.querySelector('.edit-note').hidden;`),
      true,
    );
  });

  await t.test('the description form shows other registrations', async () => {
    await run(`app.editDescription(); return true;`);
    const note = await run(`
      const node = document.querySelector('#topic-note');
      return [node.classList.contains('hidden'), node.textContent];`);
    assert.deepEqual(note, [
      false,
      'Reserved by Phone until 09:05. Being edited on Laptop',
    ]);
    const held = await run('return window.__holds.holds.at(-1);');
    assert.deepEqual(held, {
      entity: 'chat',
      scope: 'hosted:chat:general',
      id: 'general',
    });
    assert.equal(
      await run(`return document.querySelector('#topic-input')
        .disabled === true;`),
      false,
    );
    await run(`app.closeDescription(); return true;`);
    assert.equal(await run(`return window.__holds.state.released;`), 2);
    assert.equal(
      await run(`return document.querySelector('#topic-note')
        .classList.contains('hidden');`),
      true,
    );
  });

  await t.test(
    'the description form releases when it loses focus',
    async () => {
      await run(`app.editDescription(); return true;`);
      await wait(`return window.__holds.holds.length === 3;`);
      await run(`document.querySelector('#topic-input')
      .dispatchEvent(new FocusEvent('blur')); return true;`);
      await wait(`return window.__holds.state.released === 3;`);
      assert.equal(await run(`return app.claims.size;`), 0);
      assert.equal(
        await run(`return document.querySelector('#topic-note')
        .classList.contains('hidden');`),
        true,
      );
    },
  );

  await t.test('a closed form leaves the next note alone', async () => {
    const note = await run(`app.startEdit('${id}');
      const closed = window.__holds.shows.at(-1);
      app.cancelEdit();
      app.startEdit('${id}');
      closed([]);
      const node = app.itemOf('${id}').querySelector('.edit-note');
      const shown = [node.hidden, node.textContent];
      app.cancelEdit();
      return shown;`);
    assert.deepEqual(note, [
      false,
      'Reserved by Phone until 09:05. Being edited on Laptop',
    ]);
  });

  await t.test('leaving the page releases what is held', async () => {
    await wait(`return window.__holds.state.released ===
      window.__holds.holds.length;`);
    await run(`app.startEdit('${id}'); return true;`);
    const held = await run(`const { holds, state } = window.__holds;
      return holds.length - state.released;`);
    assert.equal(held, 1);
    await run(`window.dispatchEvent(new Event('pagehide')); return true;`);
    await wait(`return window.__holds.state.released ===
      window.__holds.holds.length;`);
  });
});
