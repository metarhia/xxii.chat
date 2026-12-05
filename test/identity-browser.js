'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const harness = require('./harness.js');

const { ORIGIN, launch, startCallServer, untilLoaded, wait, run } = harness;

const ids = require('./fixtures/multi-device/ids.json');
const primitives = require('./fixtures/multi-device/primitives.json');
const negatives = require('./fixtures/multi-device/identity-negative.json');

const READY = `return app.connected && navigator.serviceWorker.controller &&
  Boolean(app.identity) && (await app.identity.ready()).state === 'ready' &&
  (await app.api.identity.upstream()).state === 'authenticated';`;
const REGISTER = `(async () => {
  const options = { type: 'module', updateViaCache: 'none' };
  await navigator.serviceWorker.register('/worker.js', options);
  const registration = await navigator.serviceWorker.ready;
  return registration.active.scriptURL;
})()`;

const PAGE = `const page = document.createElement('xxii-settings-storage');
  page.hooks = app.settingsHooks();
  document.body.append(page);
  const hidden = page.rows.identity.hidden;
  page.remove();
  return hidden;`;

const LISTING = `(async () => {
  const root = await navigator.storage.getDirectory();
  const names = [];
  for await (const name of root.keys()) names.push(name);
  const {STORAGE_ROOT} = await import('/storage-usage.js');
  const database = await root.getDirectoryHandle(STORAGE_ROOT);
  const keys = await database.getDirectoryHandle('keys');
  const identity = [];
  for await (const name of keys.keys()) {
    if (name.startsWith('device-')) identity.push(name);
  }
  return { names, identity };
})()`;

const bytes = (text) => Uint8Array.from(Buffer.from(text, 'hex'));
const hex = (data) => Buffer.from(data).toString('hex');

const openTab = async (t, browser, browserContextId, url) => {
  const target = { url, browserContextId };
  const { targetId } = await browser.request('Target.createTarget', target);
  const attach = { targetId, flatten: true };
  const { sessionId } = await browser.request('Target.attachToTarget', attach);
  await browser.request('Runtime.enable', {}, sessionId);
  await browser.request('Page.enable', {}, sessionId);
  await untilLoaded(browser, sessionId);
  return sessionId;
};

const newContext = async (t, browser) => {
  const created = await browser.request('Target.createBrowserContext');
  const { browserContextId } = created;
  t.after(() =>
    browser
      .request('Target.disposeBrowserContext', { browserContextId })
      .catch(() => undefined),
  );
  return browserContextId;
};

const fixturesWith = (sealed) => ({
  ids,
  primitives,
  negatives,
  sealed,
});

