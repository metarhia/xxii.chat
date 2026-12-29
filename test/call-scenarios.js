'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const {
  MEDIA_FLAGS,
  ORIGIN,
  launch,
  startCallServer,
  stopServer,
  untilLoaded,
  front,
  waitFront,
  READY,
  JOIN,
  audioLevel,
} = harness;

const EXTRA = '--disable-features=WebRtcHideLocalIpsWithMdns';
const CALL_TIMEOUT_MS = 10000;
const LEAVE_MS = CALL_TIMEOUT_MS / 2;
const FLAGS = MEDIA_FLAGS.concat([EXTRA]);
const PING = `setInterval(() => {
  const session = app.callSession;
  if (!session || session.phase !== 'joined') return;
  const call = session.call;
  const endpoint = session.endpoint;
  app.api.call.ping({ call, endpoint });
}, 500);
return true;`;

const waitFor = harness.waiter({ timeoutMs: 15000 });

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
  if (text.replace(/[\\u2068\\u2069]/g, '').includes('2 in call')) return true;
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
  if (phase !== 'joined' || links !== 0) {
    throw new Error(phase + ' links ' + links);
  }
  const [live] = await app.api.call.active({ call: session.call });
  if (live?.count !== 1) throw new Error('participants ' + live?.count);
  return true;`;

const boot = async (t, environment = { XXII_TURN_SECRET: '' }) => {
  const server = await startCallServer(t, environment);
  const browser = await launch(t, FLAGS);
  const run = (session, body) => harness.run(browser, session, body);
  const left = await harness.openAs(t, browser);
  const right = await harness.openAs(t, browser);
  return { server, browser, run, left, right };
};

const beginPair = async (t) => {
  const general = JSON.stringify(await harness.general());
  const room = await boot(t);
  const { run, left, right } = room;
  const host = await run(
    left.sessionId,
    `app.selectChat(${general});
      await app.startCall(${general});
      const endpoint = app.callSession.endpoint;
      const token = app.callToken;
      return { endpoint, token };`,
  );
  assert.equal(typeof host.token, 'string');
  assert.equal(host.token.length > 0, true);
  const given = JSON.stringify(host.token);
  const guest = await run(
    right.sessionId,
    `app.selectChat(${general});
      await app.startCall(${general}, { token: ${given} });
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
  const general = JSON.stringify(await harness.general());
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

  const third = await harness.openAs(t, browser);
  const given = JSON.stringify(host.token);
  await run(
    third.sessionId,
    `app.selectChat(${general});
      await app.startCall(${general}, { token: ${given} });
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
  const general = JSON.stringify(await harness.general());
  const { browser, run, left, right } = await boot(t);
  const host = left.sessionId;
  const guest = right.sessionId;
  const size = { width: 390, height: 844, mobile: true, deviceScaleFactor: 2 };
  for (const tab of [host, guest]) {
    await browser.request('Emulation.setDeviceMetricsOverride', size, tab);
    await run(tab, `app.selectChat(${general}); return true;`);
  }
  await run(guest, `app.syncUsername('bob'); return true;`);
  await run(host, `await app.startCall(${general}); return true;`);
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
  await run(guest, `await app.startCall(${general}, { call: 'expired' });`);
  await waitFront(browser, guest, linked(1));
});

test('pagehide leaves on reload', { timeout: 120000 }, async (t) => {
  const general = JSON.stringify(await harness.general());
  const environment = { XXII_CALL_TIMEOUT_MS: `${CALL_TIMEOUT_MS}` };
  const { browser, run, left, right } = await boot(t, environment);
  const opened = await run(
    left.sessionId,
    `app.selectChat(${general});
      await app.startCall(${general});
      const endpoint = app.callSession.endpoint;
      const token = app.callToken;
      return { endpoint, token };`,
  );
  const given = JSON.stringify(opened.token);
  await run(
    right.sessionId,
    `app.selectChat(${general});
      await app.startCall(${general}, { token: ${given} });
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
  await waitFor(browser, left.sessionId, GONE, LEAVE_MS);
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
  await waitFor(browser, left.sessionId, GONE, LEAVE_MS);
});

test('video survives a server restart', { timeout: 180000 }, async (t) => {
  const room = await beginPair(t);
  const { browser, run, left, right, host, guest } = room;
  const hasTurn = `const { deviceActions } = app;
    const { iceServers } = await deviceActions.iceConfiguration();
    const urls = iceServers.flatMap(server => server.urls);
    return urls.some(url => url.startsWith('turn:'));`;
  await waitFor(browser, left.sessionId, linked(1), 20000);
  await waitFor(browser, right.sessionId, linked(1), 20000);
  await watchMedia(browser, left.sessionId, guest);
  assert.equal(await run(left.sessionId, hasTurn), false);
  await stopServer(room.server);
  await front(browser, left.sessionId);
  const during = await run(left.sessionId, countFrames(guest));
  assert.equal(during >= 10, true);
  await startCallServer(
    t,
    {
      XXII_TURN_SECRET: crypto.randomUUID(),
      XXII_TURN_PUBLIC_ADDRESS: '127.0.0.1',
    },
    room.server.xxiiData,
  );
  await waitFor(browser, left.sessionId, RESTORED, 20000);
  await waitFor(browser, right.sessionId, RESTORED, 20000);
  assert.equal(await run(left.sessionId, hasTurn), true);
  assert.equal(await run(right.sessionId, hasTurn), true);
  await watchMedia(browser, left.sessionId, guest);
  await watchMedia(browser, right.sessionId, host.endpoint);
});

