'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const harness = require('./harness.js');

const { ORIGIN, launch, untilLoaded, wait, run } = harness;

const READY = `return app.connected && navigator.serviceWorker.controller &&
  Boolean(app.identity) && (await app.identity.ready()).state === 'ready' &&
  (await app.api.identity.upstream()).state === 'authenticated';`;

const PRINT = /^sha-256:[0-9a-f]{64}$/;

const openTab = async (browser, browserContextId, source = '') => {
  const { sessionId } = await harness.openTab(browser, browserContextId);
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
    let server = await harness.startCallServer(t);
    const directory = server.xxiiData;
    const browser = await launch(t, []);
    const browserContextId = await harness.newContext(t, browser);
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
      await until('return app.connected === false;');
    };

    await t.test('a later connection matches the pin', async () => {
      await restart();
      server = await harness.startCallServer(t, {}, directory);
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
      server = await harness.startCallServer(t, {}, directory);
      const blocked = `const { blocking } = app.protection.summary;
        return blocking?.name === 'node' && blocking.code === 'EUNTRUSTED';`;
      await until(blocked);
      const { blocking } = await go('return app.protection.summary;');
      assert.equal(blocking.retry, true);
      assert.equal(blocking.review, true);
      const label = 'return app.protection.describe("node").label;';
      assert.equal(
        `${await go(label)}`.replace(/[\u2068\u2069]/g, ''),
        'Connection blocked (EUNTRUSTED)',
      );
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
      const choose = `const dialogs =
        document.querySelectorAll('xxii-confirm dialog[open]');
        const expected = ${JSON.stringify(replacement)};
        const matches = (d) => d.textContent.includes(expected);
        const modal = [...dialogs].find(matches);
        if (!modal) return false;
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
      server = await harness.startCallServer(t, {}, directory);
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
      // Ready once for the new account and once more when the node
      // accepted it and the worker signed in again
      const accepted = `const { state } = await app.api.admission.state();
        return state === 'accepted' && globalThis.ready === 2;`;
      await until(accepted, 10000);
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
      server = await harness.startCallServer(t, {}, directory);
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

test(
  'a contact link is checked on the current node before asking',
  {
    timeout: 90000,
  },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t, []);
    const context = await harness.newContext(t, browser);
    const tab = await openTab(browser, context);
    const go = (body) => run(browser, tab, body);
    await wait(browser, tab, READY);
    const { invitationLink } =
      await import('../application/static/contact-invitation.js');
    const home = {
      endpoint: 'https://other.example',
      fingerprint: 'f'.repeat(64),
      replica: crypto.randomUUID(),
    };
    const userId = 'b'.repeat(64);
    const link = invitationLink({
      v: 3,
      userId,
      home,
      token: Buffer.alloc(32).toString('base64url'),
      expires: Date.now() + 60000,
    });
    const shown = await go(`
      const api = app.api.direct;
      const { invite, withdraw } = api;
      const link = ${JSON.stringify(link)};
      const expires = Date.now() + 60000;
      let withdrawn = '';
      api.invite = async () => ({ link, hash: 'issued', expires });
      api.withdraw = async ({ hash }) => { withdrawn = hash; };
      try {
        app.openInvite();
        const dialog = document.querySelector(
          'dialog[open][aria-label="Invite contact"]',
        );
        const click = (label) => {
          const buttons = [...dialog.querySelectorAll('button')];
          buttons.find((item) => item.textContent === label).click();
        };
        click('Create invitation');
        await Promise.resolve();
        const image = dialog.querySelector('img.pairing-qr');
        await image.decode();
        const field = dialog.querySelector('[aria-label="Your invitation"]');
        const matches = field.value === link;
        click('Withdraw');
        await Promise.resolve();
        return { matches, withdrawn, gone: !image.isConnected };
      } finally {
        api.invite = invite;
        api.withdraw = withdraw;
      }
    `);
    assert.deepEqual(shown, { matches: true, withdrawn: 'issued', gone: true });
    const opened = await go(`
    const query = (name) =>
      document.querySelector('[aria-label="' + name + '"]');
    const local = query('Contact link').value;
    const input = query('Invitation link');
    if (!input) return null;
    input.value = ${JSON.stringify(link)};
    const buttons = [...document.querySelectorAll('dialog[open] button')];
    buttons.find((item) => item.textContent === 'Open link').click();
    return local;
  `);
    assert.equal(new URL(opened).origin, ORIGIN);
    await wait(
      browser,
      tab,
      `return document.querySelector(
    'dialog[aria-label="Request contact"]')
      ?.textContent.includes('other.example');`,
    );
    assert.equal(
      await go('return (await app.api.uplink.state()).endpoint;'),
      ORIGIN,
    );
    assert.deepEqual(await go('return app.api.direct.list();'), []);
    const switched = await go(`
      const unit = app.api.direct;
      const { inspect } = unit;
      const { deviceId, offerContact } = app;
      let asked = false;
      unit.inspect = async (args) => {
        const result = await inspect(args);
        app.deviceId = 'new device';
        return result;
      };
      app.offerContact = () => { asked = true; };
      try {
        await app.openContactLink(${JSON.stringify(link)});
        return asked;
      } finally {
        app.deviceId = deviceId;
        app.offerContact = offerContact;
        unit.inspect = inspect;
      }
    `);
    assert.equal(switched, false);
    await go(`
      document.querySelector('dialog[aria-label="Request contact"]').close();
      location.hash = new URL(${JSON.stringify(link)}).hash;
    `);
    await wait(
      browser,
      tab,
      `return !location.hash && !document.querySelector(
        'dialog[open][aria-label="Request contact"]',
      );`,
      5000,
    );
  },
);

test(
  'two real nodes accept both introductions and a scoped guest',
  {
    timeout: 90000,
  },
  async (t) => {
    const { Metacom } = require('metacom');
    const build = require('./fixtures/multi-device/account-build.js');
    const {
      descriptorOf,
    } = require('./fixtures/multi-device/session-client.js');
    const {
      openProductStorage,
    } = require('./fixtures/multi-device/storage.js');
    const lib = await build.load();
    const base = '../application/static/';
    const auth = await import(`${base}auth.js`);
    const { createDirectService } = await import(`${base}direct-service.js`);
    const { createUpstreamAuth } = await import(`${base}upstream-auth.js`);
    const { verifyNodeIdentity } = await import(`${base}node-trust.js`);
    const errors = [];
    const connect = (url, options) => {
      assert.match(url, /^wss:\/\/127\.0\.0\.1:\d+$/);
      return Metacom.create(url.replace('wss:', 'ws:'), options);
    };
    const side = async (tag, environment) => {
      const node = await harness.startCallServer(t, environment);
      const address = `127.0.0.1:${node.xxiiPorts[0]}`;
      const origin = `https://${address}`;
      const user = await build.createUser(lib, tag);
      const { userId } = user;
      const { deviceId, keys } = user.devices.a;
      const descriptor = await descriptorOf(user.devices.a);
      const owner = { userId, deviceId, descriptor };
      await harness.acceptAccount(user, `http://${address}`);
      const client = connect(`wss://${address}`, {
        protection: { session: 'required', verify: async () => true },
      });
      const storage = await openProductStorage();
      harness.defer(t, () => storage.close());
      harness.defer(t, () => client.close());
      await client.open();
      const identity = {
        api: { identity: async () => owner },
        start: async () => {},
        snapshot: () => ({ state: 'ready' }),
        use: (task) => task({ ...keys, deviceId }),
        useAccount: (task) => task(user),
        respond: (args) =>
          auth.answerChallenge({
            ...args,
            userId,
            descriptor,
            keys: { deviceId, ...keys },
          }),
      };
      const upstream = createUpstreamAuth({
        origin,
        identity,
        report: (error) => errors.push(error.message),
        verifyNode: (client, endpoint, principal, signal) =>
          verifyNodeIdentity({
            storage,
            identity,
            client,
            endpoint,
            principal,
            signal,
          }),
      });
      const session = await upstream.restore(client);
      assert.equal(session.state, 'authenticated', errors.join());
      await client.load('protected', 'account');
      const account = client.api.account;
      const readList = async (userId) => {
        const { events } = await account.read({ userId, after: 0 });
        const texts = events.map((event) => event.text);
        return { texts, state: await lib.list.replay(texts) };
      };
      const accounts = {
        check: async ([id]) => new Map([[id, (await readList(id)).state]]),
      };
      const transport = client.api.protected;
      transport.available = () => client.active;
      const direct = createDirectService({
        identity,
        storage,
        accounts,
        readList,
        connect,
        transport,
        home: async () => ({ endpoint: origin, ...session.node }),
        report: (error) => errors.push(error.message),
      });
      harness.defer(t, direct.stop);
      await direct.start();
      return { user, direct, account, readList, api: direct.api };
    };
    const a = await side('real-a');
    const b = await side('real-b', {
      XXII_PORT: await harness.reservePort(),
      XXII_ICE_PORT: await harness.reservePort(),
    });
    const unused = await b.api.invite();
    await b.api.withdraw({ hash: unused.hash });
    const { link } = await b.api.invite();
    const { conversation, chat } = await a.api.request({ link });
    await b.direct.syncConversations();
    assert.equal((await b.api.list())[0]?.state, 'incoming', errors.join());
    await b.api.accept({ conversation });
    await a.direct.syncConversations();
    assert.equal((await a.api.list())[0]?.state, 'open', errors.join());
    const { userId } = a.user;
    const notify = async () => {
      const events = a.user.texts().slice(-1);
      await a.account.append({ userId, events });
      await a.direct.membershipChanged();
      const observed = await b.readList(userId);
      assert.deepEqual(observed.texts, a.user.texts());
    };
    await a.user.add('b');
    await notify();
    await a.user.remove('b');
    await notify();
    const { createKit } = require('./fixtures/multi-device/chats-kit.js');
    const kit = await createKit({});
    const keys = await kit.keysFor(a.user, 'a', chat, [a.user, b.user]);
    const op = lib.ids.randomId();
    const text = await kit.seal(a.user, 'a', keys.key, {
      opId: op,
      scope: chat,
      type: 'message',
      body: kit.message('Hello'),
    });
    const call = (method, args) =>
      a.direct.nodes.call(conversation, method, { chat, ...args });
    const append = await call('chats/append', { ops: [keys.text, text] });
    assert.deepEqual(
      append.results.map((item) => item.status),
      ['stored', 'stored'],
    );
    const { digestOf } = await import(`${base}conversation-record.js`);
    const ops = [[op, await digestOf(text)]];
    assert.deepEqual(await call('chats/have', { ops }), { ops: [op] });
    const mark = () => call('chats/mark', { op });
    assert.equal(await mark(), true);
    await assert.rejects(call('chats/mark', { op: lib.ids.randomId() }), {
      code: 'entry/target',
    });
    assert.deepEqual(errors, []);
    a.direct.nodes.close();
    await b.api.block({ conversation });
    await assert.rejects(mark(), { code: 'guest/unavailable' });
    a.direct.nodes.close();
    await b.api.unblock({ conversation });
    assert.equal(await mark(), true);
    a.direct.nodes.close();
    await b.api.remove({ conversation });
    await assert.rejects(mark(), { code: 'guest/unavailable' });
    assert.deepEqual(errors, []);
  },
);

