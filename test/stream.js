'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const harness = require('./harness.js');

const { CALL_FLAGS } = harness;
const STREAM_FLAGS = CALL_FLAGS.concat([
  '--allow-loopback-in-peer-connection',
  '--disable-accelerated-video-encode',
  '--disable-accelerated-video-decode',
]);

const STUDIO = '.call-bar-menu [data-action=studio]';
const MORE = '.call-controls [data-action=more]';
const GO_LIVE = '.call-studio [data-action=go-live]';
const STOP_LIVE = '.call-bar-menu [data-action=stop-live]';
const CHIP = '.call-topbar .call-live';
const STATUS = '.call-studio .stream-status';
const STUDIO_DESTINATIONS = '.call-studio [data-studio-section=destinations]';
const TOKEN = 'test-token';
const NAME = 'Local WHIP';
const FRAMES = 30;
const STARTUP_MS = 35000;

const quote = JSON.stringify;

const withContext = (body, operation) =>
  operation.catch((error) => {
    if (!error.message.startsWith('Browser ')) throw error;
    const expression = body.trim().split('\n', 1)[0];
    throw new Error(`${error.message}\nEvaluating: ${expression}`, {
      cause: error,
    });
  });

const storedDestination = `const unit = app.api.localprefs;
  const { binding } = await unit.state();
  const { items } = await unit.privatePage({ binding });
  const text = items.find(([key]) => key === 'xxii:destinations')?.[1];
  const saved = text ? JSON.parse(text)[0] : null;`;

const openPage = async (t, browser, url, nick = '') => {
  const { browserContextId } = await browser.request(
    'Target.createBrowserContext',
  );
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  const target = await browser.request('Target.createTarget', {
    browserContextId,
    url: 'about:blank',
  });
  const { sessionId } = await browser.request('Target.attachToTarget', {
    ...target,
    flatten: true,
  });
  const request = (method, params = {}) =>
    browser.request(method, params, sessionId);
  await request('Runtime.enable');
  await request('Page.enable');
  if (nick) {
    await request('Page.addScriptToEvaluateOnNewDocument', {
      source: `globalThis.__xxiiTestNick = ${quote(nick)};`,
    });
  }
  await request('Page.navigate', { url });
  await request('Page.bringToFront');
  const front = () => request('Page.bringToFront');
  const evaluate = (body) =>
    withContext(
      body,
      browser.evaluate(sessionId, `(async () => { ${body} })()`),
    );
  const app = 'const app = globalThis.__xxiiStreamApp;';
  const inspect = (body) =>
    withContext(
      body,
      browser.evaluate(sessionId, `(() => { ${app} ${body} })()`),
    );
  const run = (body) =>
    withContext(
      body,
      browser.evaluate(sessionId, `(async () => { ${app} ${body} })()`),
    );
  const wait = async (body, execute = inspect, timeoutMs = 25000) => {
    const deadline = Date.now() + timeoutMs;
    let detail = 'condition returned false';
    while (Date.now() < deadline) {
      try {
        if (await execute(body)) return;
      } catch (error) {
        detail = error.message;
        if (detail.startsWith('Browser command timed out:')) break;
      }
      await delay(100);
    }
    throw new Error(`Browser condition failed: ${quote(detail)} ${body}`);
  };
  const click = (selector) =>
    inspect(`document.querySelector(${quote(selector)}).click();`);
  return { sessionId, front, evaluate, inspect, run, wait, click };
};

const openPerson = async (t, browser, nick) => {
  const page = await openPage(t, browser, harness.ORIGIN, nick);
  const ready = `return app.connected && app.mesh.peers.has(app.deviceId) &&
    Boolean(globalThis.__xxiiHostedSetup);`;
  await harness.wait(browser, page.sessionId, ready, STARTUP_MS);
  await harness.run(
    browser,
    page.sessionId,
    `await app.personalReady;
    globalThis.__xxiiStreamApp = app;
    app.preferences.set('recordingQuality', '720p30');
    if (app.preferences.settings.recordingQuality !== '720p30') {
      throw new Error('Could not set the fixture program size');
    }
    return true;`,
  );
  return page;
};

