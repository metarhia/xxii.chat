'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');

const harness = require('./harness.js');

const { launch, untilLoaded, wait, run } = harness;

const READY = `return app.connected && navigator.serviceWorker.controller &&
  Boolean(app.identity) && (await app.identity.ready()).state === 'ready' &&
  (await app.api.identity.upstream()).state === 'authenticated';`;

const HEADER_END = '\r\n\r\n';

const startRelay = async (target) => {
  const links = new Set();
  const relay = { held: false, upgrades: 0, pass: 0 };
  const send = (link, chunk) => {
    link.frames++;
    const isHeld = relay.held && link.frames > relay.pass;
    if (isHeld) link.queue.push(chunk);
    else link.client.write(chunk);
  };
  const forward = (link, chunk) => {
    if (link.upgraded) return void send(link, chunk);
    const text = chunk.toString('latin1');
    const end = text.indexOf(HEADER_END);
    if (!text.startsWith('HTTP/1.1 101') || end < 0) {
      return void link.client.write(chunk);
    }
    link.upgraded = true;
    relay.upgrades++;
    const split = end + HEADER_END.length;
    link.client.write(chunk.subarray(0, split));
    if (chunk.length > split) send(link, chunk.subarray(split));
  };
  const server = net.createServer((client) => {
    const upstream = net.connect(target, '127.0.0.1');
    const link = { client, upstream, upgraded: false, queue: [], frames: 0 };
    links.add(link);
    client.on('data', (chunk) => void upstream.write(chunk));
    upstream.on('data', (chunk) => forward(link, chunk));
    const end = () => {
      links.delete(link);
      client.destroy();
      upstream.destroy();
    };
    client.on('close', end);
    upstream.on('close', end);
    client.on('error', end);
    upstream.on('error', end);
  });
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  relay.port = server.address().port;
  relay.drop = () => {
    for (const link of links) {
      if (link.upgraded) link.client.destroy();
    }
  };
  relay.release = () => {
    relay.held = false;
    for (const link of links) {
      for (const chunk of link.queue.splice(0)) link.client.write(chunk);
    }
  };
  relay.close = () => {
    for (const link of links) {
      link.client.destroy();
      link.upstream.destroy();
    }
    server.close();
  };
  return relay;
};

test(
  'an account switch during a pending handshake ends signed in',
  { timeout: 200000 },
  async (t) => {
    const prefix = path.join(os.tmpdir(), 'xxii-node-switch-');
    const directory = await fs.mkdtemp(prefix);
    const server = await harness.startServer(directory);
    t.after(async () => {
      await harness.stopServer(server);
      await fs.rm(directory, { recursive: true, force: true });
    });
    const relay = await startRelay(server.xxiiPorts[0]);
    t.after(() => relay.close());
    const browser = await launch(t, []);
    const created = await browser.request('Target.createBrowserContext');
    const { browserContextId } = created;
    t.after(() =>
      browser
        .request('Target.disposeBrowserContext', { browserContextId })
        .catch(() => undefined),
    );
    const url = `http://127.0.0.1:${relay.port}/`;
    const target = { url, browserContextId };
    const { targetId } = await browser.request('Target.createTarget', target);
    const attach = { targetId, flatten: true };
    const { sessionId: tab } = await browser.request(
      'Target.attachToTarget',
      attach,
    );
    await browser.request('Runtime.enable', {}, tab);
    await browser.request('Page.enable', {}, tab);
    await untilLoaded(browser, tab);
    const go = (body) => run(browser, tab, body);
    const until = (body, ms = 60000) => wait(browser, tab, body, ms);
    await until(READY);

    relay.held = true;
    relay.pass = 1;
    const before = relay.upgrades;
    relay.drop();
    const waiting = async () => {
      while (relay.upgrades === before) {
        await sleep(50);
      }
    };
    await waiting();
    const pending = await go('return app.api.identity.upstream();');
    assert.notEqual(pending.state, 'authenticated');
    const reset = await go('return await app.identity.reset();');
    const { userId } = reset.identity;
    relay.release();
    await until(
      `const session = await app.api.identity.upstream();
      return session.state === 'authenticated' &&
        session.userId === ${JSON.stringify(userId)};`,
      30000,
    );
    assert.equal(await go('return app.protection.summary.blocking;'), null);
    assert.equal(await go('return app.connected;'), true);
  },
);
