'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer } = harness;
const SELECTOR = '.recording-item[data-id=fixture]';
const NAME = 'xxii !Київ _ R&D 2026-11-19 14-05.webm';
const BYTES = [3, 17, 255, 13, 0, 34];
const OTHER = [93, 11, 8];

const realClick = async (browser, session, selector) => {
  const point = await harness.run(
    browser,
    session,
    `
    const control = document.querySelector(${JSON.stringify(selector)});
    control.scrollIntoView({ block: 'center' });
    const box = control.getBoundingClientRect();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };`,
  );
  for (const type of ['mousePressed', 'mouseReleased']) {
    const params = { ...point, type, button: 'left', clickCount: 1 };
    await browser.request('Input.dispatchMouseEvent', params, session);
  }
};

const checkDownload = async (t, browser, click) => {
  const downloadPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-export-'));
  t.after(() => fs.rm(downloadPath, { force: true, recursive: true }));
  const done = Promise.withResolvers();
  let name = '';
  browser.on('Browser.downloadWillBegin', ({ suggestedFilename }) => {
    name = suggestedFilename;
  });
  browser.on('Browser.downloadProgress', (event) => {
    if (event.state !== 'inProgress') done.resolve(event);
  });
  await browser.request('Browser.setDownloadBehavior', {
    behavior: 'allowAndName',
    downloadPath,
    eventsEnabled: true,
  });
  await click();
  const { state, guid } = await done.promise;
  assert.equal(state, 'completed');
  assert.equal(name, NAME);
  const bytes = await fs.readFile(path.join(downloadPath, guid));
  assert.deepEqual(Array.from(bytes), BYTES);
};

const fixture = `
  const { RecordingWriter } = await import('/recorder.js');
  const root = await navigator.storage.getDirectory();
  const exportFile = await root.getFileHandle('picked.webm', { create: true });
  const writable = await exportFile.createWritable();
  await writable.write(Uint8Array.of(91));
  await writable.close();
  const variants = [
    ['fixture', 'done', ${JSON.stringify(BYTES)}],
    ['second', 'interrupted', ${JSON.stringify(OTHER)}],
    ['paused', 'paused', []],
  ];
  const started = new Date(2026, 10, 19, 14, 5).getTime();
  const writer = new RecordingWriter();
  try {
    for (const [id, state, bytes] of variants) {
      const meta = {
        title: '', chatName: '!Київ / R&D', started, extension: 'webm',
        mime: 'video/webm', imported: true,
      };
      await writer.open(id, meta);
      if (bytes.length) await writer.write(id, Uint8Array.from(bytes), 1000);
      if (state === 'paused') await writer.pause(id);
      else if (state === 'interrupted') await writer.abort(id, 1000);
      else await writer.close(id, 1000);
    }
  } finally {
    writer.stop();
  }
  window.exportTest = { exportFile, picks: [] };
  window.showSaveFilePicker = async (options) => {
    const active = navigator.userActivation.isActive;
    exportTest.picks.push({ options, active });
    return exportFile;
  };
`;

test('scenario 18: export recordings through the library', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const { targetId } = await browser.request('Target.createTarget', {
    url: `${ORIGIN}/`,
  });
  const { sessionId } = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  await browser.request('Page.bringToFront', {}, sessionId);
  const run = (body) => harness.run(browser, sessionId, body);
  const wait = (body) => harness.wait(browser, sessionId, body);
  const click = (selector) =>
    run(`document.querySelector('${selector}').click();`);
  const activate = (selector) => realClick(browser, sessionId, selector);
  const choose = async (row, action) => {
    await activate(`${row} .recording-more`);
    await wait(`return !!document.querySelector(
      '.recording-menu [data-action=${action}]');`);
    await activate(`.recording-menu [data-action=${action}]`);
  };
  await wait(`return document.readyState === 'complete' &&
    app.recordings && app.userId && app.api?.recordingstore &&
    navigator.serviceWorker.controller;`);
  await run(fixture);
  await click('#recordings-btn');
  await wait(`
    return document.querySelectorAll('.recording-item').length === 3;
  `);

  await t.test('download link works', { timeout: 10000 }, async (t) => {
    const behavior = await run(`
      const row = document.querySelector('${SELECTOR}');
      const link = row.querySelector('.recording-download');
      const url = new URL(link.href);
      const paused = document.querySelector('[data-id=paused]');
      return {
        path: url.pathname,
        name: url.searchParams.get('name'),
        download: url.searchParams.get('download'),
        hasSaveButton: !!row.querySelector('.recording-save'),
        pausedCanDownload: !paused.querySelector('.recording-download').hidden,
      };`);
    assert.equal(behavior.path, '/recordings/fixture/program.webm');
    assert.equal(behavior.name, NAME);
    assert.equal(behavior.download, '1');
    assert.equal(behavior.hasSaveButton, false);
    assert.equal(behavior.pausedCanDownload, false);
    await checkDownload(t, browser, () =>
      activate(`${SELECTOR} .recording-download`),
    );
  });

  await t.test('Save as writes exact bytes and completes', async () => {
    await choose(SELECTOR, 'save-as');
    await wait(`
      const bar = document.querySelector('${SELECTOR} progress');
      return !bar.hidden && bar.value === bar.max && bar.max === 100;
    `);
    const result = await run(`
      const file = await exportTest.exportFile.getFile();
      return {
        picks: exportTest.picks,
        bytes: Array.from(new Uint8Array(await file.arrayBuffer())),
      };
    `);
    assert.deepEqual(result.picks, [
      {
        options: {
          suggestedName: NAME,
          types: [{ accept: { 'video/webm': ['.webm'] } }],
        },
        active: true,
      },
    ]);
    assert.deepEqual(result.bytes, BYTES);
  });

  await t.test('a failed save leaves the existing file intact', async () => {
    await run(`
      const prototype = FileSystemFileHandle.prototype;
      const createWritable = prototype.createWritable;
      prototype.createWritable = async function () {
        prototype.createWritable = createWritable;
        throw new DOMException('Write failed', 'QuotaExceededError');
      };
    `);
    await choose(SELECTOR, 'save-as');
    await wait(`return document.querySelector('.recordings-status').textContent
      === 'Could not save this recording.';`);
    const bytes = await run(`
      const file = await exportTest.exportFile.getFile();
      return Array.from(new Uint8Array(await file.arrayBuffer()));
    `);
    assert.deepEqual(bytes, BYTES);
    await choose(SELECTOR, 'save-as');
    await wait(`
      const bar = document.querySelector('${SELECTOR} progress');
      return !bar.hidden && bar.value === 100;
    `);
  });

  assert.deepEqual(browser.errors, []);
});