const GROUP_CALL = `const call = app.liveCalls.inChat(app.chat);
  return Boolean(call) && app.groups.canCall(app.chat, true);`;

const groupOf = (members) => `const { randomId } = await import('/ids.js');
  const { chatIdOf } = await import('/chat-entry.js');
  const founder = app.userId;
  const mode = 'ordinary';
  const founding = { mode, writers: 'all', founder, salt: randomId() };
  const chat = 'chat:' + mode + ':' + (await chatIdOf(founding));
  const owner = { userId: founder, role: 'owner' };
  const add = [owner, ...${JSON.stringify(members)}].sort((a, b) =>
    a.userId < b.userId ? -1 : 1);
  const body = { add, remove: [], founding };
  await app.api.chat.send({ chat, type: 'members', body });
  return chat;`;

const acceptGroup = (chat) => `const chat = ${JSON.stringify(chat)};
  if (!app.groups.isRequest(chat)) return false;
  app.groups.accept(chat);
  return !app.groups.isRequest(chat);`;

const ownsGroup = (chat) =>
  `return app.groups.roleOf(${JSON.stringify(chat)}) === 'owner';`;

const joinGroupCall = (chat, call, token) => {
  const options = JSON.stringify({ call, token });
  return `app.selectChat(${JSON.stringify(chat)});
    await app.startCall(app.chat, ${options});
    return true;`;
};

const rosterOf = (count, mics) => `const people = app.callStage.people;
  if (people.length !== ${count}) throw new Error('people ' + people.length);
  return people.filter((person) => person.mic).length === ${mics};`;

test('a group call: a reader listens, others see nothing', async (t) => {
  await startCallServer(t, { XXII_TURN_SECRET: '' });
  const browser = await launch(t, FLAGS);
  const run = (session, body) => harness.run(browser, session, body);
  const userOf = (person) => run(person.sessionId, 'return app.userId;');
  const ready = async () => {
    const context = await harness.newContext(t, browser);
    const person = await harness.openTab(browser, context, `${ORIGIN}/`);
    await untilLoaded(browser, person.sessionId);
    await harness.acceptPerson(browser, person.sessionId);
    await waitFor(browser, person.sessionId, READY, 30000);
    return person;
  };
  const owner = await ready();
  const member = await ready();
  const reader = await ready();
  const second = await ready();
  const outsider = await ready();
  const members = [
    { userId: await userOf(member), role: 'member' },
    { userId: await userOf(second), role: 'member' },
    { userId: await userOf(reader), role: 'reader' },
  ];
  const chat = await run(owner.sessionId, groupOf(members));
  for (const person of [member, second, reader]) {
    await waitFor(browser, person.sessionId, acceptGroup(chat), 30000);
  }
  await waitFront(browser, owner.sessionId, ownsGroup(chat));
  await run(
    owner.sessionId,
    `app.selectChat(${JSON.stringify(chat)});
    await app.startCall(app.chat);
    return true;`,
  );
  await run(owner.sessionId, JOIN);
  await waitFront(browser, owner.sessionId, harness.JOINED);
  const call = await run(owner.sessionId, 'return app.callSession.call;');
  const token = await run(owner.sessionId, 'return app.callToken;');
  for (const person of [member, second, reader]) {
    await front(browser, person.sessionId);
    await run(
      person.sessionId,
      `app.selectChat(${JSON.stringify(chat)});
      return true;`,
    );
    await waitFor(browser, person.sessionId, GROUP_CALL, 30000);
    await run(person.sessionId, joinGroupCall(chat, call, token));
    await run(person.sessionId, JOIN);
    await waitFront(browser, person.sessionId, harness.JOINED);
  }
  await waitFor(browser, owner.sessionId, rosterOf(4, 3), 30000);
  const refused = await run(
    reader.sessionId,
    `const { call, endpoint } = app.callSession;
    try {
      await app.api.call.update({ call, endpoint, mic: true });
      return 'allowed';
    } catch (error) {
      return error.code ?? error.message;
    }`,
  );
  assert.equal(['call/forbidden', 'Forbidden'].includes(refused), true);
  const seen = await run(
    outsider.sessionId,
    `const all = await app.api.call.active({});
    const one = await app.api.call.active({ call: ${JSON.stringify(call)} });
    return { all: all.map((item) => item.call), one: one.length };`,
  );
  assert.deepEqual(seen, { all: [], one: 0 });
  const listed = await run(member.sessionId, 'return app.api.call.active({});');
  assert.deepEqual(
    listed.map((item) => [item.call, item.chat]),
    [[call, chat]],
  );
});
