'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Metacom } = require('metacom');
const {
  Permissions,
  open,
  createMemoryFiles,
  digest,
  materialize,
} = require('globalstorage');
const { recordSlot } = require('globalstorage/lib/records.js');
const {
  productSchema,
  productId,
} = require('../application/static/storage-schema.js');
const {
  storageProducts,
} = require('../application/static/storage-products.js');
const accounts = require('./fixtures/multi-device/protected-build.js');

const access = Permissions.local([{ read: true, write: true }]);
const {
  ORIGIN,
  launch,
  reservePort,
  run,
  startCallServer,
  startServer,
  stopServer,
  openAt,
  keep,
  wait,
} = require('./harness.js');

const general = 'hosted:chat:general';
const room = 'hosted:chat:selected-room';
const jpeg = Buffer.from(
  '/9j/4AAQSkZJRgABAgAAAQABAAD//gAPTGF2YzYzLjEuMTAyAP/bAEMACAYGBwYHCAgI' +
    'CAgICQkJCgoKCQkJCQoKCgoKCgwMDAoKCgoKCgoMDAwMDQ4NDQ0MDQ4ODw8PEhIRERUV' +
    'FRkZH//EAE0AAQEAAAAAAAAAAAAAAAAAAAAGAQEBAQAAAAAAAAAAAAAAAAAABQYQAQAA' +
    'AAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCACAAIADASIAAhEAAxEA' +
    '/9oADAMBAAIRAxEAPwCbAaJBAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' +
    'AAAAAAAAAAAAAAf/2Q==',
  'base64',
);

const authenticate = async (t, origin, account) => {
  const { createUpstreamAuth } =
    await import('../application/static/upstream-auth.js');
  const { answerChallenge } = await import('../application/static/auth.js');
  const protection = { session: 'required', verify: async () => true };
  const url = origin.replace(/^http/, 'ws');
  const client = await Metacom.connect(url, { protection });
  t.after(() => client.close());
  assert.equal(client.protection.endpoint.state, 'established');
  const device = account.devices.a;
  const identity = {
    respond: ({ challenge, expect, channel, withProof }) =>
      answerChallenge({
        challenge,
        expect,
        channel,
        withProof,
        keys: { deviceId: device.deviceId, ...device.keys },
        descriptor: device.record,
        genesis: account.genesis.text,
        store: account.store,
      }),
  };
  const auth = createUpstreamAuth({ identity, origin });
  const result = await auth.restore(client);
  assert.equal(result.state, 'authenticated', result.code);
  await client.load('hosting', 'globalstorage');
  return client;
};

const nativeStore = async (t) => {
  const storage = await open({
    files: createMemoryFiles(),
    schema: productSchema,
  });
  t.after(() => storage.close());
  return storage;
};

const rpc = async (client, method, args = {}) => {
  const { token } = await client.api.hosting.grant({});
  return client.api.globalstorage[method]({ ...args, token });
};

