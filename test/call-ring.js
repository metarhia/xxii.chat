'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');
const { watchNotices } = require('./fixtures/notices.js');
const { JOIN } = require('./fixtures/media-call.js');

const { CALL_FLAGS, ORIGIN, launch, front, waitFront } = harness;

const NICK = 'ada';
const READY = `const connected = app.connected === true;
  const mesh = app.mesh;
  const listed = Boolean(mesh && mesh.peers.has(app.deviceId));
  const bound = app.callBound === true;
  if (connected && listed && bound) return true;
  const call = app.api ? app.api.call : null;
  const on = call ? typeof call.on : 'none';
  throw new Error('b=' + bound + ' on=' + on);`;

const openTab = async (browser, browserContextId, nick, source = '') => {
  const { targetId, sessionId } = await harness.openTab(
    browser,
    browserContextId,
  );
  if (source) {
    await browser.request(
      'Page.addScriptToEvaluateOnNewDocument',
      { source },
      sessionId,
    );
  }
  await harness.loadAs(browser, sessionId, nick);
  await harness.untilLoaded(browser, sessionId);
  await harness.acceptPerson(browser, sessionId);
  await harness.wait(browser, sessionId, harness.READY);
  await harness.openChat(browser, sessionId, await harness.general());
  return { browserContextId, targetId, sessionId };
};

const waitFor = harness.waiter({ timeoutMs: 15000 });

const grantNotes = async (browser, browserContextId) => {
  const permission = { name: 'notifications' };
  const params = {
    origin: ORIGIN,
    browserContextId,
    permission,
    setting: 'granted',
  };
  const attempts = [];
  try {
    await browser.request('Browser.setPermission', params);
    attempts.push('Browser.setPermission ok');
  } catch (error) {
    attempts.push(`Browser.setPermission: ${error.message}`);
  }
  const legacy = {
    origin: ORIGIN,
    browserContextId,
    permissions: ['notifications'],
  };
  try {
    await browser.request('Browser.grantPermissions', legacy);
    attempts.push('Browser.grantPermissions ok');
  } catch (error) {
    attempts.push(`Browser.grantPermissions: ${error.message}`);
  }
  return attempts.join('; ');
};

const dispose = (browser, browserContextId) =>
  browser
    .request('Target.disposeBrowserContext', { browserContextId })
    .catch(() => undefined);

const boot = async (t) => {
  await harness.startCallServer(t);
  const browser = await launch(t, CALL_FLAGS);
  const caller = await harness.openAs(t, browser, NICK);
  const calleeId = await harness.newContext(t, browser);
  const grant = await grantNotes(browser, calleeId);
  const frontTab = await openTab(browser, calleeId, 'bea');
  const backTab = await openTab(browser, calleeId, 'bea');
  const run = (session, body) => harness.run(browser, session, body);
  await waitFor(browser, caller.sessionId, READY, 30000);
  await waitFor(browser, frontTab.sessionId, READY, 30000);
  await waitFor(browser, backTab.sessionId, READY, 30000);
  const calleePeer = await run(frontTab.sessionId, 'return app.userId;');
  const callerPeer = await run(caller.sessionId, 'return app.userId;');
  assert.notEqual(callerPeer, calleePeer);
  const same = await run(backTab.sessionId, 'return app.userId;');
  assert.equal(same, calleePeer);
  return {
    browser,
    run,
    caller,
    frontTab,
    backTab,
    calleePeer,
    callerPeer,
    grant,
  };
};

const START = `app.syncUsername('${NICK}');
  await app.startCall(app.chat);
  return app.chat;`;

const toastOf = () => `app.render();
  const toast = document.getElementById('incoming-call');
  if (!toast) throw new Error('no toast');
  const shown = toast.textContent || '';
  const text = shown.replace(/[\\u2068\\u2069]/g, '');
  const title = ${JSON.stringify(`@${NICK} is calling`)};
  if (!text.includes(title)) throw new Error(text);
  const video = toast.querySelector('[data-action="video"]');
  const audio = toast.querySelector('[data-action="audio"]');
  const decline = toast.querySelector('[data-action="decline"]');
  if (!video || !audio || !decline) throw new Error('buttons');
  return true;`;

const TONE = `const context = app.ring ? app.ring.context : null;
  if (!context) throw new Error('no ringtone');
  if (context.state !== 'running') throw new Error(context.state);
  return true;`;

const GONE = `app.render();
  if (document.getElementById('incoming-call')) {
    throw new Error('toast remains');
  }
  return true;`;

const MISSED = `app.render();
  const list = app.messageList;
  const shown = list ? list.textContent : '';
  const text = shown.replace(/[\\u2068\\u2069]/g, '');
  const title = ${JSON.stringify(`missed call from @${NICK}`)};
  if (text.includes(title) && text.includes('call back')) return true;
  throw new Error(text.slice(0, 180));`;