const crossScript = (sealed) => `(async () => {
  const data = ${JSON.stringify(fixturesWith(sealed))};
  const suite = await import('/suite.js');
  const canonical = await import('/canonical.js');
  const records = await import('/identity-records.js');
  const hpke = await import('/hpke.js');
  const { hex, unhex } = canonical;
  const out = { failures: [] };
  const check = (name, ok) => { if (!ok) out.failures.push(name); };
  const codeOf = async (promise) => {
    try { await promise; } catch (error) {
      return error.code;
    }
    return '';
  };
  const report = await suite.checkSuite();
  check('suite ' + report.missing.join(','), report.supported);
  for (const v of data.primitives.ed25519) {
    const pkcs8 = suite.seedToPkcs8('ed25519', unhex(v.secret));
    const key = await suite.importPrivate('ed25519', pkcs8);
    const signature = await suite.signBytes(key, unhex(v.message));
    check('sign ' + v.name, hex(signature) === v.signature);
    const publicKey = unhex(v.public);
    const message = unhex(v.message);
    const ok = await suite.verifyBytes(publicKey, message, unhex(v.signature));
    check('verify ' + v.name, ok);
  }
  const first = data.primitives.ed25519[0];
  const signature = unhex(first.signature);
  const order = (1n << 252n) + 27742317777372353535851937790883648493n;
  let s = 0n;
  for (let i = 63; i >= 32; i--) s = (s << 8n) | BigInt(signature[i]);
  let sum = s + order;
  const malleated = signature.slice();
  for (let i = 32; i < 64; i++) {
    malleated[i] = Number(sum & 255n);
    sum >>= 8n;
  }
  const empty = new Uint8Array(0);
  const mal = await suite.verifyBytes(unhex(first.public), empty, malleated);
  check('malleated S', !mal);
  const x = data.primitives.x25519;
  const aliceKey = suite.seedToPkcs8('x25519', unhex(x.alicePrivate));
  const alice = await suite.importPrivate('x25519', aliceKey);
  const shared = await suite.deriveSecret(alice, unhex(x.bobPublic));
  check('x25519', hex(shared) === x.shared);
  for (const v of data.primitives.hkdf) {
    const args = [v.ikm, v.salt, v.info].map((t) => unhex(t));
    const okm = await suite.hkdf(...args, v.length);
    check('hkdf ' + v.name, hex(okm) === v.okm);
  }
  const keysOf = async (item) => {
    const sign = suite.seedToPkcs8('ed25519', unhex(item.signSeed));
    const enc = suite.seedToPkcs8('x25519', unhex(item.encSeed));
    return {
      signPrivate: await suite.importPrivate('ed25519', sign),
      signPublic: await suite.publicOf('ed25519', sign),
      encPrivate: await suite.importPrivate('x25519', enc),
      encPublic: await suite.publicOf('x25519', enc),
    };
  };
  const a = await keysOf(data.ids.keys.deviceA);
  const recovery = await keysOf(data.ids.keys.recovery);
  const device = await records.describeDevice({
    signPublic: a.signPublic,
    encPublic: a.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  const source = JSON.parse(data.ids.genesis.text);
  const created = await records.createGenesis({
    device,
    signPrivate: a.signPrivate,
    recovery: { sign: recovery.signPublic, enc: recovery.encPublic },
    created: source.created,
    nonce: canonical.unb64u(source.nonce, 16),
  });
  check('genesis bytes', created.text === data.ids.genesis.text);
  check('genesis user', created.userId === data.ids.genesis.userId);
  const read = await records.readGenesis(data.ids.genesis.text);
  check('genesis read', read.userId === data.ids.genesis.userId);
  const descriptor = await records.readDescriptor(data.ids.deviceA.descriptor);
  check('descriptor', descriptor.deviceId === data.ids.deviceA.deviceId);
  for (const item of data.negatives) {
    const isGenesis = item.kind === 'genesis';
    const reader = isGenesis ? records.readGenesis : records.readDescriptor;
    const code = await codeOf(reader(item.input));
    check('negative ' + item.name + ' got ' + code, code === item.error);
  }
  const info = new Uint8Array([1, 2, 3]);
  const aad = new Uint8Array([4]);
  const opened = await hpke.openBase(
    unhex(data.sealed.enc),
    { privateKey: a.encPrivate, publicKey: a.encPublic },
    info, aad, unhex(data.sealed.ct),
  );
  out.opened = hex(opened);
  const b = await keysOf(data.ids.keys.deviceB);
  const plain = new Uint8Array([9, 8, 7]);
  const back = await hpke.sealBase(b.encPublic, info, aad, plain);
  out.back = { enc: hex(back.enc), ct: hex(back.ct) };
  const signed = await suite.sign(a.signPrivate, 'checkpoint', { n: 1 });
  out.signed = hex(signed);
  out.verifiedNode = await suite.verify(
    a.signPublic, 'checkpoint', { n: 2 }, unhex(data.sealed.signature),
  );
  return out;
})()`;