const importRecords = async (client, envelope) => {
  const { ack, progress } = await rpc(client, 'importPage', { envelope });
  assert.equal(progress, null);
  const { epoch, seq } = ack;
  assert.match(epoch, /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  assert.ok(Number.isSafeInteger(seq) && seq > 0);
};

const transfer = async (t, client, ref, bytes) => {
  const storage = await nativeStore(t);
  const grant = await client.api.hosting.grant({});
  const access = Permissions.local([
    { namespace: ref.namespace, read: true, write: true },
  ]);
  const options = { ...grant, access, selection: { ids: [] }, mode: 'manual' };
  const state = await storage.sync.attach(client, options);
  assert.equal(state.status, 'active');
  try {
    if (bytes) {
      const file = await storage.binary.open({ namespace: ref.namespace });
      try {
        await file.write(bytes, 0);
        assert.equal((await file.seal()).digest, ref.digest);
      } finally {
        await file.close();
      }
      await storage.sync.upload(ref);
      return true;
    }
    await storage.sync.download(ref);
    const file = await storage.binary.openSealed(ref);
    try {
      return Buffer.from(await file.read(0, ref.size));
    } finally {
      await file.close();
    }
  } finally {
    await storage.sync.detach();
  }
};

const until = async (check, message) => {
  const deadline = Date.now() + 25000;
  do {
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error(message);
};

const withNodeLog = async (server, action) => {
  try {
    return await action();
  } catch (cause) {
    await delay(100);
    const progress = server.xxiiLog().trim().split('\n').slice(-35);
    throw new Error(`${cause.message}\n${progress.join('\n')}`, { cause });
  }
};

const execute = (browser, sessionId, source) =>
  browser.evaluate(
    sessionId,
    `(async () => {
      const { app } = await import('/domain.js');
      if (!app.connected || !app.api?.hosted || !app.api?.chat) return null;
      const hosted = app.api.hosted;
      const chat = app.api.chat;
      const step = async (label, task) => {
        try {
          return await task();
        } catch (cause) {
          throw new Error(label + ': ' + cause.message, { cause });
        }
      };
      const select = async (scope, selected = true) => {
        const { key } = await hosted.state();
        return hosted.select({ expected: key, scope, selected });
      };
      ${source}
    })()`,
  );

const ready = async (browser, session, source) => {
  const deadline = Date.now() + 18000;
  do {
    const response = await execute(browser, session, source);
    if (response) return response;
    await delay(150);
  } while (Date.now() < deadline);
  throw new Error('Hosted selection test did not reach its expected state');
};

test('node restart authenticates before subscribing to sync', async (t) => {
  const data = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-reconnect-'));
  let server;
  t.after(async () => {
    if (server) await stopServer(server);
    await fs.rm(data, { recursive: true, force: true });
  });
  server = await startServer(data, { XXII_HOSTED: general });
  const browser = await launch(t);
  const { sessionId } = keep(t, browser, await openAt(browser, ORIGIN));
  const waitFor = (body) => wait(browser, sessionId, body, 30000);
  const upstream = () =>
    run(
      browser,
      sessionId,
      `
    return app.api.identity.upstream();`,
    );
  await waitFor(`return app.synced && Boolean(app.replica.get('general'));`);
  const before = await upstream();
  assert.equal(before.state, 'authenticated');
  assert.match(server.xxiiLog(), /hosting\/grant\s+OK/);
  await waitFor(`const { sync } = await app.api.personal.state();
    return sync?.state === 'peer-only';`);
  assert.doesNotMatch(server.xxiiLog(), /protected\/storage-disabled/);

  await stopServer(server);
  await waitFor('return app.connected === false;');
  server = await startServer(data, { XXII_HOSTED: general });
  await waitFor(`const session = await app.api.identity.upstream();
    return session.state === 'authenticated' &&
      session.sessionId !== '${before.sessionId}';`);
  const after = await upstream();
  assert.equal(after.deviceId, before.deviceId);
  await until(() => /hosting\/grant\s+OK/.test(server.xxiiLog()), 'subscribed');
  const log = server.xxiiLog();
  assert.doesNotMatch(log, /Sync access denied|auth\/unknown-user/);
  assert.ok(log.indexOf('auth/authenticate') < log.indexOf('hosting/grant'));
});

test('only an approved device can create new hosted channels', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-operator-'));
  const data = path.join(root, 'data');
  const project = path.resolve(__dirname, '..');
  let server;
  t.after(async () => {
    if (server) await stopServer(server);
    await fs.rm(root, { recursive: true, force: true });
  });
  for (const name of ['server.js', 'release-assets.js', 'package.json']) {
    await fs.copyFile(path.join(project, name), path.join(root, name));
  }
  const application = path.join(project, 'application');
  await fs.cp(application, path.join(root, 'application'), {
    recursive: true,
    filter: (file) => file !== path.join(application, 'data'),
  });
  await fs.symlink(
    path.join(project, 'node_modules'),
    path.join(root, 'node_modules'),
  );
  const hostingFile = path.join(root, 'application/config/hosting.js');
  const configure = (operators) => {
    const config = { resources: [general], operators };
    return fs.writeFile(hostingFile, `(${JSON.stringify(config)})`);
  };
  await configure([]);
  server = await startServer(data, {}, root);
  const browser = await launch(t);
  const { sessionId } = keep(t, browser, await openAt(browser, ORIGIN));
  const browserRun = (body) => run(browser, sessionId, body);
  const waitFor = (body) => wait(browser, sessionId, body, 30000);
  const canCreate = `return Boolean(app.synced && app.deviceId &&
    (await app.api.hosted.state()).connection === 'ready');`;
  await waitFor(canCreate);

  const channels = [
    ['chat', 'Local chat'],
    ['feed', 'Local feed'],
  ];
  for (const [kind] of channels) {
    const controls = await browserRun(`
      const sidebar = document.querySelector('xxii-chat-sidebar');
      const browse = sidebar.querySelector('[data-hosted="${kind}"]');
      const create = sidebar.querySelector('[data-create="${kind}"]');
      const heading = create.parentElement.querySelector('h3');
      const middle = (node) => {
        const { top, height } = node.getBoundingClientRect();
        return top + height / 2;
      };
      const result = {
        icons: [browse, create].map((button) => button.firstChild.dataset.icon),
        sameRow: browse.parentElement === create.parentElement &&
          middle(browse) === middle(heading) &&
          middle(create) === middle(heading),
        width: [browse.offsetWidth, create.offsetWidth],
      };
      browse.click();
      return result;
    `);
    assert.deepEqual(controls, {
      icons: ['search', 'plus'],
      sameRow: true,
      width: [32, 32],
    });
    const catalogue =
      kind === 'chat' ? 'Chats on this node' : 'Feeds on this node';
    await waitFor(`
      return document.querySelector('#collections-title').textContent ===
        ${JSON.stringify(catalogue)} &&
        Boolean(document.querySelector('[data-hosted-catalogue]'));
    `);
    await browserRun('app.closeCollections();');
  }
  const submit = async (kind, name) => {
    const form = await browserRun(`
      const create = document.querySelector('[data-create="${kind}"]');
      const input = document.querySelector('#${kind}-name-input');
      if (input.form.hidden) create.click();
      const visible = !input.form.hidden;
      const focused = document.activeElement === input;
      input.value = ${JSON.stringify(name)};
      input.form.querySelector('button').click();
      return { visible, focused };
    `);
    assert.deepEqual(form, { visible: true, focused: true });
  };
  for (const [kind, name] of channels) {
    await submit(kind, name);
    const message = JSON.stringify(
      `Ask the node operator to approve this ${kind}.`,
    );
    await waitFor(`
      const input = document.querySelector('#${kind}-name-input');
      return !input.readOnly && input.value === ${JSON.stringify(name)} &&
        document.querySelector('#notification').textContent === ${message};
    `);
  }

  await browserRun(`
    navigator.clipboard.writeText = async (value) => { window.copied = value; };
    app.openSettings('profile');
    document.querySelector('#device-copy').click();
  `);
  const operator = await browserRun('return app.deviceId;');
  assert.match(operator, /^[a-f0-9]{64}$/);
  assert.equal(await browserRun('return window.copied;'), operator);

  await browserRun('window.beforeNodeRestart = true;');
  await stopServer(server);
  await configure([operator]);
  server = await startServer(data, {}, root);
  await browser.request('Page.reload', {}, sessionId);
  await waitFor(`if (window.beforeNodeRestart) return false; ${canCreate}`);
  assert.equal(await browserRun('return app.deviceId;'), operator);
  for (const [kind, name] of channels) {
    await submit(kind, name);
    await waitFor(`
      const input = document.querySelector('#${kind}-name-input');
      return !input.readOnly && !input.value && input.form.hidden &&
        app.replica.get(app.chat)?.name === ${JSON.stringify(name)};
    `);
    const selection = await browserRun(`
      const state = await app.api.hosted.state();
      const scope = 'hosted:${kind}:' + app.chat;
      return state.resources.find((one) => one.scope === scope);
    `);
    assert.equal(selection?.state, 'selected');
    assert.equal(selection.writable, true);
    await waitFor(`const rows = document.querySelectorAll('#${kind}-list li');
      return [...rows].some((node) => node.dataset.id === app.chat);`);
  }
  await browserRun(`
    app.syncUsername('Offline Nickname');
    app.openSettings('profile');
    const title = document.querySelector('[data-setting="title"]');
    title.value = 'Offline Title';
    title.dispatchEvent(new Event('change', { bubbles: true }));
  `);
  await waitFor(`
    const { items } = await app.api.personal.query({
      targets: ['profile:main', 'call-settings:main'],
    });
    return items[0].value?.nick === 'Offline Nickname' &&
      items[1].value?.title === 'Offline Title';
  `);
  await stopServer(server);
  server = null;
  await browser.request('Page.reload', {}, sessionId);
  await wait(
    browser,
    sessionId,
    `
    const chats = document.querySelector('#chat-list').textContent;
    const feeds = document.querySelector('#feed-list').textContent;
    const nick = document.querySelector('#profile-nick').textContent;
    return !app.connected && chats.includes('Local chat') &&
      feeds.includes('Local feed') &&
      nick === '@Offline Nickname' &&
      app.personal.read('call-settings').title === 'Offline Title';
    `,
    6000,
  );
  const elapsed = await browserRun('return Math.round(performance.now());');
  t.diagnostic(`Cached views visible ${elapsed} ms after starting reload.`);
});

test(
  'hosted records follow each installation’s explicit selection',
  {
    timeout: 100000,
  },
  async (t) => {
    await startCallServer(t, { XXII_HOSTED: `${general},${room}` });
    const browser = await launch(t);
    const open = async () =>
      keep(t, browser, await openAt(browser, ORIGIN)).sessionId;
    const first = await open();
    const second = await open();

    const catalogueState = await ready(
      browser,
      first,
      `
    const status = await hosted.state();
    if (status.connection !== 'ready') return false;
    const page = await hosted.catalogue({
      expected: status.key, entity: 'chat'
    });
    const { items } = await chat.read({ targets: ['general'] });
    return { catalogue: page.entries.map((entry) => entry.id), items };
  `,
    );
    assert.ok(catalogueState.catalogue.includes('general'));
    assert.deepEqual(catalogueState.items, []);

    await execute(
      browser,
      first,
      `
    await step('select General', () => select('${general}'));
    await step('pull General', () => chat.flush());
    const owner = app.userId;
    await step('create selected room', () => chat.assign({
      entity: 'chat', target: 'selected-room',
      fields: { owner, name: 'Selected room', created: Date.now() },
    }));
    await step('post in General', () => chat.assign({
      entity: 'message', target: 'general-example',
      fields: {
        chat: 'general', author: owner, nick: 'First',
        content: 'in both selections', timestamp: Date.now()
      },
    }));
    await step('post in selected room', () => chat.assign({
      entity: 'message', target: 'room-example',
      fields: {
        chat: 'selected-room', author: owner, nick: 'First',
        content: 'only in the selected room', timestamp: Date.now()
      },
    }));
    return step('upload both posts', () => chat.flush());
  `,
    );
    await ready(
      browser,
      second,
      `
    const state = await hosted.state();
    if (state.connection !== 'ready') return false;
    await select('${general}');
    return true;
  `,
    );
    const visible = await ready(
      browser,
      second,
      `
    const { items } = await chat.read({
      targets: ['general-example', 'room-example']
    });
    return items.length > 0 ? items.map(({ id }) => id) : null;
  `,
    );
    assert.deepEqual(visible, ['general-example']);

    await execute(
      browser,
      second,
      `
    await select('${room}');
    return chat.flush();
  `,
    );
    const after = await ready(
      browser,
      second,
      `
    const { items } = await chat.read({ targets: ['room-example'] });
    return items[0]?.value.content;
  `,
    );
    assert.equal(after, 'only in the selected room');

    await execute(
      browser,
      second,
      `
    await select('${room}', false);
    return true;
  `,
    );
    const deselected = await execute(browser, second, 'return hosted.state();');
    assert.equal(
      deselected.resources.some(({ scope }) => scope === room),
      false,
    );
    await execute(
      browser,
      first,
      `
    await chat.assign({
      entity: 'message', target: 'after-deselection',
      fields: {
        chat: 'selected-room', author: app.userId, nick: 'First',
        content: 'only for active selections', timestamp: Date.now()
      },
    });
    return chat.flush();
  `,
    );
    const cached = await execute(
      browser,
      second,
      `
    await chat.flush();
    const { items } = await chat.read({
      targets: ['room-example', 'after-deselection']
    });
    return items.map(({ id }) => id);
  `,
    );
    assert.deepEqual(cached, ['room-example']);
  },
);

test('a child node relays only the approved parent intersection', async (t) => {
  const childPort = await reservePort();
  const icePort = await reservePort();
  const child = `http://127.0.0.1:${childPort}`;
  const token = randomBytes(32).toString('base64url');
  const both = `${general},${room}`;
  const parentConfig = {
    XXII_NODE_ORIGIN: ORIGIN,
    XXII_HOSTED: both,
    XXII_NODE_PEERS: JSON.stringify({
      [child]: { token, scopes: [general] },
    }),
  };
  const parentServer = await startCallServer(t, parentConfig);
  const lib = await accounts.load();
  const account = await accounts.createUser(lib, 'hosted-parent-author');
  const parent = await authenticate(t, ORIGIN, account);
  await parent.api.hosting.create({
    scope: room,
    fields: { name: 'Parent-only room', created: Date.now() },
  });
  await parent.api.hosting.select({ scope: general, selected: true });
  const storage = await nativeStore(t);
  const products = storageProducts(storage);
  const fields = {
    chat: 'general',
    content: 'from the approved parent',
    author: account.userId,
    nick: 'Parent',
    timestamp: Date.now(),
  };
  const id = 'test-parent-message';
  const attachment = 'test-parent-attachment';
  const payload = Buffer.from('approved parent file bytes');
  const checksum = createHash('sha256').update(payload).digest('hex');
  await products.set('message', general, id, fields);
  await products.set('file', general, attachment, {
    chat: 'general',
    message: id,
    author: account.userId,
    name: 'parent.txt',
    mime: 'text/plain',
    size: payload.length,
    checksum,
    created: Date.now(),
  });
  const { records } = await storage.sync.exportPage(null, { access });
  const byEntity = (value) => records.find((row) => row.entity === value);
  for (const entity of ['message', 'file']) {
    await importRecords(parent, [byEntity(entity)]);
  }
  const namespace = await digest('xxii:binary:namespace:1', general);
  const ref = {
    namespace,
    hash: 'sha256',
    size: payload.length,
    digest: checksum,
  };
  const upload = () => transfer(t, parent, ref, payload);
  await withNodeLog(parentServer, upload);
  await withNodeLog(parentServer, upload);
  assert.equal(
    (await rpc(parent, 'manifest', { reference: ref })).digest,
    checksum,
  );
  const childServer = await startCallServer(t, {
    XXII_PORT: childPort,
    XXII_ICE_PORT: icePort,
    XXII_NODE_ORIGIN: child,
    XXII_HOSTED: both,
    XXII_PARENT_ORIGIN: ORIGIN,
    XXII_PARENT_TOKEN: token,
    XXII_PARENT_SCOPES: both,
  });
  const device = await authenticate(t, child, account);
  const catalogue = await until(async () => {
    try {
      const { resources } = await device.api.hosting.catalogue({
        entity: 'chat',
      });
      return resources.some(({ scope }) => scope === general) && resources;
    } catch (error) {
      if (error.code !== 'hosting/busy') throw error;
      return null;
    }
  }, 'Child never offered the approved parent channel');
  assert.deepEqual(
    catalogue.map(({ scope }) => scope),
    [general],
  );
  const selected = await device.api.hosting.select({
    scope: general,
    selected: true,
  });
  assert.equal(selected.writable, false);
  await assert.rejects(
    device.api.hosting.select({ scope: room, selected: true }),
    /unavailable/i,
  );
  const received = await until(async () => {
    const page = await rpc(device, 'exportPage');
    return page.records.some(({ entity }) => entity === 'file') && page.records;
  }, 'Parent metadata never reached the selected child');
  for (const record of records) {
    const copy = received.find((value) => value.id === record.id);
    assert.equal(copy?.revision, record.revision);
    assert.deepEqual(copy.state, record.state);
  }
  const cache = path.join(
    childServer.xxiiData,
    'globalstorage',
    'binaries',
    namespace,
  );
  const before = await fs.readdir(cache, { recursive: true }).catch(() => []);
  assert.equal(
    before.some((file) => file.endsWith('.bin')),
    false,
  );
  const data = await withNodeLog(childServer, () => transfer(t, device, ref));
  assert.deepEqual(data, payload);
  const after = await fs.readdir(cache, { recursive: true });
  assert.equal(after.filter((file) => file.endsWith('.bin')).length, 1);
  const childRoot = path.join(childServer.xxiiData, 'globalstorage');
  const folder = path.join(childRoot, 'sync');
  const file = (await fs.readdir(folder)).find((name) =>
    name.endsWith('.json'),
  );
  const state = () =>
    fs.readFile(path.join(folder, file), 'utf8').then(JSON.parse);
  const previous = (await state()).replica;
  await stopServer(parentServer);
  const replacement = await startCallServer(t, parentConfig);
  try {
    const meta = path.join(
      replacement.xxiiData,
      'globalstorage',
      'state',
      'meta.json',
    );
    const { replica } = JSON.parse(await fs.readFile(meta, 'utf8'));
    assert.notEqual(replica, previous);
    await withNodeLog(childServer, () =>
      until(async () => {
        const cursor = await state();
        return cursor.replica === replica && cursor.pull?.epoch;
      }, 'Authorized child did not reconcile its restored parent'),
    );
    const slot = recordSlot(productId('message', general, id));
    const retained = path.join(
      childRoot,
      'records',
      slot.slice(0, 2),
      `${slot}.json`,
    );
    const record = JSON.parse(await fs.readFile(retained, 'utf8'));
    assert.equal(materialize(record.state.fields).content, fields.content);
  } finally {
    await stopServer(replacement);
  }
});

test('hosted photos require an active selection', async (t) => {
  await startCallServer(t, { XXII_HOSTED: `${general},${room}` });
  const { PROFILE_PHOTO, profilePhotoId } =
    await import('../application/static/hosted-profile-photo.js');
  const lib = await accounts.load();
  const author = await accounts.createUser(lib, 'hosted-photo-author');
  const viewer = await accounts.createUser(lib, 'hosted-photo-viewer');
  const owner = await authenticate(t, ORIGIN, author);
  const peer = await authenticate(t, ORIGIN, viewer);
  await owner.load('presence');
  await peer.load('presence');
  const ownerDevice = author.devices.a.deviceId;
  const viewerDevice = viewer.devices.a.deviceId;
  await owner.api.presence.announce({
    peer: ownerDevice,
    nick: 'Photo author',
    status: 'online',
  });
  await peer.api.presence.announce({
    peer: viewerDevice,
    nick: 'Photo viewer',
    status: 'online',
  });
  await owner.api.hosting.create({
    scope: room,
    fields: { name: 'Other room', created: Date.now() },
  });
  const select = (client, scope, selected = true) =>
    client.api.hosting.select({ scope, selected });
  await select(owner, general);
  await select(peer, room);
  const storage = await nativeStore(t);
  const products = storageProducts(storage);
  const attachment = await profilePhotoId(general, author.userId);
  const recordId = productId(PROFILE_PHOTO, general, attachment);
  const checksum = createHash('sha256').update(jpeg).digest('hex');
  const namespace = await digest(
    'xxii:binary:namespace:1',
    `profile-photo:${general}`,
  );
  const ref = {
    namespace,
    hash: 'sha256',
    digest: checksum,
    size: jpeg.length,
  };
  const change = async (fields) => {
    const prior = await products.read(attachment, {
      scope: general,
      entity: PROFILE_PHOTO,
    });
    await products.set(PROFILE_PHOTO, general, attachment, {
      ...prior?.data,
      ...fields,
    });
    return (await storage.sync.exportPage(null, { access })).records;
  };
  const records = await change({
    chat: 'general',
    author: author.userId,
    timestamp: Date.now(),
    active: true,
    checksum,
    size: jpeg.length,
    width: 128,
    height: 128,
  });
  await importRecords(owner, records);
  assert.equal(await transfer(t, owner, ref, jpeg), true);
  const metadata = async () => {
    const page = await rpc(peer, 'exportPage', {
      selection: { ids: [recordId] },
    });
    return page.records[0];
  };
  const denyBytes = () =>
    assert.rejects(rpc(peer, 'manifest', { reference: ref }));
  const { revision } = records[0];
  const binding = {
    id: attachment,
    revision,
    checksum,
    size: jpeg.length,
    parent: attachment,
    parentRevision: revision,
  };
  const peerGrant = (requested = binding) =>
    peer.api.hosting.peer({
      device: ownerDevice,
      scopes: [general],
      attachment: requested,
    });
  assert.equal(await metadata(), undefined);
  await denyBytes();
  assert.equal(await peerGrant(), null);

  await select(peer, general);
  assert.equal((await metadata()).scope, general);
  const grant = await peerGrant();
  assert.deepEqual(grant.scopes, [general]);
  assert.equal(await peerGrant({ ...binding, parent: 'general' }), null);
  assert.deepEqual(await transfer(t, peer, ref), jpeg);
  const cleared = await change({ active: false, checksum: '', size: 0 });
  await assert.rejects(rpc(peer, 'importPage', { envelope: cleared }));
  await importRecords(owner, cleared);
  const inactive = await metadata();
  assert.equal(materialize(inactive.state.fields).active, false);
  await denyBytes();
  assert.equal(await peerGrant(), null);

  await select(peer, general, false);
  assert.equal(await metadata(), undefined);
});

test('nodes verify receipts and require approval for a fork', async (t) => {
  const ports = new Set();
  while (ports.size < 4) ports.add(await reservePort());
  const [hostPort, hostIce, childPort, childIce] = [...ports];
  const origin = (port) => `http://127.0.0.1:${port}`;
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xxii-anchors-'));
  const servers = new Map();
  const library = require('globalstorage');
  t.after(async () => {
    const shutdown = [...servers.values()].reverse();
    for (const server of shutdown) await stopServer(server);
    await fs.rm(root, { recursive: true, force: true });
  });
  const create = async (name) => {
    const directory = path.join(root, name, 'globalstorage');
    const storage = await open({
      path: directory,
      schema: productSchema,
      audit: true,
    });
    try {
      const signer = 'audit-checkpoint';
      await storage.keys.loadOrCreate(signer, 'sign');
      if (name === 'parent') await storage.seal(Date.now() + 300000);
      return {
        chain: storage.chain.id,
        signer,
        publicKey: await storage.keys.export(signer, 'pem'),
      };
    } finally {
      await storage.close();
    }
  };
  const [parentIdentity, childIdentity] = await Promise.all([
    create('parent'),
    create('child'),
  ]);
  const token = randomBytes(32).toString('base64url');
  const start = async (parent = 'parent', recovery = undefined) => {
    const childOrigin = origin(childPort);
    servers.set(
      'parent',
      await startServer(path.join(root, parent), {
        XXII_PORT: hostPort,
        XXII_ICE_PORT: hostIce,
        XXII_NODE_ORIGIN: origin(hostPort),
        XXII_NODE_PEERS: JSON.stringify({
          [childOrigin]: {
            token,
            scopes: [general],
            checkpoint: childIdentity,
          },
        }),
      }),
    );
    servers.set(
      'child',
      await startServer(path.join(root, 'child'), {
        XXII_PORT: childPort,
        XXII_ICE_PORT: childIce,
        XXII_NODE_ORIGIN: childOrigin,
        XXII_PARENT_ORIGIN: origin(hostPort),
        XXII_PARENT_TOKEN: token,
        XXII_PARENT_SCOPES: general,
        XXII_PARENT_CHECKPOINT: JSON.stringify(parentIdentity),
        XXII_PARENT_RECOVERY: recovery ? JSON.stringify(recovery) : '',
      }),
    );
  };
  const contents = async (dir) => {
    try {
      return await fs.readdir(dir, { recursive: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };
  await start();
  const parentRoot = path.join(root, 'parent', 'globalstorage');
  const queue = path.join(parentRoot, 'audit', 'periods', 'pending');
  const item = await until(
    async () => (await contents(queue)).find((name) => name.endsWith('.json')),
    'No acknowledged checkpoint at the parent',
  );
  const stop = async () => {
    for (const name of ['child', 'parent']) {
      await stopServer(servers.get(name));
      servers.delete(name);
    }
  };
  await stop();
  const mirrorState = path.join(root, 'child', 'globalstorage', 'sync');
  const cursor = (await contents(mirrorState)).find(
    (name) => name.endsWith('.json') && !name.includes('/'),
  );
  assert.ok(cursor);
  const saved = () =>
    fs.readFile(path.join(mirrorState, cursor), 'utf8').then(JSON.parse);
  const prior = (await saved()).anchor;
  assert.equal(prior.chain, parentIdentity.chain);
  const fork = path.join(root, 'fork', 'globalstorage');
  await fs.cp(parentRoot, fork, { recursive: true });
  let newest;
  const host = await open({
    path: parentRoot,
    schema: productSchema,
    audit: true,
  });
  try {
    for (let i = 0; i < 4; i++) {
      await host.audit({ sample: i });
      await host.seal(prior.end + (i + 1) * 300000);
    }
    newest = await host.checkpoints.latest();
  } finally {
    await host.close();
  }
  await start();
  const archive = path.join(root, 'child', 'globalstorage', 'sync', 'anchors');
  const name = await until(
    async () =>
      (await contents(archive)).find((entry) => entry.endsWith(`/${item}`)),
    'No finalized receipt after restart',
  );
  const resumed = (await saved()).anchor;
  assert.equal(resumed.root, newest.root);
  assert.notEqual(resumed.end, prior.end);
  const { commitment, proof } = JSON.parse(
    await fs.readFile(path.join(archive, name), 'utf8'),
  );
  const parentKey = await library.importKey(
    parentIdentity.publicKey,
    'sign',
    'public',
  );
  assert.equal(commitment.chain, childIdentity.chain);
  const checkpoint = proof.steps.at(-1).checkpoint;
  assert.equal(checkpoint.chain, parentIdentity.chain);
  assert.equal(
    await library.verifyReceipt(commitment, proof, checkpoint, parentKey),
    true,
  );
  await stop();
  const alternate = await open({
    path: fork,
    schema: productSchema,
    audit: true,
  });
  const replica = alternate.replica;
  let candidate;
  try {
    for (let i = 0; i < 4; i++) {
      await alternate.audit({ fork: i });
      await alternate.seal(prior.end + (i + 1) * 300000);
    }
    candidate = await alternate.checkpoints.latest();
  } finally {
    await alternate.close();
  }
  assert.equal(candidate.start, newest.start);
  assert.equal(
    await library.compareAnchor(newest, candidate, { publicKey: parentKey }),
    'conflict',
  );
  const endpoint = origin(hostPort);
  const previous = await digest('xxii:parent-checkpoint:1', newest);
  const decision = {
    endpoint,
    replica,
    previous,
    candidate: await digest('xxii:parent-checkpoint:1', candidate),
  };
  const localState = async (externalId = endpoint) => {
    const id = productId('selected-uplink', 'local:node-parent', externalId);
    const slot = recordSlot(id);
    const record = path.join(
      root,
      'child',
      'globalstorage',
      'records',
      slot.slice(0, 2),
      `${slot}.json`,
    );
    const row = JSON.parse(await fs.readFile(record, 'utf8'));
    return materialize(row.state.fields);
  };
  await start('fork', { ...decision, candidate: '0'.repeat(64) });
  const held = await until(
    async () => (await localState()).held,
    'Missing parent quarantine',
  );
  assert.equal(held.reason, 'integrity');
  assert.equal(held.previous, previous);
  assert.deepEqual(held.header, candidate);
  await until(() => {
    const log = servers.get('child').xxiiLog();
    return (
      log.includes('Parent synchronization suspended') &&
      log.includes(previous) &&
      log.includes(decision.candidate)
    );
  }, 'No operator diagnostic identified both signed checkpoints');
  assert.equal((await saved()).anchor.signature, newest.signature);
  await stop();
  await start('fork', decision);
  await withNodeLog(servers.get('child'), () =>
    until(async () => {
      const state = await localState();
      return !state.held && state.accepted?.signature === candidate.signature;
    }, 'Operator approval did not retire the conflicting branch'),
  );
  assert.equal(
    (await localState(`checkpoint:${previous}`)).header.signature,
    newest.signature,
  );
  const rec = await saved();
  assert.equal(rec.previousAnchors.at(-1).signature, newest.signature);
  assert.equal(rec.anchor.signature, candidate.signature);
  await withNodeLog(servers.get('child'), () =>
    until(async () => {
      const row = await saved();
      return row.pull?.epoch && row.push?.epoch;
    }, 'Approved parent did not reconcile with a fresh grant'),
  );
});
