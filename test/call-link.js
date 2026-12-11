'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const {
  ORIGIN,
  launch,
  untilLoaded,
  waitHref,
  front,
  keep,
  CALL_FLAGS,
  READY,
  JOINED,
} = harness;

const HOLD_SYNC = 'globalThis.__xxiiSyncGate = new Promise(() => {});';

const navigate = async (browser, sessionId, url) => {
  await browser.request('Page.navigate', { url }, sessionId);
  const part = url.includes('call=') ? 'call=' : ORIGIN;
  await waitHref(browser, sessionId, part);
  await untilLoaded(browser, sessionId);
};

const openAt = async (browser, url, source = '') => {
  const created = await browser.request('Target.createBrowserContext');
  const { browserContextId } = created;
  const blank = { url: 'about:blank', browserContextId };
  const { targetId } = await browser.request('Target.createTarget', blank);
  const attach = { targetId, flatten: true };
  const target = await browser.request('Target.attachToTarget', attach);
  const { sessionId } = target;
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  if (source !== '') {
    const params = { source };
    await browser.request(
      'Page.addScriptToEvaluateOnNewDocument',
      params,
      sessionId,
    );
  }
  await navigate(browser, sessionId, url);
  return { browserContextId, targetId, sessionId };
};

const waitFront = (browser, session, body, timeoutMs = 20000) =>
  harness.waitFront(browser, session, body, timeoutMs);

const ASK = `const field = document.querySelector('.nick-field');
  const button = document.querySelector('#prejoin [data-action=join]');
  const visible = Boolean(field && !field.classList.contains('hidden'));
  const label = button ? button.textContent : '';
  const disabled = Boolean(button && button.disabled);
  if (!visible || label !== 'ask to join' || disabled) {
    throw new Error(label + ' visible ' + visible + ' disabled ' + disabled);
  }
  if (app.synced !== false) throw new Error('synced');
  const chat = document.getElementById('chat-view').getBoundingClientRect();
  const zone = document.getElementById('prejoin').getBoundingClientRect();
  const bar = document.querySelector('#prejoin .side-bar');
  const beside = innerWidth > 900;
  if (beside && (chat.width < 200 || chat.right > zone.left + 1)) {
    throw new Error('chat ' + chat.right + ' pre-join ' + zone.left);
  }
  if (!bar || !bar.contains(button)) throw new Error('join not in the bar');
  const mic = document.querySelector('#prejoin .call-icon[data-action=mic]');
  const camera = document.querySelector(
    '#prejoin .call-icon[data-action=camera]');
  const names = [mic?.ariaLabel, camera?.ariaLabel].join();
  if (names !== 'Microphone,Camera') throw new Error(names);
  if (mic.getAttribute('aria-pressed') !== 'true') throw new Error('mic');
  const input = document.getElementById('message-input');
  input.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  }));
  if (app.callStage.joining) throw new Error('Enter in the composer joined');
  return true;`;

const TYPE = `const input = document.querySelector('#prejoin-nick');
  if (!input) throw new Error('no nick');
  input.value = 'bob';
  document.querySelector('#prejoin [data-action=join]').click();
  return true;`;

const WAITING = `const node = document.getElementById('lobby');
  const text = node ? node.textContent : '';
  const phase = app.callSession ? app.callSession.phase : '';
  const nick = app.username;
  if (phase !== 'lobby' || !text.includes('waiting for an admin')) {
    throw new Error(phase + ' ' + text);
  }
  if (app.synced !== false) throw new Error('synced');
  if (nick !== 'bob') throw new Error(String(nick));
  const chat = document.getElementById('chat-view').getBoundingClientRect();
  const zone = node.getBoundingClientRect();
  if (innerWidth > 900 && chat.right > zone.left + 1) {
    throw new Error('chat ' + chat.right + ' lobby ' + zone.left);
  }
  if (!node.querySelector('.side-bar [data-action=cancel]')) {
    throw new Error('no cancel in the bar');
  }
  return true;`;

