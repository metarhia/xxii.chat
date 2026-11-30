'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const {
  ORIGIN,
  launch,
  front,
  keep,
  nickScript,
  CALL_FLAGS,
  READY,
  JOIN,
  JOINED,
  openAt,
} = harness;

const CHAT = JSON.stringify('general');

const waitFront = (browser, session, body, timeoutMs = 20000) =>
  harness.waitFront(browser, session, body, timeoutMs);

const links = (count) => `const session = app.callSession;
  if (!session || session.phase !== 'joined') return false;
  return session.linkCount === ${count};`;

const tileAction = (endpoint, action) => {
  const remote = JSON.stringify(endpoint);
  const name = JSON.stringify(action);
  return `const remote = ${remote};
    const tile = document.querySelector(
      '#call-view [data-endpoint="' + remote + '"]');
    if (!tile) throw new Error('no tile');
    tile.querySelector('[data-action="tile-menu"]').click();
    const item = document.querySelector(
      '.call-tile-menu [data-action="' + ${name} + '"]');
    if (!item) throw new Error('no ' + ${name});
    item.click();
    return true;`;
};

const menuClick = (selector) => {
  const target = JSON.stringify(selector);
  return `const target = ${target};
    let item = document.querySelector(
      '.call-bar-menu:not(.hidden) ' + target);
    if (!item) {
      const control = document.querySelector(
        '#call-view .call-controls [data-action="reactions"]');
      if (!control) throw new Error('no reactions control');
      control.click();
      item = document.querySelector(
        '.call-bar-menu:not(.hidden) ' + target);
    }
    if (!item) throw new Error('no ' + target);
    item.click();
    return true;`;
};

const clickHand = menuClick('[data-action="hand"]');

const rosterIs = (endpoints) => {
  const expected = JSON.stringify(endpoints);
  return `const items = document.querySelectorAll(
    '.call-people .call-roster li');
    const raised = [];
    for (const item of items) {
      const hand = item.querySelector('.roster-hand');
      if (hand) raised.push(item.dataset.endpoint);
    }
    if (JSON.stringify(raised) !== ${JSON.stringify(expected)}) {
      throw new Error(JSON.stringify(raised));
    }
    return true;`;
};

const badgeIs = (endpoint, text) => {
  const remote = JSON.stringify(endpoint);
  return `const tile = document.querySelector(
    '#call-view .call-tile[data-endpoint=' + JSON.stringify(${remote}) + ']');
    const badge = tile ? tile.querySelector('.call-hand-badge') : null;
    const shown = badge && !badge.classList.contains('hidden');
    const got = shown ? badge.textContent : '';
    if (got !== ${JSON.stringify(text)}) throw new Error(got);
    return true;`;
};

const handLabel = (isRaised) => {
  const name = isRaised ? 'Reactions, hand raised' : 'Reactions';
  return `const button = document.querySelector(
    '#call-view .call-controls [data-action="reactions"]');
    const text = button ? button.getAttribute('aria-label') : '';
    if (text !== ${JSON.stringify(name)}) throw new Error(text);
    return true;`;
};

const floats = (endpoint, count, emoji = '') => {
  const remote = JSON.stringify(endpoint);
  return `const tile = document.querySelector(
    '#call-view .call-tile[data-endpoint=' + JSON.stringify(${remote}) + ']');
    const items = tile ? tile.querySelectorAll('.call-reaction') : [];
    if (items.length !== ${count}) throw new Error('count ' + items.length);
    const first = items.length > 0 ? items[0].textContent : '';
    if (${JSON.stringify(emoji)} !== '' && first !== ${JSON.stringify(emoji)}) {
      throw new Error(first);
    }
    return true;`;
};

const burst = (emoji) => `const sent = new Array(10).fill(false);
  for (let index = 0; index < sent.length; index++) {
    sent[index] = app.callStage.react(${JSON.stringify(emoji)});
  }
  return sent.filter(Boolean).length;`;

const flood = (endpoint, emoji) => `for (let index = 0; index < 10; index++) {
    app.callStage.onPeerMessage({
      endpoint: ${JSON.stringify(endpoint)},
      message: { type: 'reaction', emoji: ${JSON.stringify(emoji)} },
    });
  }
  return true;`;

const join = async (t, browser, nick, token, host) => {
  const person = keep(
    t,
    browser,
    await openAt(browser, `${ORIGIN}/`, nickScript(nick)),
  );
  const run = (body) => harness.run(browser, person.sessionId, body);
  await waitFront(browser, person.sessionId, READY);
  const given = JSON.stringify(token);
  const options = host ? '' : `, { token: ${given} }`;
  const endpoint = await run(
    `app.selectChat(${CHAT});
    await app.startCall(${CHAT}${options});
    return app.callSession.endpoint;`,
  );
  await front(browser, person.sessionId);
  await run(JOIN);
  await waitFront(browser, person.sessionId, JOINED);
  return { ...person, endpoint, run };
};

