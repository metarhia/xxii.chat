'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const harness = require('./harness.js');
const { selectHostedChannel } = require('./fixtures/hosted-channel.js');

const {
  MEDIA_FLAGS,
  ORIGIN,
  launch,
  startServer,
  stopServer,
  untilLoaded,
  front,
  waitFront,
  READY,
  JOIN,
  audioLevel,
} = harness;

const EXTRA = '--disable-features=WebRtcHideLocalIpsWithMdns';
const FLAGS = MEDIA_FLAGS.concat([EXTRA]);
const GENERAL = { entity: 'chat', id: 'general', name: 'general' };
const CHAT = JSON.stringify(GENERAL.id);
const PING = `setInterval(() => {
  const session = app.callSession;
  if (!session || session.phase !== 'joined') return;
  const call = session.call;
  const endpoint = session.endpoint;
  app.api.call.ping({ call, endpoint });
}, 500);
return true;`;

const openContext = async (browser) => {
  const created = await browser.request('Target.createBrowserContext');
  const { browserContextId } = created;
  const url = `${ORIGIN}/`;
  const { targetId, sessionId } = await harness.openTab(
    browser,
    browserContextId,
    url,
  );
  await untilLoaded(browser, sessionId);
  return { browserContextId, targetId, sessionId };
};

const waitFor = (browser, session, body, timeoutMs = 15000) =>
  harness.waitUntil(browser, session, body, { timeoutMs });

const selectorOf = (endpoint) =>
  JSON.stringify(`#call-view [data-endpoint="${endpoint}"]`);

const hasFrame = (endpoint) => {
  const selector = selectorOf(endpoint);
  return `const tile = document.querySelector(${selector});
    const video = tile ? tile.querySelector('video') : null;
    const width = video ? video.videoWidth : 0;
    return width > 0;`;
};

const countFrames = (endpoint) => {
  const selector = selectorOf(endpoint);
  return `if (document.hidden) throw new Error('hidden');
    const tile = document.querySelector(${selector});
    const video = tile ? tile.querySelector('video') : null;
    const width = video ? video.videoWidth : 0;
    if (!video || width <= 0) throw new Error('width ' + width);
    let frames = 0;
    const started = performance.now();
    const done = new Promise((resolve) => {
      const tick = () => {
        frames += 1;
        const elapsed = performance.now() - started;
        if (elapsed >= 2000) resolve(frames);
        else video.requestVideoFrameCallback(tick);
      };
      video.requestVideoFrameCallback(tick);
    });
    const count = await done;
    if (count < 10) throw new Error('frames ' + count);
    return count;`;
};

const avatarShown = (endpoint) => {
  const selector = selectorOf(endpoint);
  return `const deadline = performance.now() + 1000;
    let detail = 'missing';
    while (performance.now() < deadline) {
      app.render();
      const tile = document.querySelector(${selector});
      const video = tile ? tile.querySelector('video') : null;
      const wrap = tile ? tile.querySelector('.avatar-wrap') : null;
      const videoHidden = Boolean(video && video.classList.contains('hidden'));
      const wrapShown = Boolean(wrap && !wrap.classList.contains('hidden'));
      detail = 'video ' + videoHidden + ' wrap ' + wrapShown;
      if (videoHidden && wrapShown) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(detail);`;
};

const linked = (count) =>
  `const session = app.callSession;
    if (!session || session.phase !== 'joined') return false;
    return session.linkCount === ${count};`;

const click = (action) => {
  const selector = JSON.stringify(`#call-view [data-action="${action}"]`);
  return `const button = document.querySelector(${selector});
    if (!button) throw new Error('no ${action}');
    button.click();
    return true;`;
};

const CARD = `app.render();
  const text = app.messageList ? app.messageList.textContent : '';
  if (text.includes('2 in call')) return true;
  throw new Error(text.slice(0, 120));`;

const RESTORED = `if (!app.connected) throw new Error('down');
  const list = await app.api.call.active();
  const text = JSON.stringify(list);
  if (!Array.isArray(list)) throw new Error(text);
  for (const item of list) {
    if (item.count === 2) return true;
  }
  const phase = app.callSession ? app.callSession.phase : '';
  throw new Error(phase + ' ' + text);`;

const GONE = `const session = app.callSession;
  if (!session) throw new Error('no session');
  const phase = session.phase;
  const links = session.linkCount;
  if (phase === 'joined' && links === 0) return true;
  throw new Error(phase + ' links ' + links);`;

const openPerson = async (t, browser) => {
  const person = await openContext(browser);
  const id = person.browserContextId;
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId: id })
      .catch(() => undefined),
  );
  await selectHostedChannel(browser, person.sessionId, GENERAL);
  return person;
};

