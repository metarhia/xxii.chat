'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { launch, startCallServer, CALL_FLAGS, JOIN, JOINED, openPerson } =
  harness;

const waitFor = harness.waiter({ timeoutMs: 20000 });

const encodingCheck = (endpoint, active) => {
  const remote = JSON.stringify(endpoint);
  return `const sender = app.callSession.sender(${remote}, 'camera');
    const encoding = sender?.getParameters().encodings?.[0];
    return encoding?.maxBitrate === 800000 && encoding.active === ${active};`;
};

// Without statistics the links keep the row of the group: how a link adapts
// to the measured bandwidth depends on the machine, and `media-policy.js`
// checks it
const UNMEASURED = `const { prototype } = RTCPeerConnection;
  prototype.getStats = async () => new Map();
  return true;`;

const tileAction = (endpoint, body) => {
  const remote = JSON.stringify(endpoint);
  return `const tiles = document.querySelectorAll('.call-tile');
    const tile = [...tiles].find(
      (item) => item.dataset.endpoint === ${remote});
    if (!tile) throw new Error('Missing remote tile');
    ${body}
    return true;`;
};

test(
  'four-person bandwidth, hidden tile restoration and audio only',
  {
    timeout: 180000,
  },
  async (t) => {
    const general = JSON.stringify(await harness.general());
    await startCallServer(t);
    const browser = await launch(t, CALL_FLAGS);
    const run = (session, body) => harness.run(browser, session, body);
    const people = [];
    const left = await openPerson(t, browser);
    people.push(left);
    await run(left, UNMEASURED);
    const host = await run(
      left,
      `app.selectChat(${general});
    await app.startCall(${general});
    return { endpoint: app.callSession.endpoint, token: app.callToken };`,
    );
    await run(left, JOIN);
    await waitFor(browser, left, JOINED);
    for (let index = 1; index < 4; index++) {
      const session = await openPerson(t, browser);
      people.push(session);
      await run(session, UNMEASURED);
      await run(
        session,
        `app.selectChat(${general});
      await app.startCall(${general}, { token: ${JSON.stringify(host.token)} });
      return true;`,
      );
      await run(session, JOIN);
      await waitFor(browser, session, JOINED);
    }
    const right = people[1];
    for (const session of people) {
      await waitFor(
        browser,
        session,
        `const session = app.callSession;
      if (session?.linkCount !== 3) return false;
      return app.callStage.people.every((person) => {
        if (person.endpoint === session.endpoint) return true;
        const encoding = session.sender(person.endpoint, 'camera')
          ?.getParameters().encodings?.[0];
        return encoding?.maxBitrate === 800000;
      });`,
      );
    }
    const remote = await run(right, 'return app.callSession.endpoint;');
    await browser.request('Page.bringToFront', {}, right);
    await waitFor(browser, left, encodingCheck(remote, true));
    await run(right, tileAction(host.endpoint, `tile.style.display = 'none';`));
    await waitFor(browser, left, encodingCheck(remote, false));
    const independent = await run(
      right,
      `const sender = app.callSession.sender(
    ${JSON.stringify(host.endpoint)}, 'camera');
    return sender.getParameters().encodings[0].maxBitrate === 800000;`,
    );
    assert.equal(independent, true);
    await run(right, tileAction(host.endpoint, `tile.style.display = '';`));
    await waitFor(browser, left, encodingCheck(remote, true));
    await run(
      right,
      tileAction(
        host.endpoint,
        `tile.querySelector('[data-action="tile-menu"]').click();
    document.querySelector(
      '.call-tile-menu [data-action="audio-only"]').click();`,
      ),
    );
    await waitFor(browser, left, encodingCheck(remote, false));
    await waitFor(browser, right, encodingCheck(host.endpoint, false));
    assert.equal(
      await run(
        right,
        `const receiver = app.callSession.receiver(
    ${JSON.stringify(host.endpoint)}, 'camera');
    return receiver.track.enabled === false &&
      app.callStage.videoTrack(${JSON.stringify(host.endpoint)}) === null;`,
      ),
      true,
    );
    await run(
      right,
      tileAction(
        host.endpoint,
        `tile.querySelector('[data-action="tile-menu"]').click();
    document.querySelector(
      '.call-tile-menu [data-action="audio-only"]').click();`,
      ),
    );
    await waitFor(browser, left, encodingCheck(remote, true));
    await waitFor(
      browser,
      right,
      `const receiver = app.callSession.receiver(
    ${JSON.stringify(host.endpoint)}, 'camera');
    return receiver.track.enabled === true;`,
    );
    for (const session of people) await run(session, 'await app.closeCall();');
  },
);
