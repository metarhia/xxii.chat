'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const { ORIGIN, launch } = harness;

test('network settings for ICE servers', { timeout: 120000 }, async (t) => {
  await harness.startCallServer(t);
  const browser = await launch(t);
  const run = (session, body) => harness.run(browser, session, body);
  const wait = (session, body) => harness.wait(browser, session, body);

  const untilLoaded = async (sessionId) => {
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const state = await browser
        .evaluate(sessionId, 'document.readyState')
        .catch(() => '');
      if (state === 'complete') return;
      await delay(50);
    }
    throw new Error('Page did not load');
  };

  const openApp = async () => {
    const url = `${ORIGIN}/`;
    const params = { url };
    const { targetId } = await browser.request('Target.createTarget', params);
    const attach = { targetId, flatten: true };
    const target = await browser.request('Target.attachToTarget', attach);
    const { sessionId } = target;
    await browser.request('Runtime.enable', {}, sessionId);
    await browser.request('Page.enable', {}, sessionId);
    await untilLoaded(sessionId);
    const ready = 'return Boolean(app.replica?.get("general"));';
    await wait(sessionId, ready);
    return sessionId;
  };

  const session = await openApp();
  const rejected = await run(
    session,
    `document.getElementById('settings-btn').click();
    document.querySelector('[data-section="network"]').click();
    document.getElementById('ice-url').value = 'http://example.com';
    document.getElementById('ice-add').click();
    const note = document.getElementById('notification');
    const visible = getComputedStyle(note).display !== 'none';
    const { preferences } = await import('/preferences.js');
    const stored = preferences.getItem('xxii:ice') ?? '';
    const listed = document.getElementById('ice-servers').textContent;
    return {
      view: document.querySelector('.app').dataset.view,
      section: document.querySelector('[aria-current=page]').dataset.section,
      visible,
      text: note.textContent,
      stored,
      listed,
    };`,
  );
  assert.equal(rejected.view, 'settings');
  assert.equal(rejected.section, 'network');
  assert.equal(rejected.visible, true);
  assert.equal(rejected.text.length > 0, true);
  assert.equal(rejected.stored.includes('http://example.com'), false);
  assert.equal(rejected.listed.includes('http://example.com'), false);

  const url = 'stun:stun.example.com:3478';
  const added = await run(
    session,
    `document.getElementById('ice-url').value = ${JSON.stringify(url)};
    document.getElementById('ice-add').click();
    const listed = document.getElementById('ice-servers').textContent;
    const { preferences } = await import('/preferences.js');
    const stored = preferences.getItem('xxii:ice') ?? '';
    return { listed, stored };`,
  );
  assert.equal(added.listed.includes(url), true);
  assert.equal(added.stored.includes(url), true);
  await wait(
    session,
    `const { binding } = await app.api.localprefs.state();
    const { items } = await app.api.localprefs.privatePage({ binding });
    const saved = items.find(([key]) => key === 'xxii:ice')?.[1];
    return saved?.includes(${JSON.stringify(url)});`,
  );

  await run(session, 'window.__xxiiReload = 1; return true;');
  await browser.request('Page.reload', {}, session);
  let isReloaded = false;
  const reloadDeadline = Date.now() + 15000;
  while (Date.now() < reloadDeadline) {
    const expression =
      'document.readyState === "complete" && window.__xxiiReload !== 1';
    const result = browser.evaluate(session, expression);
    isReloaded = await result.catch(() => false);
    if (isReloaded) break;
    await delay(50);
  }
  assert.equal(isReloaded, true);
  const ready = 'return Boolean(app.replica?.get("general"));';
  await wait(session, ready);
  const kept = await run(
    session,
    `const listed = document.getElementById('ice-servers').textContent;
    const { preferences } = await import('/preferences.js');
    const stored = preferences.getItem('xxii:ice') ?? '';
    return { listed, stored };`,
  );
  assert.equal(kept.listed.includes(url), true);
  assert.equal(kept.stored.includes(url), true);
});