const boot = async (t) => {
  const dataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-data-'));
  t.after(() => fs.rm(dataPath, { recursive: true, force: true }));
  const server = await startServer(dataPath, { XXII_TURN_SECRET: '' });
  t.after(() => stopServer(server));
  const browser = await launch(t, FLAGS);
  const run = (session, body) => harness.run(browser, session, body);
  const left = await openPerson(t, browser);
  const right = await openPerson(t, browser);
  await waitFor(browser, left.sessionId, READY);
  await waitFor(browser, right.sessionId, READY);
  return { dataPath, server, browser, run, left, right };
};

const startShort = async (dataPath) => {
  process.env.XXII_CALL_TIMEOUT_MS = '2000';
  try {
    return await startServer(dataPath);
  } finally {
    delete process.env.XXII_CALL_TIMEOUT_MS;
  }
};

const beginPair = async (t) => {
  const room = await boot(t);
  const { run, left, right } = room;
  const host = await run(
    left.sessionId,
    `app.selectChat(${CHAT});
      await app.startCall(${CHAT});
      const endpoint = app.callSession.endpoint;
      const token = app.callToken;
      return { endpoint, token };`,
  );
  assert.equal(typeof host.token, 'string');
  assert.equal(host.token.length > 0, true);
  const given = JSON.stringify(host.token);
  const guest = await run(
    right.sessionId,
    `app.selectChat(${CHAT});
      await app.startCall(${CHAT}, { token: ${given} });
      return app.callSession.endpoint;`,
  );
  assert.notEqual(host.endpoint, guest);
  await run(left.sessionId, JOIN);
  await run(right.sessionId, JOIN);
  return { ...room, host, guest };
};

const watchMedia = async (browser, session, endpoint) => {
  await waitFront(browser, session, hasFrame(endpoint), 20000);
  await front(browser, session);
  const frames = await harness.run(browser, session, countFrames(endpoint));
  assert.equal(frames >= 10, true);
  await front(browser, session);
  await harness.run(browser, session, audioLevel(endpoint, 6000, true));
};

test('media, mute, and a third participant', { timeout: 180000 }, async (t) => {
  const room = await beginPair(t);
  const { browser, run, left, right, host, guest } = room;
  await waitFor(browser, left.sessionId, linked(1), 20000);
  await waitFor(browser, right.sessionId, linked(1), 20000);
  await waitFront(browser, left.sessionId, CARD, 10000);
  await watchMedia(browser, left.sessionId, guest);
  await watchMedia(browser, right.sessionId, host.endpoint);

  await front(browser, right.sessionId);
  await run(left.sessionId, click('mic'));
  await harness.run(
    browser,
    right.sessionId,
    audioLevel(host.endpoint, 1000, false),
  );
  await front(browser, right.sessionId);
  await run(left.sessionId, click('camera'));
  await harness.run(browser, right.sessionId, avatarShown(host.endpoint));

  const third = await openPerson(t, browser);
  await waitFor(browser, third.sessionId, READY);
  const given = JSON.stringify(host.token);
  await run(
    third.sessionId,
    `app.selectChat(${CHAT});
      await app.startCall(${CHAT}, { token: ${given} });
      return app.callSession.endpoint;`,
  );
  await run(third.sessionId, JOIN);
  await waitFor(browser, left.sessionId, linked(2), 20000);
  await waitFor(browser, right.sessionId, linked(2), 20000);
  await waitFor(browser, third.sessionId, linked(2), 20000);
  await run(third.sessionId, click('leave'));
  await waitFor(browser, left.sessionId, linked(1), 3000);
  await waitFor(browser, right.sessionId, linked(1), 3000);
});

test('mobile audio request and admission take one tap each', async (t) => {
  const { browser, run, left, right } = await boot(t);
  const host = left.sessionId;
  const guest = right.sessionId;
  const size = { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 };
  for (const tab of [host, guest]) {
    await browser.request('Emulation.setDeviceMetricsOverride', size, tab);
    await run(tab, `app.selectChat(${CHAT}); return true;`);
  }
  await run(guest, `app.syncUsername('bob'); return true;`);
  await run(host, `await app.startCall(${CHAT}); return true;`);
  await run(host, JOIN);
  await waitFront(browser, host, harness.JOINED);
  const card = `const card = document.querySelector('.call-card');
    const audio = card?.querySelector('[data-action=join-call]');
    const video = card?.querySelector('[data-action=join-video]');
    return audio?.offsetHeight >= 44 && video?.offsetHeight >= 44;`;
  await waitFront(browser, guest, card);
  await run(
    guest,
    `document.querySelector('[data-action=join-call]').click();`,
  );
  await waitFront(browser, guest, `return app.callSession?.phase === 'lobby';`);
  await waitFront(
    browser,
    host,
    `const button = document.querySelector(
    '#knock-toasts [data-action=admit]');
    return button?.offsetHeight >= 44;`,
  );
  await run(
    host,
    `document.querySelector(
    '#knock-toasts [data-action=admit]').click();`,
  );
  await waitFront(browser, guest, harness.JOINED);
  await waitFront(browser, guest, 'return !!app.callStage.media.micTrack;');
  assert.equal(await run(guest, 'return app.callStage.media.cameraOn;'), false);
  await run(guest, `await app.startCall(${CHAT}, { call: 'expired' });`);
  await waitFront(browser, guest, linked(1));
});