test(
  'contact blocks stop direct writes until lifted',
  {
    timeout: 90000,
  },
  async (t) => {
    await harness.startCallServer(t);
    const browser = await launch(t, []);
    const first = await harness.openAs(t, browser, 'Alice');
    const second = await harness.openAs(t, browser, 'Bob');
    const ask = (code) => run(browser, first.sessionId, code);
    const answer = (code) => run(browser, second.sessionId, code);
    const until = (code) => wait(browser, second.sessionId, code, 15000);
    const alice = await ask('return app.userId;');
    const bob = await answer('return app.userId;');
    const conversation = [alice, bob].sort().join('_');
    const chat = `direct:${conversation}`;
    const send = () =>
      answer(`return app.api.chat.send({
      chat: '${chat}', type: 'message',
      body: { content: 'hello', nick: 'Bob', timestamp: Date.now() },
    });`);
    await assert.rejects(send(), /chat\/blocked/);
    await assert.rejects(
      answer(`return app.api.chat.page({ chat: '${chat}' });`),
      /Not a chat of this account/,
    );
    await ask(`return app.api.direct.request({ peer: '${bob}' });`);
    await until(`return app.directList.get('${conversation}')?.state ===
    'incoming';`);
    await answer(`return app.api.direct.accept({ peer: '${alice}' });`);
    const block = async (blocked) => {
      await answer(`app.toggleBlock('${alice}'); return true;`);
      await until(`const [item] = await app.api.direct.list();
      return item?.state === 'open' && item.blocked === ${blocked};`);
    };
    await block(true);
    await assert.rejects(send(), /chat\/blocked/);
    await block(false);
    assert.ok((await send()).opId);
  },
);