test(
  'scenario 12: hands ordered by time, reactions on other tiles',
  { timeout: 240000 },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const host = keep(
      t,
      browser,
      await openAt(browser, `${ORIGIN}/`, nickScript('alex')),
    );
    await waitFront(browser, host.sessionId, READY);
    const started = await harness.run(
      browser,
      host.sessionId,
      `app.selectChat(${CHAT});
      await app.startCall(${CHAT});
      return { token: app.callToken, endpoint: app.callSession.endpoint };`,
    );
    await front(browser, host.sessionId);
    await harness.run(browser, host.sessionId, JOIN);
    await waitFront(browser, host.sessionId, JOINED);
    const kim = await join(t, browser, 'kim', started.token, false);
    const announced = (text) => `const live = document.querySelector(
      '#call-announcements[aria-live="polite"]');
      return live.textContent.includes(${JSON.stringify(text)});`;
    const visibleToast = (
      name,
      action,
    ) => `const toast = document.querySelector('#call-toast');
      const nick = ${JSON.stringify(name)};
      return !toast.hidden && toast.textContent.includes(nick) &&
        toast.textContent.includes(${JSON.stringify(action)});`;
    await waitFront(browser, host.sessionId, announced('kim joined'));
    await waitFront(browser, host.sessionId, visibleToast('kim', 'joined'));
    const sam = await join(t, browser, 'sam', started.token, false);
    const all = [host, kim, sam];
    for (const person of all) {
      await waitFront(browser, person.sessionId, links(2), 30000);
    }
    const hostId = started.endpoint;
    const wait = (person, body, ms = 10000) =>
      waitFront(browser, person.sessionId, body, ms);
    const click = async (person, body) => {
      await front(browser, person.sessionId);
      await harness.run(browser, person.sessionId, body);
    };

    await click(kim, clickHand);
    await wait(host, rosterIs([kim.endpoint]));
    await wait(host, announced('kim raised a hand'));
    await click(sam, clickHand);
    await wait(host, rosterIs([kim.endpoint, sam.endpoint]));
    await click(host, clickHand);
    const order = [kim.endpoint, sam.endpoint, hostId];
    for (const person of all) {
      await wait(person, rosterIs(order));
      await wait(person, badgeIs(kim.endpoint, '✋ 1'));
      await wait(person, badgeIs(sam.endpoint, '✋ 2'));
      await wait(person, badgeIs(hostId, '✋ 3'));
    }
    await wait(sam, handLabel(true));

    await click(host, tileAction(sam.endpoint, 'lower-hand'));
    for (const person of all) {
      await wait(person, rosterIs([kim.endpoint, hostId]));
      await wait(person, badgeIs(hostId, '✋ 2'));
    }
    await wait(sam, handLabel(false));
    await wait(kim, handLabel(true));
    await click(kim, clickHand);
    await wait(host, rosterIs([hostId]));
    await wait(kim, handLabel(false));

    await click(kim, menuClick('[data-action="react"][data-reaction="🎉"]'));
    await wait(kim, floats(kim.endpoint, 1, '🎉'));
    await wait(host, floats(kim.endpoint, 1, '🎉'));
    await wait(sam, floats(kim.endpoint, 1, '🎉'));
    await wait(host, floats(kim.endpoint, 0), 8000);
    await wait(sam, floats(kim.endpoint, 0), 8000);

    await front(browser, kim.sessionId);
    const sent = await harness.run(browser, kim.sessionId, burst('👏'));
    assert.equal(sent, 3);
    await wait(host, floats(kim.endpoint, 3, '👏'));
    await wait(sam, floats(kim.endpoint, 3, '👏'));
    await delay(500);
    await wait(host, floats(kim.endpoint, 3, '👏'));
    await wait(host, floats(kim.endpoint, 0), 8000);

    await front(browser, host.sessionId);
    await harness.run(browser, host.sessionId, flood(kim.endpoint, '😂'));
    await wait(host, floats(kim.endpoint, 3, '😂'));
    await harness.run(browser, host.sessionId, flood(kim.endpoint, '💩'));
    await wait(host, floats(kim.endpoint, 3, '😂'));
    await browser.request(
      'Emulation.setDeviceMetricsOverride',
      { width: 320, height: 650, mobile: true, deviceScaleFactor: 2 },
      host.sessionId,
    );
    await wait(
      host,
      `const strip = document.querySelector('.phone-strip');
      const main = document.querySelector('.call-tile.featured');
      return strip && !strip.hidden && strip.children.length === 2 &&
        main.getBoundingClientRect().height > strip.clientHeight;`,
    );
    await click(sam, 'await app.closeCall(); return true;');
    await wait(host, announced('sam left'));
    await wait(host, visibleToast('sam', 'left'));
  },
);