test(
  'identity is shared across tabs and survives restart',
  { timeout: 590000 },
  async (t) => {
    await startCallServer(t);
    const browser = await launch(t, []);
    const context = await newContext(t, browser);

    const probe = await openTab(t, browser, context, `${ORIGIN}/icon.svg`);
    const script = await browser.evaluate(probe, REGISTER);
    assert.ok(script.endsWith('/worker.js'));

    const [first, second] = await Promise.all([
      openTab(t, browser, context, `${ORIGIN}/`),
      openTab(t, browser, context, `${ORIGIN}/`),
    ]);
    await wait(browser, first, READY, 60000);
    await wait(browser, second, READY, 60000);
    const ready = `return Boolean(app.identity) &&
    (await app.identity.ready()).state === 'ready';`;
    await wait(browser, first, ready, 30000);
    await wait(browser, second, ready, 30000);

    const identityOf = (tab) =>
      run(browser, tab, `return await app.identity.identity();`);
    const one = await identityOf(first);
    const two = await identityOf(second);
    assert.equal(one.deviceId, two.deviceId);
    assert.equal(one.userId, two.userId);
    assert.match(one.deviceId, /^[0-9a-f]{64}$/);
    assert.match(one.userId, /^[0-9a-f]{64}$/);
    assert.equal(one.fingerprints.device.length, 4);
    assert.equal(one.descriptor.deviceId, one.deviceId);

    const hint = `const { preferences } = await import('/preferences.js');
      return preferences.getItem('xxii:device') === '${one.deviceId}';`;
    await wait(browser, first, hint, 30000);
    await wait(browser, second, hint, 30000);

    const hook = await run(
      browser,
      first,
      `return typeof app.settingsHooks().identity;`,
    );
    assert.equal(hook, 'function');
    assert.equal(await run(browser, first, PAGE), false);
    const snapshot = await run(
      browser,
      first,
      `return await app.api.identity.state();`,
    );
    assert.equal(snapshot.state, 'ready');
    assert.equal(snapshot.protocol, 1);
    assert.equal(snapshot.suite, 'xxii-md-v1');
    assert.ok(
      ['granted', 'denied', 'error', 'unsupported'].includes(
        snapshot.persisted,
      ),
    );
    const { features, contract } = await run(
      browser,
      second,
      `const { WORKER_CONTRACT } = await import('/release-contract.js');
      return { features: await app.api.cache.features(),
        contract: WORKER_CONTRACT };`,
    );
    assert.deepEqual(features, { contract, protocol: 1 });

    const listing = await browser.evaluate(first, LISTING);
    assert.equal(listing.identity.length, 2);
    assert.ok(listing.identity.some((key) => key.endsWith('-sign.json')));
    assert.ok(listing.identity.some((key) => key.endsWith('-agree.json')));
    const exposed = await run(
      browser,
      first,
      `return JSON.stringify([
      await app.api.identity.state(),
      await app.api.identity.identity(),
      await app.api.identity.capabilities(),
      Object.keys(app.api.identity),
    ]);`,
    );
    assert.ok(!exposed.includes('privateKey'));
    assert.ok(!exposed.includes('pkcs8'));
    assert.ok(listing.identity.every((name) => !exposed.includes(name)));
    const methods = await run(
      browser,
      first,
      `return Object.keys(app.api.identity).sort();`,
    );
    assert.deepEqual(methods, [
      'authenticate',
      'capabilities',
      'identity',
      'membership',
      'ready',
      'reset',
      'state',
      'upstream',
    ]);

    const summary = await run(
      browser,
      first,
      `return await app.api.identity.membership();`,
    );
    assert.equal(summary.state, 'ready');
    assert.equal(summary.userId, one.userId);
    assert.equal(summary.devices.length, 1);
    assert.equal(summary.admin, one.deviceId);
    await wait(
      browser,
      first,
      `return (await app.api.identity.upstream()).state === 'authenticated';`,
      30000,
    );

    const generic = await run(
      browser,
      first,
      `const probes = [
      '/recordings/identity/slot-a',
      '/recordings/..%2Fidentity/slot-a',
      '/recordings/%2e%2e/identity/slot-a',
      '/identity/slot-a',
      '/files/identity/slot-a',
    ];
    const seen = [];
    for (const path of probes) {
      const response = await fetch(path);
      const body = await response.text();
      seen.push([path, body.includes('pkcs8')]);
    }
    const usage = await import('/storage-usage.js');
    const estimate = await usage.estimate(navigator.storage);
    const sections = usage.partTexts(usage.breakdownOf(estimate ?? {}));
    const removed = ['directs', 'openDirect'].every(
      (name) => typeof app.api.chat[name] !== 'function');
    return { seen, sections: sections.map(({ name }) => name), removed };`,
    );
    for (const [path, leaked] of generic.seen) {
      assert.equal(leaked, false, path);
    }
    assert.deepEqual(generic.sections, ['recordings', 'app']);
    assert.equal(generic.removed, true);

    await run(browser, first, `return await app.api.chat.clear();`);
    const afterClear = await browser.evaluate(first, LISTING);
    assert.deepEqual(afterClear.identity.sort(), listing.identity.sort());
    const kept = await identityOf(first);
    assert.equal(kept.deviceId, one.deviceId);
    assert.equal(kept.userId, one.userId);

    await browser.request('ServiceWorker.enable', {}, second);
    await browser.request('ServiceWorker.stopAllWorkers', {}, second);
    await browser.request('Page.reload', {}, second);
    await untilLoaded(browser, second);
    await wait(browser, second, READY, 60000);
    await wait(browser, second, ready, 30000);
    const reloaded = await identityOf(second);
    assert.equal(reloaded.deviceId, one.deviceId);
    assert.equal(reloaded.userId, one.userId);
    await wait(browser, second, hint, 30000);
    assert.equal(
      await run(browser, second, `return (await app.identity.ready()).isNew;`),
      false,
    );

    const sealedFor = async () => {
      const suite = await import('../application/static/suite.js');
      const hpke = await import('../application/static/hpke.js');
      const a = ids.keys.deviceA;
      const sign = suite.seedToPkcs8('ed25519', bytes(a.signSeed));
      const signKey = await suite.importPrivate('ed25519', sign);
      const info = new Uint8Array([1, 2, 3]);
      const aad = new Uint8Array([4]);
      const sealed = await hpke.sealBase(
        bytes(a.encPublic),
        info,
        aad,
        new Uint8Array([5, 6]),
      );
      const signature = await suite.sign(signKey, 'checkpoint', { n: 2 });
      return {
        enc: hex(sealed.enc),
        ct: hex(sealed.ct),
        signature: hex(signature),
      };
    };
    const sealed = await sealedFor();
    const cross = await browser.evaluate(first, crossScript(sealed));
    assert.deepEqual(cross.failures, []);
    assert.equal(cross.opened, '0506');
    assert.equal(cross.verifiedNode, true);

    const suite = await import('../application/static/suite.js');
    const hpke = await import('../application/static/hpke.js');
    const b = ids.keys.deviceB;
    const encKey = await suite.importPrivate(
      'x25519',
      suite.seedToPkcs8('x25519', bytes(b.encSeed)),
    );
    const opened = await hpke.openBase(
      bytes(cross.back.enc),
      { privateKey: encKey, publicKey: bytes(b.encPublic) },
      new Uint8Array([1, 2, 3]),
      new Uint8Array([4]),
      bytes(cross.back.ct),
    );
    assert.equal(hex(opened), '090807');
    const signKey = await suite.importPrivate(
      'ed25519',
      suite.seedToPkcs8('ed25519', bytes(ids.keys.deviceA.signSeed)),
    );
    const nodeSigned = await suite.sign(signKey, 'checkpoint', { n: 1 });
    assert.equal(hex(nodeSigned), cross.signed);

    const reset = await run(
      browser,
      second,
      `return await app.identity.reset();`,
    );
    assert.equal(reset.state.state, 'ready');
    assert.notEqual(reset.identity.deviceId, one.deviceId);
    assert.notEqual(reset.identity.userId, one.userId);
    const rotated = await browser.evaluate(second, LISTING);
    assert.equal(rotated.identity.length, 2);
    assert.ok(
      rotated.identity.every((name) => !listing.identity.includes(name)),
    );
    await browser.request('Page.reload', {}, first);
    await untilLoaded(browser, first);
    await wait(browser, first, READY, 60000);
    await wait(browser, first, ready, 30000);
    const other = await identityOf(first);
    assert.equal(other.deviceId, reset.identity.deviceId);
    assert.equal(other.userId, reset.identity.userId);
  },
);