const NOTE = `if (document.hidden !== true) throw new Error('not hidden');
  const registration = await navigator.serviceWorker.ready;
  const tag = app.ring ? app.ring.tag : '';
  const notes = await registration.getNotifications();
  const found = notes.find((note) => note.tag === tag);
  if (found) {
    const { notificationClient } = await import('/notifications.js');
    const clientId = await notificationClient(registration.active);
    if (clientId && found.data?.clientId === clientId) return true;
    throw new Error('notification origin identity missing');
  }
  const titles = notes.map((note) => note.title).join('|');
  throw new Error(tag + ' ' + titles);`;

const QUIET = `if (document.hidden) throw new Error('hidden');
  const registration = await navigator.serviceWorker.ready;
  const tag = app.ring ? app.ring.tag : '';
  const notes = await registration.getNotifications();
  const found = notes.some((note) => note.tag === tag);
  if (found) throw new Error('visible notified');
  return true;`;

const PERMISSION = `return typeof Notification === 'undefined'
  ? 'missing'
  : Notification.permission;`;

const DECLINE = `const button = document.querySelector(
  '#incoming-call [data-action="decline"]');
  if (!button) throw new Error('no decline');
  button.click();
  return true;`;

const VIDEO = `const button = document.querySelector(
  '#incoming-call [data-action="video"]');
  if (!button) throw new Error('no video');
  button.click();
  return true;`;

const hiddenIs = (value) => `return document.hidden === ${value};`;

const prepare = async (t) => {
  const room = await boot(t);
  const { browser, run, caller, frontTab, backTab } = room;
  await harness.establishDirect(browser, caller.sessionId, frontTab.sessionId);
  const select = async ({ sessionId }, peer) => {
    await run(sessionId, `app.selectDirect(${JSON.stringify(peer)});`);
    await waitFor(
      browser,
      sessionId,
      `return app.peerOf(app.chat) === ${JSON.stringify(peer)} &&
        !app.contactState(app.chat) && app.windowOf(app.chat)?.loaded;`,
    );
  };
  await select(caller, room.calleePeer);
  await select(frontTab, room.callerPeer);
  await select(backTab, room.callerPeer);
  await front(browser, frontTab.sessionId);
  await waitFor(browser, frontTab.sessionId, hiddenIs(false));
  await waitFor(browser, backTab.sessionId, hiddenIs(true));
  return room;
};

const readPermission = async (browser, session) => {
  const deadline = Date.now() + 3000;
  let permission = '';
  while (Date.now() < deadline) {
    permission = await harness.run(browser, session, PERMISSION);
    if (permission === 'granted') return permission;
    await delay(100);
  }
  return permission;
};

test(
  'decline stops both tabs and leaves a missed call',
  { timeout: 180000 },
  async (t) => {
    const room = await prepare(t);
    const { browser, run, caller, frontTab, backTab, grant } = room;
    const contextId = backTab.browserContextId;
    const again = await grantNotes(browser, contextId);
    const permission = await readPermission(browser, backTab.sessionId);
    const noteTry = `${grant}; ${again}; permission=${permission}`;
    const notices = await watchNotices(browser, backTab.sessionId);
    await run(caller.sessionId, START);
    await waitFront(browser, frontTab.sessionId, toastOf());
    await waitFront(browser, frontTab.sessionId, TONE);
    if (permission === 'granted') {
      const tag = await run(backTab.sessionId, 'return app.ring.tag;');
      await notices.until((notice) => notice.tag === tag);
      await waitFor(browser, backTab.sessionId, NOTE, 8000);
      await waitFor(browser, frontTab.sessionId, QUIET);
    } else {
      t.diagnostic(`notification not granted: ${noteTry}`);
    }
    await waitFront(browser, backTab.sessionId, toastOf());
    await run(backTab.sessionId, DECLINE);
    await waitFront(browser, frontTab.sessionId, GONE);
    await waitFront(browser, backTab.sessionId, GONE);
    await waitFront(browser, caller.sessionId, MISSED);
  },
);

test(
  'video accept exchanges audio and video and clears the other tab',
  { timeout: 180000 },
  async (t) => {
    const room = await prepare(t);
    const { browser, run, caller, frontTab, backTab } = room;
    await run(caller.sessionId, START);
    await waitFront(browser, frontTab.sessionId, toastOf());
    await waitFront(browser, backTab.sessionId, toastOf());
    await front(browser, frontTab.sessionId);
    await run(frontTab.sessionId, VIDEO);
    await waitFor(browser, frontTab.sessionId, harness.JOINED);
    await waitFront(browser, backTab.sessionId, GONE);
    const preview = `return app.callStage.people.length === 2 &&
      app.callSession.phase === 'prejoin' && app.callSession.linkCount === 0;`;
    await waitFront(browser, caller.sessionId, preview);
    await waitFor(browser, caller.sessionId, JOIN);
    const endpoint = 'return app.callSession.endpoint;';
    const from = await run(caller.sessionId, endpoint);
    const to = await run(frontTab.sessionId, endpoint);
    await waitFront(browser, caller.sessionId, harness.mediaFlow(to), 20000);
    await waitFront(
      browser,
      frontTab.sessionId,
      harness.mediaFlow(from),
      20000,
    );
  },
);