const join = async (page, token = '') => {
  await page.front();
  const joined = await page.run(`app.selectChat('general');
    await app.startCall('general', { token: ${quote(token)} });
    return { token: app.callToken, endpoint: app.callSession.endpoint };`);
  await page.click('#prejoin [data-action=join]');
  await page.wait(`return app.callStage?.mode === 'call';`);
  return joined;
};

const receiverCode = (offer) => `
  const connection = new RTCPeerConnection();
  window.receivers = window.receivers ?? [];
  const entry = { connection, frames: 0, audio: null };
  window.receivers.push(entry);
  connection.ontrack = ({ track }) => {
    if (track.kind === 'audio') {
      entry.audio = track;
      return;
    }
    const video = document.createElement('video');
    video.muted = true;
    video.srcObject = new MediaStream([track]);
    document.body.append(video);
    video.play().catch(() => undefined);
    const count = () => {
      entry.frames++;
      video.requestVideoFrameCallback(count);
    };
    video.requestVideoFrameCallback(count);
  };
  const offer = { type: 'offer', sdp: ${quote(offer)} };
  await connection.setRemoteDescription(offer);
  await connection.setLocalDescription(await connection.createAnswer());
  if (connection.iceGatheringState !== 'complete') {
    await new Promise((resolve) => {
      connection.onicegatheringstatechange = () => {
        if (connection.iceGatheringState === 'complete') resolve();
      };
      setTimeout(resolve, 3000);
    });
  }
  return connection.localDescription.sdp;
`;

const readBody = async (request) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks).toString();
};

const addressType = (address = '') => {
  if (!address) return '';
  if (address.startsWith('127.') || address === '::1') return 'loopback';
  if (address.endsWith('.local')) return 'mDNS';
  return address.includes(':') ? 'IPv6' : 'IPv4';
};

const fragmentsOf = (sdp = '') =>
  [...sdp.matchAll(/^a=ice-ufrag:(\S+)/gm)].map(([, fragment]) => fragment);

const describeSdp = (sdp) => {
  const summary = [];
  for (const line of sdp.split(/\r?\n/)) {
    if (!line.startsWith('a=candidate:')) continue;
    const [, component, protocol, , address, port, , type] = line.split(' ');
    summary.push({
      component,
      protocol,
      address: addressType(address),
      port,
      type,
    });
  }
  return summary;
};

const iceSnapshot = async (connection, local, remote) => {
  if (!connection) return null;
  const report = await connection.getStats();
  const candidate = (id) => {
    const row = report.get(id);
    if (!row) return null;
    const { address, candidateType, port, protocol } = row;
    return { address: addressType(address), candidateType, port, protocol };
  };
  const transports = [];
  const pairs = [];
  for (const row of report.values()) {
    if (row.type === 'transport') {
      const { iceRole, dtlsState, selectedCandidatePairId } = row;
      transports.push({ iceRole, dtlsState, selectedCandidatePairId });
    } else if (row.type === 'candidate-pair') {
      const { id, state, nominated, requestsSent, responsesReceived } = row;
      const local = candidate(row.localCandidateId);
      const remote = candidate(row.remoteCandidateId);
      pairs.push({
        id,
        state,
        nominated,
        requestsSent,
        responsesReceived,
        local,
        remote,
      });
    }
  }
  const matches = (description, sent) => {
    const fragments = fragmentsOf(description?.sdp);
    if (!description || !sent) return null;
    return JSON.stringify(fragments) === JSON.stringify(sent);
  };
  const { connectionState, iceConnectionState, iceGatheringState } = connection;
  return {
    connectionState,
    iceConnectionState,
    iceGatheringState,
    localCandidates: describeSdp(connection.localDescription?.sdp ?? ''),
    remoteCandidates: describeSdp(connection.remoteDescription?.sdp ?? ''),
    localGenerationMatches: matches(connection.localDescription, local),
    remoteGenerationMatches: matches(connection.remoteDescription, remote),
    transports,
    pairs,
  };
};