const TOAST = `app.render();
  const toast = document.querySelector('#knock-toasts .knock');
  const text = toast ? toast.textContent : '';
  const all = document.querySelector('[data-action="admit-all"]');
  const lobby = document.querySelector('.call-lobby');
  const listed = lobby ? lobby.textContent : '';
  if (!text.includes('bob wants to join')) throw new Error(text);
  if (!all || !listed.includes('bob')) throw new Error(listed);
  return true;`;

const ADMIT = `const button = document.querySelector(
  '#knock-toasts [data-action=admit]');
  if (!button) throw new Error('no admit');
  button.click();
  return true;`;

const NAMED = `const field = document.querySelector('.nick-field');
  const button = document.querySelector('#prejoin [data-action=join]');
  const hidden = Boolean(field && field.classList.contains('hidden'));
  const label = button ? button.textContent : '';
  if (!hidden || label !== 'join' || button.disabled) {
    throw new Error(label + ' hidden ' + hidden);
  }
  return true;`;

const LOCKED = `const button = document.querySelector(
  '#prejoin [data-action=join]');
  const note = document.querySelector('#prejoin .call-note');
  const text = note ? note.textContent : '';
  const disabled = Boolean(button && button.disabled);
  if (!disabled || !text.includes('Call is locked')) {
    throw new Error(disabled + ' ' + text);
  }
  const event = new KeyboardEvent('keydown', {
    key: 'Enter',
    bubbles: true,
    cancelable: true,
  });
  document.dispatchEvent(event);
  const phase = app.callSession ? app.callSession.phase : '';
  if (phase !== 'prejoin') throw new Error(phase);
  return true;`;

test(
  'scenario 10: link policy, lobby, and lock',
  { timeout: 180000 },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const run = (session, body) => harness.run(browser, session, body);
    const host = keep(t, browser, await openAt(browser, `${ORIGIN}/`));
    await waitFront(browser, host.sessionId, READY);
    await run(
      host.sessionId,
      `await app.startCall('general');
      document.querySelector('#prejoin [data-action=join]').click();
      return true;`,
    );
    await waitFront(browser, host.sessionId, JOINED);
    await waitFront(
      browser,
      host.sessionId,
      `const button = document.querySelector('[data-action="copy-link"]');
      return Boolean(button && !button.classList.contains('hidden'));`,
    );
    const url = await run(
      host.sessionId,
      `const id = app.callSession.call;
      const record = JSON.stringify(app.replica.get(id) ?? {});
      if (record.includes(app.callToken)) throw new Error('token in replica');
      return app.copyCallLink(id);`,
    );
    assert.equal(url.startsWith(`${ORIGIN}/?call=`), true);
    assert.equal(url.includes('&t='), true);
    const knockUrl = url.split('&t=')[0];

    const guest = keep(t, browser, await openAt(browser, knockUrl, HOLD_SYNC));
    await waitFront(browser, guest.sessionId, ASK, 25000);
    await front(browser, guest.sessionId);
    await run(guest.sessionId, TYPE);
    await waitFront(browser, guest.sessionId, WAITING, 20000);
    await waitFront(browser, host.sessionId, TOAST);
    await front(browser, host.sessionId);
    await run(host.sessionId, ADMIT);
    await waitFront(browser, guest.sessionId, JOINED, 20000);

    const named = keep(t, browser, await openAt(browser, `${ORIGIN}/`));
    await waitFront(browser, named.sessionId, READY);
    await run(
      named.sessionId,
      `await app.personalReady;
      await app.personal.act('profile', {
        type: 'set', fields: { nick: 'kim' },
      });
      return true;`,
    );
    await navigate(browser, named.sessionId, url);
    await waitFront(browser, named.sessionId, NAMED, 25000);
    await front(browser, named.sessionId);
    await run(
      named.sessionId,
      `document.querySelector('#prejoin [data-action=join]').click();
      return true;`,
    );
    await waitFront(browser, named.sessionId, JOINED, 20000);

    await front(browser, host.sessionId);
    await run(
      host.sessionId,
      `await app.api.call.host({
        call: app.callSession.call,
        action: 'lock',
      });
      return true;`,
    );
    const locked = keep(t, browser, await openAt(browser, url));
    await waitFront(browser, locked.sessionId, LOCKED, 25000);
  },
);
