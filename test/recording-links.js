'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');
const { fixture: capture } = require('./recording-edit-fixture.js');

const {
  ORIGIN,
  MEDIA_FLAGS,
  launch,
  startCallServer,
  READY_SW: READY,
} = harness;

const ROW = '.recordings-list .recording-item';

const library = (ids) => `
  const { RecordingWriter } = await import('/recorder.js');
  const capture = ${capture.toString()};
  const mime = 'video/webm;codecs=vp8';
  const program = await capture(mime, true);
  const writer = new RecordingWriter();
  let day = 1;
  try {
    for (const id of ${JSON.stringify(ids)}) {
      const started = Date.now() - 86400000 * day++;
      await writer.open(id, {
        title: 'Recording ' + id, chatName: '!general', started,
        extension: 'webm', mime, imported: true,
      });
      await writer.write(id, program, 60000);
      await writer.close(id, 60000);
    }
  } finally {
    writer.stop();
  }
  const prefix = new Uint8Array(await program.slice(0, 8).arrayBuffer());
  return { size: program.size, prefix: [...prefix] };
`;

const records = `
  const { startCall, endCall, startRecording } = await import('/chat.js');
  const now = Date.now();
  const mine = app.userId;
  const calls = ['one', 'two', 'three'];
  for (const [index, id] of calls.entries()) {
    await startCall(app.replica, {
      id: 'call-' + id, chat: 'general', host: mine, nick: 'alex',
      timestamp: now - 600000 + index * 1000,
    });
    await endCall(app.replica, 'call-' + id, {
      ended: now - 300000 + index * 1000, peak: 2, names: 'alex, sam',
    });
  }
  const recorded = [
    ['solo', 'call-one', mine, 'alex'],
    ['pair-a', 'call-two', mine, 'alex'],
    ['pair-b', 'call-two', mine, 'alex'],
    ['deleted', 'call-three', mine, 'alex'],
  ];
  for (const [index, [id, call, author, nick]] of recorded.entries()) {
    await startRecording(app.replica, {
      id, chat: 'general', call, author, nick,
      timestamp: now - 590000 + index * 1000,
      stopped: now - 400000 + index * 1000,
    });
  }
  await app.replica.flush();
  return true;
`;

const stranger = `
  const { startRecording } = await import('/chat.js');
  app.syncUsername('sam');
  const now = Date.now();
  await startRecording(app.replica, {
    id: 'stranger', chat: 'general', call: 'call-three', author: app.userId,
    nick: 'sam', timestamp: now - 587000, stopped: now - 397000,
  });
  await app.replica.flush();
  return app.userId;
`;

const links = `
  const read = (element) => Array.from(
    element.querySelectorAll('[data-action="watch-recording"]'),
    (button) => button.textContent);
  const texts = {};
  for (const card of app.messageList.querySelectorAll('.call-card')) {
    texts[card.dataset.id] = read(card);
  }
  return texts;
`;