test('pagehide leaves on reload', { timeout: 120000 }, async (t) => {
  const dataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-data-'));
  t.after(() => fs.rm(dataPath, { recursive: true, force: true }));
  const server = await startShort(dataPath);
  t.after(() => stopServer(server));
  const browser = await launch(t, FLAGS);
  const run = (session, body) => harness.run(browser, session, body);
  const left = await openPerson(t, browser);
  const right = await openPerson(t, browser);
  await waitFor(browser, left.sessionId, READY);
  await waitFor(browser, right.sessionId, READY);
  const opened = await run(
    left.sessionId,
    `app.selectChat(${CHAT});
      await app.startCall(${CHAT});
      const endpoint = app.callSession.endpoint;
      const token = app.callToken;
      return { endpoint, token };`,
  );
  const given = JSON.stringify(opened.token);
  await run(
    right.sessionId,
    `app.selectChat(${CHAT});
      await app.startCall(${CHAT}, { token: ${given} });
      return true;`,
  );
  await run(left.sessionId, JOIN);
  await run(right.sessionId, JOIN);
  await run(left.sessionId, PING);
  await run(right.sessionId, PING);
  await waitFor(browser, left.sessionId, linked(1), 15000);
  await waitFor(browser, right.sessionId, linked(1), 15000);
  assert.equal(typeof opened.endpoint, 'string');
  await run(
    right.sessionId,
    `const key = 'xxii:test:pagehide-leaves';
      sessionStorage.setItem(key, '0');
      window.pagehideDocument = true;
      const original = app.api.call.leave.bind(app.api.call);
      app.api.call.leave = (args) => {
        const calls = Number(sessionStorage.getItem(key));
        sessionStorage.setItem(key, JSON.stringify(calls + 1));
        return original(args);
      };
      return true;`,
  );
  await browser.request('Page.reload', {}, right.sessionId);
  await waitFor(browser, left.sessionId, GONE, 1000);
  await waitFor(
    browser,
    right.sessionId,
    `return !window.pagehideDocument && app.connected &&
      app.mesh.peers.has(app.deviceId);`,
  );
  const calls = await run(
    right.sessionId,
    `return Number(sessionStorage.getItem('xxii:test:pagehide-leaves'));`,
  );
  assert.equal(calls, 1);
  const active = await run(
    right.sessionId,
    `await app.api.call.active();
      return app.metacom.active && app.callSession === null;`,
  );
  assert.equal(active, true);
  await waitFor(browser, left.sessionId, GONE, 1000);
});

test('video survives a server restart', { timeout: 180000 }, async (t) => {
  const room = await beginPair(t);
  const { browser, run, left, right, host, guest } = room;
  const hasTurn = `const { iceServers } = await app.iceConfiguration();
    const urls = iceServers.flatMap(server => server.urls);
    return urls.some(url => url.startsWith('turn:'));`;
  let server = room.server;
  await waitFor(browser, left.sessionId, linked(1), 20000);
  await waitFor(browser, right.sessionId, linked(1), 20000);
  await watchMedia(browser, left.sessionId, guest);
  assert.equal(await run(left.sessionId, hasTurn), false);
  await stopServer(server);
  await front(browser, left.sessionId);
  const during = await run(left.sessionId, countFrames(guest));
  assert.equal(during >= 10, true);
  server = await startServer(room.dataPath, {
    XXII_TURN_SECRET: crypto.randomUUID(),
    XXII_TURN_PUBLIC_ADDRESS: '127.0.0.1',
  });
  t.after(() => stopServer(server));
  await waitFor(browser, left.sessionId, RESTORED, 20000);
  await waitFor(browser, right.sessionId, RESTORED, 20000);
  assert.equal(await run(left.sessionId, hasTurn), true);
  assert.equal(await run(right.sessionId, hasTurn), true);
  await watchMedia(browser, left.sessionId, guest);
  await watchMedia(browser, right.sessionId, host.endpoint);
});