test('the worker authenticates to the selected node', async (t) => {
  await startCallServer(t);
  const browser = await launch(t, []);
  const context = await newContext(t, browser);
  const probe = await openTab(t, browser, context, `${ORIGIN}/icon.svg`);
  await browser.evaluate(probe, REGISTER);
  const tab = await openTab(t, browser, context, `${ORIGIN}/`);
  await wait(browser, tab, READY, 60000);
  const authenticated = `return (await app.api.identity.upstream()).state ===
    'authenticated';`;
  await wait(browser, tab, authenticated, 30000);
  const { state, identity } = await run(
    browser,
    tab,
    `return {
      state: await app.api.identity.upstream(),
      identity: await app.identity.identity(),
    };`,
  );
  assert.equal(state.deviceId, identity.deviceId);
  assert.equal(state.userId, identity.userId);
  const session = await run(
    browser,
    tab,
    `await app.metacom.load('auth');
    return await app.metacom.api.auth.session();`,
  );
  assert.equal(session.authenticated, true);
  assert.equal(session.deviceId, identity.deviceId);
  assert.equal(session.sessionId, state.sessionId);
  assert.ok(session.perms.includes('send-message'));
  await wait(
    browser,
    tab,
    `await app.metacom.load('presence');
    const entries = await app.metacom.api.presence.list();
    return entries.some(({ peer }) => peer === '${identity.deviceId}');`,
    30000,
  );
});