const permissionSpy = (permission) => `
  window.notificationRequests = [];
  window.callEntries = [];
  Object.defineProperty(Notification, 'permission', {
    get: () => ${JSON.stringify(permission)},
    configurable: true,
  });
  Notification.requestPermission = () => {
    window.notificationRequests.push(navigator.userActivation.isActive);
    return new Promise(() => {});
  };`;

const realClick = async (browser, session, selector) => {
  await browser.request('Page.bringToFront', {}, session);
  const quoted = JSON.stringify(selector);
  const point = await harness.run(
    browser,
    session,
    `
    const button = document.querySelector(${quoted});
    if (!button) throw new Error('missing ' + ${quoted});
    button.scrollIntoView({ block: 'center' });
    const box = button.getBoundingClientRect();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const target = document.elementFromPoint(x, y);
    if (!button.contains(target)) {
      throw new Error([button.id, x, y, target?.outerHTML.slice(0, 200)]);
    }
    return { x, y };`,
  );
  for (const type of ['mousePressed', 'mouseReleased']) {
    const params = { ...point, type, button: 'left', clickCount: 1 };
    await browser.request('Input.dispatchMouseEvent', params, session);
  }
};

const preparePermissionEntry = async (browser, session, entry) => {
  const prejoin = entry === 'prejoin' || entry === 'enter';
  if (prejoin) {
    await harness.run(
      browser,
      session,
      `
      await app.startCall(app.chat);
      app.callStage.session.join = async () => {
        window.callEntries.push(window.notificationRequests.length);
        return { status: 'lobby' };
      };
      return true;`,
    );
    return '#prejoin [data-action="join"]';
  }
  await harness.run(
    browser,
    session,
    `
    app.startCall = async () => {
      window.callEntries.push(window.notificationRequests.length);
    };
    return true;`,
  );
  if (entry === 'topbar') return '#call-btn';
  const quoted = JSON.stringify(entry);
  if (entry === 'audio' || entry === 'video') {
    await harness.run(
      browser,
      session,
      `
      app.ring.show({ call: 'permission', chat: app.chat, nick: 'Ada' });
      return true;`,
    );
    return `#incoming-call [data-action="${entry}"]`;
  }
  await harness.run(
    browser,
    session,
    `
    const card = document.createElement('div');
    card.dataset.id = 'permission';
    const button = document.createElement('button');
    button.dataset.action = ${quoted};
    button.textContent = 'join';
    card.append(button);
    app.chatMessages.append(card);
    return true;`,
  );
  return `[data-id="permission"] [data-action="${entry}"]`;
};

test(
  'call gestures request notification permission once before call work',
  { timeout: 180000 },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t, [...CALL_FLAGS, '--window-size=1200,800']);
    const entries = [
      'topbar',
      'join-call',
      'join-video',
      'call-back',
      'audio',
      'video',
      'prejoin',
      'enter',
    ];
    for (const entry of entries) {
      await t.test(entry, async () => {
        const created = await browser.request('Target.createBrowserContext');
        const context = created.browserContextId;
        try {
          const source = permissionSpy('default');
          const tab = await openTab(browser, context, NICK, source);
          const session = tab.sessionId;
          await waitFor(browser, session, READY);
          const selector = await preparePermissionEntry(
            browser,
            session,
            entry,
          );

          const before = await harness.run(
            browser,
            session,
            'return window.notificationRequests;',
          );
          assert.deepEqual(before, []);
          if (entry === 'enter') {
            await front(browser, session);
            await harness.run(browser, session, 'chatComposer.input.blur();');
            await browser.request(
              'Input.dispatchKeyEvent',
              { type: 'keyDown', key: 'Enter', code: 'Enter' },
              session,
            );
            await browser.request(
              'Input.dispatchKeyEvent',
              { type: 'keyUp', key: 'Enter', code: 'Enter' },
              session,
            );
          } else {
            await realClick(browser, session, selector);
          }
          const state = await harness.run(
            browser,
            session,
            `return {
            requests: window.notificationRequests,
            entries: window.callEntries,
          };`,
          );
          assert.deepEqual(state.requests, [true]);
          assert.deepEqual(state.entries, [1]);
          if (entry !== 'enter' && entry !== 'prejoin') {
            await realClick(browser, session, selector);
            const again = await harness.run(
              browser,
              session,
              'return window.notificationRequests;',
            );
            assert.deepEqual(again, [true]);
          }
        } finally {
          await dispose(browser, context);
        }
      });
    }
    for (const permission of ['granted', 'denied']) {
      await t.test(permission, async () => {
        const created = await browser.request('Target.createBrowserContext');
        const context = created.browserContextId;
        try {
          const source = permissionSpy(permission);
          const tab = await openTab(browser, context, NICK, source);
          const session = tab.sessionId;
          await waitFor(browser, session, READY);
          const selector = await preparePermissionEntry(
            browser,
            session,
            'topbar',
          );
          await realClick(browser, session, selector);
          const state = await harness.run(
            browser,
            session,
            `return {
            requests: window.notificationRequests,
            entries: window.callEntries,
          };`,
          );
          assert.deepEqual(state.requests, []);
          assert.deepEqual(state.entries, [0]);
        } finally {
          await dispose(browser, context);
        }
      });
    }
  },
);
