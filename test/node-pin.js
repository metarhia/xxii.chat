'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const harness = require('./harness.js');

const { ORIGIN, launch, untilLoaded, wait, run } = harness;

const READY = `return app.connected && navigator.serviceWorker.controller &&
  Boolean(app.identity) && (await app.identity.ready()).state === 'ready' &&
  (await app.api.identity.upstream()).state === 'authenticated';`;

const PRINT = /^sha-256:[0-9a-f]{64}$/;

const openTab = async (browser, browserContextId, source = '') => {
  const target = { url: 'about:blank', browserContextId };
  const { targetId } = await browser.request('Target.createTarget', target);
  const attach = { targetId, flatten: true };
  const { sessionId } = await browser.request('Target.attachToTarget', attach);
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  const script = { source };
  await browser.request(
    'Page.addScriptToEvaluateOnNewDocument',
    script,
    sessionId,
  );
  const url = `${ORIGIN}/`;
  await browser.request('Page.navigate', { url }, sessionId);
  await untilLoaded(browser, sessionId);
  return sessionId;
};

const LOSE_CHAT_QUERIES = `
  const post = MessagePort.prototype.postMessage;
  MessagePort.prototype.postMessage = function (data, ...rest) {
    const isQuery = typeof data === 'string' && data.includes('chat/query');
    return isQuery ? undefined : post.call(this, data, ...rest);
  };
`;

const TRUSTED = `
  const peer = app.metacom.protection.endpoint.peer;
  const facts = structuredClone(app.metacom.protection);
  for (const hop of facts.hops) {
    if (hop.link === 'websocket') hop.encryption = 'tls';
  }
  const handle = app.protection.track('node', {
    protection: facts, kind: 'node', connected: true,
  });
  const labels = app.protection.summary.descriptions.map((d) => d.label);
  handle.release();
  return { labels, peer: peer.fingerprint };
`;

const rotated = async (directory) => {
  const { openFiles, KeyStore, digest } = require('globalstorage');
  const files = await openFiles(path.join(directory, 'globalstorage'));
  try {
    const keys = new KeyStore(files);
    await keys.rotate('xxii-node-identity');
    const pem = await keys.export('xxii-node-identity', 'pem');
    return digest('xxii:node:key:1', pem);
  } finally {
    await files.close();
  }
};