test('the managing device verifies a replacement node key', async (t) => {
  const fs = require('node:fs/promises');
  const os = require('node:os');
  const path = require('node:path');
  const { openFiles, KeyStore, digest } = require('globalstorage');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-node-key-'));
  let server = null;
  t.after(async () => {
    if (server) await harness.stopServer(server);
    await fs.rm(directory, { recursive: true, force: true });
  });
  server = await harness.startServer(directory);
  const browser = await launch(t, []);
  const context = await newContext(t, browser);
  const tab = await openTab(t, browser, context, ORIGIN + '/');
  await wait(browser, tab, READY, 60000);
  const before = await run(browser, tab, 'return app.api.identity.upstream();');
  assert.match(before.node.fingerprint, /^[0-9a-f]{64}$/);
  await harness.stopServer(server);
  server = null;
  const files = await openFiles(path.join(directory, 'globalstorage'));
  const keys = new KeyStore(files);
  let replacement;
  try {
    await keys.rotate('xxii-node-identity');
    const pem = await keys.export('xxii-node-identity', 'pem');
    replacement = await digest('xxii:node:key:1', pem);
  } finally {
    await files.close();
  }
  assert.notEqual(replacement, before.node.fingerprint);
  server = await harness.startServer(directory);
  const review = 'return Boolean((await app.api.uplink.state()).review);';
  await wait(browser, tab, review, 60000);
  const details = await run(browser, tab, 'return app.api.uplink.state();');
  assert.equal(details.review.previous, before.node.fingerprint);
  assert.equal(details.review.fingerprint, replacement);
  const paused = await run(browser, tab, 'return app.api.identity.upstream();');
  assert.notEqual(paused.state, 'authenticated');

  const choose = async (button) => {
    const click = `const modal =
      document.querySelector('xxii-confirm dialog[open]');
      if (!modal?.textContent.includes(${JSON.stringify(replacement)})) {
        return false;
      }
      const choice = modal.querySelector('.confirm-${button}');
      if (!choice || choice.disabled) return false;
      choice.click();
      return true;`;
    await Promise.all([
      run(browser, tab, 'return app.switchNode(location.origin);'),
      wait(browser, tab, click, 10000),
    ]);
  };
  await choose('cancel');
  assert.equal(await run(browser, tab, review), true);
  await choose('action');
  await wait(browser, tab, READY, 60000);
  const after = await run(browser, tab, 'return app.api.identity.upstream();');
  assert.equal(after.node.fingerprint, replacement);
  assert.equal(after.deviceId, before.deviceId);
  assert.equal(after.userId, before.userId);
});
