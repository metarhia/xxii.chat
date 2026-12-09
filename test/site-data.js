'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer, READY_SW: READY } = harness;

const SEED = `
  const root = await navigator.storage.getDirectory();
  const folder = await root.getDirectoryHandle('stray', { create: true });
  const file = await folder.getFileHandle('left.bin', { create: true });
  const writable = await file.createWritable();
  await writable.write(new Uint8Array(1024));
  await writable.close();
  await new Promise((resolve, reject) => {
    const opening = indexedDB.open('stray-db', 1);
    opening.onupgradeneeded = () => opening.result.createObjectStore('items');
    opening.onsuccess = () => {
      opening.result.close();
      resolve();
    };
    opening.onerror = () => reject(opening.error);
  });
  const cache = await caches.open('stray-cache');
  await cache.put('/stray', new Response('left'));
  localStorage.setItem('stray', '1');
  sessionStorage.setItem('stray', '1');
  document.cookie = 'stray=1; Path=/';
  document.cookie = 'token=1; Path=/; Domain=' + location.hostname;
  return app.deviceId;
`;

const LEFT = `
  const root = await navigator.storage.getDirectory();
  const files = [];
  for await (const name of root.keys()) files.push(name);
  const databases = (await indexedDB.databases()).map(({ name }) => name);
  return {
    files: files.includes('stray'),
    databases: databases.includes('stray-db'),
    caches: (await caches.keys()).includes('stray-cache'),
    local: localStorage.getItem('stray'),
    session: sessionStorage.getItem('stray'),
    cookies: document.cookie.split('; ')
      .filter((pair) => pair === 'stray=1' || pair === 'token=1'),
    device: app.deviceId,
    marked: globalThis.stayed === true,
  };
`;

test('clear all wipes the origin and starts as a new device', async (t) => {
  await startCallServer(t);
  const browser = await launch(t);
  const first = await harness.openAt(browser, `${ORIGIN}/`);
  const { browserContextId } = first;
  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body) => harness.wait(browser, session, body, 60000);
  await wait(first.sessionId, READY);
  const device = await run(first.sessionId, SEED);
  const target = { url: `${ORIGIN}/`, browserContextId };
  const { targetId } = await browser.request('Target.createTarget', target);
  const attached = await browser.request('Target.attachToTarget', {
    targetId,
    flatten: true,
  });
  const second = attached.sessionId;
  await browser.request('Runtime.enable', {}, second);
  await harness.untilLoaded(browser, second);
  await wait(second, READY);
  await run(second, 'globalThis.stayed = true; return true;');
  await browser.request('Page.bringToFront', {}, first.sessionId);

  await run(
    first.sessionId,
    `globalThis.stayed = true;
    app.openSettings('storage');
    app.settings.storage.buttons.wipe.click();
    return true;`,
  );
  await wait(
    first.sessionId,
    `const dialog = document.querySelector('xxii-confirm dialog');
    return dialog?.open && dialog.textContent.includes(location.host);`,
  );
  await run(
    first.sessionId,
    `document.querySelector('xxii-confirm .confirm-action').click();
    return true;`,
  );

  for (const session of [first.sessionId, second]) {
    await wait(session, `return globalThis.stayed !== true;`);
    await harness.untilLoaded(browser, session);
    await wait(session, READY);
    const left = await run(session, LEFT);
    assert.deepEqual(left, {
      files: false,
      databases: false,
      caches: false,
      local: null,
      session: null,
      cookies: [],
      device: left.device,
      marked: false,
    });
    assert.notEqual(left.device, device);
  }
});