test('recordings from the chat', { timeout: 240000 }, async (t) => {
  await startCallServer(t);
  const browser = await launch(t, MEDIA_FLAGS);
  const created = await browser.request('Target.createTarget', {
    url: 'about:blank',
  });
  const attach = { targetId: created.targetId, flatten: true };
  const { sessionId: session } = await browser.request(
    'Target.attachToTarget',
    attach,
  );
  await browser.request('Page.bringToFront', {}, session);
  const size = {
    width: 1280,
    height: 800,
    deviceScaleFactor: 1,
    mobile: false,
  };
  await browser.request('Emulation.setDeviceMetricsOverride', size, session);
  const init = { source: 'globalThis.__xxiiTestNick = "alex";' };
  await browser.request('Page.addScriptToEvaluateOnNewDocument', init, session);
  await browser.request('Page.navigate', { url: `${ORIGIN}/` }, session);
  await harness.wait(browser, session, READY, 30000);

  const run = (body) => harness.run(browser, session, body);
  const wait = (body, ms) => harness.wait(browser, session, body, ms);
  const closeLibrary = async () => {
    await run(`app.closeRecordings(); return true;`);
    await wait(`return !app.recordingsView.isOpen && app.pops === 0;`);
  };

  await run(`app.selectChat('general'); return true;`);
  await run(records);
  const guest = await harness.openPerson(t, browser);
  const author = await harness.run(browser, guest, stranger);
  await browser.request('Page.bringToFront', {}, session);
  const owner = await run(`await app.replica.flush(); return app.userId;`);
  assert.notEqual(author, owner);
  await wait(`return app.replica.get('stranger')?.author ===
    ${JSON.stringify(author)};`);
  await wait(`return app.messageList.querySelectorAll('.call-card').length
    >= 8;`);

  await t.test('no links while the library is empty', async () => {
    assert.deepEqual(await run(links), {
      'call-one': [],
      'call-two': [],
      'call-three': [],
      solo: [],
      'pair-a': [],
      'pair-b': [],
      stranger: [],
      deleted: [],
    });
  });

  const program = await run(library(['solo', 'pair-a', 'pair-b']));
  await run(`app.refreshRecordings(); return true;`);

  await t.test('notices and pills link to local recordings only', async () => {
    await wait(`return app.messageList.querySelectorAll(
      '[data-action="watch-recording"]').length === 5;`);
    assert.deepEqual(await run(links), {
      'call-one': ['▶ 1 recording'],
      'call-two': ['▶ 2 recordings'],
      'call-three': [],
      solo: ['▶ watch'],
      'pair-a': ['▶ watch'],
      'pair-b': ['▶ watch'],
      stranger: [],
      deleted: [],
    });
  });

  await t.test('the library is read once per render', async () => {
    const reads = await run(`
      const before = app.localRecordings;
      let count = 0;
      const original = app.localRecordings.has.bind(before);
      before.has = (id) => {
        count++;
        return original(id);
      };
      app.render();
      const after = app.messageList.querySelectorAll(
        '[data-action="watch-recording"]').length;
      return { count, after };
    `);
    assert.equal(reads.after, 5);
    assert.ok(reads.count <= 16, String(reads.count));
  });

  await t.test('a single link opens the screen and plays', async () => {
    await run(`document.querySelector(
      '.call-card[data-id="solo"] [data-action="watch-recording"]').click();
      return true;`);
    await wait(`return app.recordingsView.isOpen &&
      app.recordings.selected === 'solo';`);
    const state = await run(`
      const player = document.querySelector('#recordings-view video');
      const response = await fetch(player.src, {
        headers: { Range: 'bytes=0-7' },
      });
      const bytes = await response.arrayBuffer();
      return {
        shown: !player.classList.contains('hidden'),
        src: player.getAttribute('src'),
        range: response.headers.get('Content-Range'),
        status: response.status,
        prefix: [...new Uint8Array(bytes)],
        linked: Array.from(document.querySelectorAll(
          '${ROW}.linked'), (row) => row.dataset.id),
      };
    `);
    assert.equal(state.shown, true);
    assert.equal(state.src, '/recordings/solo/program.webm');
    assert.equal(state.status, 206);
    assert.equal(state.range, `bytes 0-7/${program.size}`);
    assert.deepEqual(state.prefix, program.prefix);
    assert.deepEqual(state.linked, ['solo']);
    await closeLibrary();
  });

  await t.test('a call with several recordings highlights them', async () => {
    await run(`document.querySelector(
      '.call-card[data-id="call-two"] [data-action="watch-recording"]')
      .click();
      return true;`);
    await wait(`return app.recordingsView.isOpen &&
      document.querySelectorAll('${ROW}').length === 3;`);
    const state = await run(`
      return {
        selected: app.recordings.selected,
        linked: Array.from(document.querySelectorAll('${ROW}.linked'),
          (row) => row.dataset.id).sort(),
        tinted: getComputedStyle(document.querySelector('${ROW}.linked'))
          .backgroundColor !== getComputedStyle(
            document.querySelector('${ROW}:not(.linked)')).backgroundColor,
      };
    `);
    assert.deepEqual(state, {
      selected: '',
      linked: ['pair-a', 'pair-b'],
      tinted: true,
    });
    await closeLibrary();
    const left = await run(`return document.querySelectorAll(
      '${ROW}.linked').length;`);
    assert.equal(left, 0);
  });

  await t.test(
    'opening the library from the button marks nothing',
    async () => {
      await run(`document.getElementById('recordings-btn').click();
      return true;`);
      await wait(`return app.recordingsView.isOpen &&
      document.querySelectorAll('${ROW}').length === 3;`);
      const count = await run(`return document.querySelectorAll(
      '${ROW}.linked').length;`);
      assert.equal(count, 0);
      await closeLibrary();
    },
  );

  await t.test('deleting a recording removes its link', async () => {
    const removed = await run(`
      const { recordingApi } = await import('/recording-client.js');
      const removed = await recordingApi().remove({ recording: 'pair-b' });
      app.refreshRecordings();
      return removed;
    `);
    assert.equal(removed, true);
    await wait(`return app.messageList.querySelectorAll(
      '[data-action="watch-recording"]').length === 4;`);
    const texts = await run(links);
    assert.deepEqual(texts['call-two'], ['▶ 1 recording']);
    assert.deepEqual(texts['pair-b'], []);
    assert.deepEqual(texts['pair-a'], ['▶ watch']);
  });
});