test(
  'a pinned node is trusted, a changed key is refused and reviewed',
  { timeout: 280000 },
  async (t) => {
    const prefix = path.join(os.tmpdir(), 'xxii-node-pin-');
    const directory = await fs.mkdtemp(prefix);
    let server = null;
    t.after(async () => {
      if (server) await harness.stopServer(server);
      await fs.rm(directory, { recursive: true, force: true });
    });
    server = await harness.startServer(directory);
    const browser = await launch(t, []);
    const created = await browser.request('Target.createBrowserContext');
    const { browserContextId } = created;
    t.after(() =>
      browser
        .request('Target.disposeBrowserContext', { browserContextId })
        .catch(() => undefined),
    );
    const tab = await openTab(browser, browserContextId);
    const go = (body) => run(browser, tab, body);
    const until = (body, ms = 60000) => wait(browser, tab, body, ms);
    await until(READY);
    const state = 'return app.api.uplink.state();';

    await t.test('the first connection is accepted, not trusted', async () => {
      const first = await go(state);
      assert.equal(first.pinned, '');
      assert.equal(first.review, null);
      const shown = await go(TRUSTED);
      assert.equal(
        shown.labels.some((l) => /^Trusted/.test(l)),
        false,
      );
    });

    const restart = async () => {
      await harness.stopServer(server);
      server = null;
      await until('return app.connected === false;');
    };

    await t.test('a later connection matches the pin', async () => {
      await restart();
      server = await harness.startServer(directory);
      await until(`${READY.replace('return', 'return')}`);
      await until(`return (await app.api.uplink.state()).pinned !== '';`);
      const later = await go(state);
      assert.match(later.pinned, PRINT);
      const shown = await go(TRUSTED);
      assert.equal(later.pinned, shown.peer);
      assert.equal(
        shown.labels.some((l) => /^Trusted server /.test(l)),
        true,
      );
    });

    await t.test(
      'a tab rereads the pinned key when it reconnects',
      async () => {
        const labels = `const shown = await (async () => { ${TRUSTED} })();
        return shown.labels.some((l) => /^Trusted server /.test(l));`;
        assert.equal(await go(labels), true);
        await go('app.protection.pin("node", "sha-256:stale"); return true;');
        assert.equal(await go(labels), false);
        await go(`app.metacom.emit('status', {
        connected: true,
        protection: app.metacom.protection,
      }); return true;`);
        await until(labels, 10000);
      },
    );

    let replacement = '';
    await t.test('a changed key is refused with review and retry', async () => {
      await restart();
      replacement = await rotated(directory);
      server = await harness.startServer(directory);
      const blocked = `const { blocking } = app.protection.summary;
        return blocking?.name === 'node' && blocking.code === 'EUNTRUSTED';`;
      await until(blocked);
      const { blocking } = await go('return app.protection.summary;');
      assert.equal(blocking.retry, true);
      assert.equal(blocking.review, true);
      const label = 'return app.protection.describe("node").label;';
      assert.equal(await go(label), 'Connection blocked (EUNTRUSTED)');
      const refused = await go(state);
      assert.equal(refused.pinned, '');
      assert.equal(refused.review.fingerprint, replacement);
      const upstream = await go('return app.api.identity.upstream();');
      assert.notEqual(upstream.state, 'authenticated');
    });

    await t.test('Retry asks the worker to open the link again', async () => {
      const watch = `const uplink = app.api.uplink;
        const retry = uplink.retry;
        globalThis.asked = [];
        uplink.retry = async (...args) => {
          const result = await retry.apply(uplink, args);
          globalThis.asked.push(result);
          return result;
        };
        return app.protection.retry('node');`;
      assert.equal(await go(watch), true);
      await until('return globalThis.asked.length === 1;');
      assert.deepEqual(await go('return globalThis.asked;'), [false]);
      const blocked = `return app.protection.summary.blocking?.code ===
        'EUNTRUSTED';`;
      assert.equal(await go(blocked), true);
    });

    await t.test('Review opens the network settings', async () => {
      const button = 'xxii-protection [data-act="review"]';
      await until('return app.protection.summary.blocking?.review === true;');
      await until(`return Boolean(document.querySelector('${button}'));`);
      assert.notEqual(await go('return app.settings.section;'), 'network');
      await go(`document.querySelector('${button}').click(); return true;`);
      await until(`return app.settings.isOpen &&
        app.settings.section === 'network' &&
        document.querySelector('#node-form input').value ===
        location.origin;`);
    });

    await t.test(
      'Review fills the node form while the chat data is still loading',
      async () => {
        const fresh = await openTab(
          browser,
          browserContextId,
          LOSE_CHAT_QUERIES,
        );
        const open = (body) => run(browser, fresh, body);
        const until = (body) => wait(browser, fresh, body, 20000);
        const button = 'xxii-protection [data-act="review"]';
        try {
          await until('return Boolean(app.api);');
          await until(
            'return app.protection.summary.blocking?.review === true;',
          );
          await until(`return Boolean(document.querySelector('${button}'));`);
          assert.equal(await open('return app.synced;'), false);
          await open(
            `document.querySelector('${button}').click(); return true;`,
          );
          await until(`return app.settings.section === 'network' &&
            document.querySelector('#node-form input').value ===
            location.origin;`);
        } finally {
          await browser.request('Page.close', {}, fresh).catch(() => {});
        }
      },
    );

    await t.test('the replacement key is accepted on approval', async () => {
      const choose = `const modal =
        document.querySelector('xxii-confirm dialog[open]');
        if (!modal?.textContent.includes(${JSON.stringify(replacement)})) {
          return false;
        }
        const choice = modal.querySelector('.confirm-action');
        if (!choice || choice.disabled) return false;
        choice.click();
        return true;`;
      await Promise.all([
        go('return app.switchNode(location.origin);'),
        until(choose, 10000),
      ]);
      await until(READY);
      const after = await go('return app.api.identity.upstream();');
      assert.equal(after.node.fingerprint, replacement);
      assert.equal(await go('return app.protection.summary.blocking;'), null);
    });

    await t.test('a new account does not inherit the trust', async () => {
      await restart();
      server = await harness.startServer(directory);
      await until(READY);
      await until(`return (await app.api.uplink.state()).pinned !== '';`);
      const before = await go('return app.api.identity.upstream();');
      await go(`globalThis.ready = 0;
        app.api.identity.on('upstreamReady', () => { globalThis.ready++; });
        return true;`);
      const reset = await go('return await app.identity.reset();');
      const { userId } = reset.identity;
      assert.notEqual(userId, before.userId);
      await until(`const session = await app.api.identity.upstream();
        return session.state === 'authenticated' &&
          session.userId === ${JSON.stringify(userId)};`);
      await until('return globalThis.ready === 1;', 10000);
      const after = await go(state);
      assert.equal(after.pinned, '');
      assert.equal(after.review, null);
      const shown = await go(TRUSTED);
      assert.equal(
        shown.labels.some((l) => /^Trusted/.test(l)),
        false,
      );
      assert.equal(await go('return app.protection.summary.blocking;'), null);
    });

    await t.test('a switch during a reconnect ends connected', async () => {
      await restart();
      server = await harness.startServer(directory);
      const reset = await go('return await app.identity.reset();');
      const { userId } = reset.identity;
      await until(`const session = await app.api.identity.upstream();
        return session.state === 'authenticated' &&
          session.userId === ${JSON.stringify(userId)};`);
      const blocked = 'return app.protection.summary.blocking;';
      assert.equal(await go(blocked), null);
      const label = 'return app.protection.describe("node").label;';
      assert.doesNotMatch(await go(label), /blocked/);
    });
  },
);