const iceProbe = (connection, local, remote) => `
  const addressType = ${addressType};
  const fragmentsOf = ${fragmentsOf};
  const describeSdp = ${describeSdp};
  const iceSnapshot = ${iceSnapshot};
  return iceSnapshot(${connection}, ${quote(local)}, ${quote(remote)});
`;

const watchPublisher = (host) =>
  host.inspect(`
  const Connection = globalThis.RTCPeerConnection;
  window.whipPublishers = [];
  globalThis.RTCPeerConnection = new Proxy(Connection, {
    construct(target, args, newTarget) {
      const connection = Reflect.construct(target, args, newTarget);
      window.whipPublishers.push(connection);
      return connection;
    },
  });
`);

const startEndpoint = async (t, receiver, isCors = true) => {
  const requests = [];
  const plan = [];
  const server = http.createServer(async (request, response) => {
    if (isCors) {
      response.setHeader('Access-Control-Allow-Origin', '*');
      response.setHeader('Access-Control-Expose-Headers', 'Location, Link');
    }
    if (request.method === 'OPTIONS') {
      if (isCors) {
        response.setHeader(
          'Access-Control-Allow-Headers',
          'Authorization, Content-Type',
        );
        response.setHeader(
          'Access-Control-Allow-Methods',
          'POST, DELETE, OPTIONS',
        );
      }
      requests.push({
        method: 'OPTIONS',
        headers: request.headers,
        status: 204,
      });
      response.writeHead(204).end();
      return;
    }
    const body = await readBody(request);
    const at = Date.now();
    const { method, url, headers } = request;
    const exchange = { method, url, headers, body, at };
    requests.push(exchange);
    if (method === 'DELETE') {
      exchange.status = 200;
      response.writeHead(200).end();
      return;
    }
    const status = plan.length > 0 ? plan.shift() : 201;
    if (status !== 201) {
      exchange.status = status;
      response.writeHead(status).end();
      return;
    }
    try {
      const answer = await receiver.evaluate(receiverCode(body));
      exchange.offer = describeSdp(body);
      exchange.answer = describeSdp(answer);
      exchange.offerFragments = fragmentsOf(body);
      exchange.answerFragments = fragmentsOf(answer);
      exchange.status = 201;
      response.setHeader('Content-Type', 'application/sdp');
      response.setHeader('Location', '/whip/1');
      response.writeHead(201).end(answer);
    } catch (error) {
      exchange.status = 500;
      exchange.error = error.message.split('\n')[0];
      response.writeHead(500).end(error.message);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address();
  const of = (method) => requests.filter((item) => item.method === method);
  return { url: `http://127.0.0.1:${port}/whip`, requests, plan, of, receiver };
};

const addDestination = async (page, url) => {
  const control = (selector) => `${STUDIO_DESTINATIONS} ${selector}`;
  await page.click(MORE);
  await page.click(STUDIO);
  await page.wait(
    `return document.querySelector('.call-studio[data-open]')
      ?.checkVisibility();`,
    page.inspect,
  );
  await page.click(control('[data-stream-action=add-destination]'));
  await page.wait(
    `return document.querySelector(
      ${quote(control('[data-stream-editor]'))})?.hidden === false;`,
    page.inspect,
  );
  await page.inspect(`const section = document.querySelector(
    ${quote(STUDIO_DESTINATIONS)});
    const set = (name, value) => {
      const control = section.querySelector('[data-stream=' + name + ']');
      control.value = value;
      control.dispatchEvent(new Event('change', { bubbles: true }));
    };
    set('name', ${quote(NAME)});
    set('url', ${quote(url)});
    set('token', ${quote(TOKEN)});
    set('bitrate', '4');`);
  await page.click(control('[data-stream-action=save-destination]'));
  await page.wait(
    `const label = document.querySelector(
      '#settings-streaming .call-roster .check');
      return label?.textContent === ${quote(NAME)};`,
    page.inspect,
  );
  await page.click(control('[data-stream=enabled]'));
  await page.wait(`return app.callStage.streaming.destinations[0]?.enabled &&
    !document.querySelector(${quote(GO_LIVE)}).disabled &&
    document.querySelector('#settings-streaming [data-stream=enabled]')
      .checked;`);
};

const mbpsOf = (page) =>
  page.run(`const text = document.querySelector(${quote(STATUS)}).textContent;
    const match = /^LIVE · (\\d+\\.\\d) Mbps/.exec(text);
    return match ? Number(match[1]) : 0;`);

const hasChip = (shown, title) => `
  const chip = document.querySelector(${quote(CHIP)});
  return chip.checkVisibility() === ${shown} && ${
    shown
      ? `chip.textContent === '● LIVE' && chip.title === ${quote(title)}`
      : 'true'
  };`;

const watchAnnouncements = (page) =>
  page.run(`window.announced = [];
    const region = document.querySelector('#call-announcements');
    const options = { childList: true, subtree: true, characterData: true };
    new MutationObserver(() => window.announced.push(region.textContent))
      .observe(region, options);`);

const announced = (text) =>
  `return window.announced.some((line) => line.includes(${quote(text)}));`;

const waitLive = async (host, endpoint) => {
  try {
    await host.wait(
      'return app.callStage.people.some((person) => person.live);',
    );
  } catch (cause) {
    const status = await host.inspect(
      `return document.querySelector(${quote(STATUS)})?.textContent;`,
    );
    const exchanges = endpoint.requests.map((entry) => {
      const { method, status, offer, answer, error } = entry;
      return { method, status, offer, answer, error };
    });
    const accepted = endpoint.requests.findLast(({ status }) => status === 201);
    const { offerFragments, answerFragments } = accepted ?? {};
    const publisher = `window.whipPublishers.findLast((connection) =>
      connection.getTransceivers().some(({ direction }) => direction ===
        'sendonly'))`;
    const receiver = 'window.receivers?.at(-1)?.connection';
    const results = await Promise.allSettled([
      host.run(iceProbe(publisher, offerFragments, answerFragments)),
      endpoint.receiver.evaluate(
        iceProbe(receiver, answerFragments, offerFragments),
      ),
    ]);
    const peers = results.map((result) =>
      result.status === 'fulfilled'
        ? result.value
        : { error: result.reason.message },
    );
    const detail = JSON.stringify({ status, exchanges, peers });
    throw new Error(`WHIP did not reach live state ${detail}`, { cause });
  }
};

const startRelayServer = async (t) => {
  const dataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-data-'));
  const environment = {
    XXII_STREAM_ALLOW_HTTP: 'true',
    XXII_STREAM_ALLOW_PRIVATE: 'true',
  };
  const server = await harness.startServer(dataPath, environment);
  t.after(async () => {
    await harness.stopServer(server);
    const options = { recursive: true, force: true, maxRetries: 5 };
    await fs.rm(dataPath, { ...options, retryDelay: 100 });
  });
  return server;
};

test(
  'scenario 21: WHIP over the direct path',
  { timeout: 240000 },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await harness.launch(t, STREAM_FLAGS);
    const receiver = await openPage(
      t,
      browser,
      `${harness.ORIGIN}/manifest.json`,
    );
    const host = await openPerson(t, browser, 'alex');
    const endpoint = await startEndpoint(t, receiver);
    const { token } = await join(host);
    const guest = await openPerson(t, browser, 'kim');
    await join(guest, token);
    await watchAnnouncements(guest);
    await host.front();
    await host.wait('return app.callStage.people.length === 2;');
    assert.equal(
      await host.run(
        `return document.querySelector(${quote(STOP_LIVE)}) === null;`,
      ),
      true,
    );

    await addDestination(host, endpoint.url);
    assert.equal(
      await host.run(`const { destinations } = app.callStage.streaming;
      const [destination] = destinations;
      const section = document.querySelector(${quote(STUDIO_DESTINATIONS)});
      return destination.token === ${quote(TOKEN)} &&
        destination.bitrate === 4000000 &&
        section.querySelector('[data-stream=token]').type === 'password';`),
      true,
    );
    await watchPublisher(host);
    await host.click(GO_LIVE);
    await host.wait(`return app.callStage.streaming.isActive;`);
    assert.equal(await host.run('return app.canRestart();'), false);
    await waitLive(host, endpoint);
    await host.wait(`return document.querySelector(${quote(STATUS)}).textContent
    .startsWith('LIVE');`);
    await host.wait(
      `const match = /^LIVE · (\\d+\\.\\d) Mbps/.exec(
      document.querySelector(${quote(STATUS)}).textContent);
    return match && Number(match[1]) > 0;`,
    );
    const posts = endpoint.of('POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, '/whip');
    assert.equal(posts[0].headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(posts[0].headers['content-type'], 'application/sdp');
    assert.equal(posts[0].headers.origin, harness.ORIGIN);
    assert.match(posts[0].body, /^v=0/);
    const preflight = endpoint.of('OPTIONS')[0];
    assert.match(
      preflight.headers['access-control-request-headers'],
      /authorization/,
    );
    const mbps = await mbpsOf(host);
    assert.ok(mbps > 0);

    await receiver.front();
    await receiver.wait(
      `const entry = window.receivers.at(-1);
    return entry.frames >= ${FRAMES} && entry.audio?.readyState === 'live';`,
      receiver.evaluate,
    );
    const received = await receiver.evaluate(`
    const entry = window.receivers.at(-1);
    const report = await entry.connection.getStats();
    const kinds = {};
    for (const item of report.values()) {
      if (item.type === 'inbound-rtp') kinds[item.kind] = item.packetsReceived;
    }
    return { kinds, frames: entry.frames };`);
    assert.ok(received.frames >= FRAMES, `frames ${received.frames}`);
    assert.ok(received.kinds.audio > 0, 'audio packets');
    assert.ok(received.kinds.video > 0, 'video packets');

    await guest.front();
    await guest.wait(hasChip(true, '@alex is live'));
    await guest.wait(announced('alex went live'));
    await host.front();
    await host.wait(hasChip(true, '@alex is live'));
    assert.equal(
      await host.run(`return document.querySelector('.call-opt-out')
      .checkVisibility() === false;`),
      true,
    );
    await guest.front();
    assert.equal(
      await guest.run(`return document.querySelector('.call-opt-out')
      .checkVisibility() === true;`),
      true,
    );

    await host.front();
    await host.click(MORE);
    await host.wait(`return document.querySelector(${quote(STOP_LIVE)})
    .checkVisibility();`);
    await host.click(STOP_LIVE);
    await host.wait(`return !app.callStage.streaming.isActive;`);
    await host.wait(
      `${storedDestination}
      return saved?.enabled && saved.token === ${quote(TOKEN)} &&
        saved.bitrate === 4000000;`,
      host.run,
    );
    await delay(300);
    const deletes = endpoint.of('DELETE');
    assert.equal(deletes.length, 1);
    assert.equal(deletes[0].url, '/whip/1');
    assert.equal(deletes[0].headers.authorization, `Bearer ${TOKEN}`);
    await host.wait(hasChip(false, ''));
    await guest.front();
    await guest.wait(hasChip(false, ''));
    await guest.wait(announced('Live stream ended'));
    await host.front();
    assert.equal(
      await host.run(`const button = document.querySelector(${quote(GO_LIVE)});
      return button.textContent === 'Go live' &&
        document.querySelector(${quote(STATUS)}).textContent === '';`),
      true,
    );

    endpoint.plan.push(503);
    await host.run(`const progress = { retry: 0, resumed: 0, notice: '' };
      window.whipRetry = progress;
      const observer = new MutationObserver(() => {
        const status = document.querySelector(${quote(STATUS)})?.textContent;
        if (status?.startsWith('retrying') && progress.retry === 0) {
          progress.retry = performance.now();
          progress.notice = status;
        } else if (status === 'connecting' && progress.retry > 0) {
          progress.resumed = performance.now();
          observer.disconnect();
        }
      });
      observer.observe(document.querySelector('.call-studio'), {
        childList: true, subtree: true, characterData: true,
      });`);
    await host.click(GO_LIVE);
    await host.wait(`return window.whipRetry.notice ===
      'retrying in 2 s (attempt 1 of 5)';`);
    await host.wait(`return document.querySelector(${quote(STATUS)}).textContent
    .startsWith('LIVE');`);
    const attempts = endpoint.of('POST');
    assert.equal(attempts.length, 3);
    const gap = await host.run(`const { retry, resumed } = window.whipRetry;
      return resumed - retry;`);
    assert.ok(gap >= 1800 && gap <= 8000, `retry after ${gap} ms`);
    await receiver.front();
    await receiver.wait(
      `return window.receivers.at(-1).frames >= ${FRAMES};`,
      receiver.evaluate,
    );
    await host.front();
    await host.click(MORE);
    await host.click(STOP_LIVE);
    await host.wait(`return !app.callStage.streaming.isActive;`);
    await delay(300);
    assert.equal(endpoint.of('DELETE').length, 2);
    assert.deepEqual(browser.errors, []);
  },
);

test(
  'scenario 21: WHIP through the relay without CORS',
  { timeout: 240000 },
  async (t) => {
    await startRelayServer(t);
    const browser = await harness.launch(t, STREAM_FLAGS);
    const receiver = await openPage(
      t,
      browser,
      `${harness.ORIGIN}/manifest.json`,
    );
    const host = await openPerson(t, browser, 'alex');
    const endpoint = await startEndpoint(t, receiver, false);
    const { token } = await join(host);
    const guest = await openPerson(t, browser, 'kim');
    await join(guest, token);
    await host.front();
    await host.wait('return app.callStage.people.length === 2;');

    await addDestination(host, endpoint.url);
    await watchPublisher(host);
    await host.click(GO_LIVE);
    await host.wait(`return app.callStage.streaming.isActive;`);
    await waitLive(host, endpoint);
    await host.wait(
      `const match = /^LIVE · (\\d+\\.\\d) Mbps/.exec(
      document.querySelector(${quote(STATUS)}).textContent);
    return match && Number(match[1]) > 0;`,
    );
    const posts = endpoint.of('POST');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].url, '/whip');
    assert.equal(posts[0].headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(posts[0].headers['content-type'], 'application/sdp');
    assert.equal(posts[0].headers.origin, undefined);
    assert.match(posts[0].body, /^v=0/);
    assert.ok(endpoint.of('OPTIONS').length >= 1, 'direct attempt first');

    await receiver.front();
    await receiver.wait(
      `const entry = window.receivers.at(-1);
    return entry.frames >= ${FRAMES} && entry.audio?.readyState === 'live';`,
      receiver.evaluate,
    );
    await guest.front();
    await guest.wait(hasChip(true, '@alex is live'));

    await host.front();
    await host.click(MORE);
    await host.wait(`return document.querySelector(${quote(STOP_LIVE)})
    .checkVisibility();`);
    await host.click(STOP_LIVE);
    await host.wait(`return !app.callStage.streaming.isActive;`);
    await host.wait(hasChip(false, ''));
    await delay(300);
    const deletes = endpoint.of('DELETE');
    assert.equal(deletes.length, 1);
    assert.equal(deletes[0].url, '/whip/1');
    assert.equal(deletes[0].headers.authorization, `Bearer ${TOKEN}`);
    assert.equal(deletes[0].headers.origin, undefined);
    assert.equal(endpoint.of('POST').length, 1);
    await guest.front();
    await guest.wait(hasChip(false, ''));
  },
);
