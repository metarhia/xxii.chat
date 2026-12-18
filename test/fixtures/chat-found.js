'use strict';

const { openAs, run, wait, openChat } = require('../harness.js');

const KINDS = {
  chat: { mode: 'open', writers: 'all' },
  group: { mode: 'ordinary', writers: 'all' },
  closed: { mode: 'closed', writers: 'all' },
  feed: { mode: 'open', writers: 'leaders' },
};

const openSizedAs = async (t, browser, nick, viewport) => {
  const tab = await openAs(t, browser, nick);
  const request = (method, params) =>
    browser.request(method, params, tab.sessionId);
  const metrics = { ...viewport, deviceScaleFactor: 1 };
  await request('Emulation.setDeviceMetricsOverride', metrics);
  const touch = { enabled: viewport.mobile };
  await request('Emulation.setTouchEmulationEnabled', touch);
  return tab;
};

const foundChat = async (browser, session, { kind = 'chat', name }) => {
  const founding = JSON.stringify(KINDS[kind]);
  const about = JSON.stringify({ name });
  const chat = await run(
    browser,
    session,
    `const { chat } = await app.api.chat.found(${founding});
    await app.api.chat.send({ chat, type: 'about', body: ${about} });
    return chat;`,
  );
  await openChat(browser, session, chat);
  const shown = JSON.stringify(name);
  await wait(
    browser,
    session,
    `return app.groups.nameOf(app.chat) === ${shown};`,
  );
  return chat;
};

module.exports = { foundChat, openSizedAs };
