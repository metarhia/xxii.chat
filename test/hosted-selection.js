'use strict';

const assert = require('node:assert/strict');
const { createHash, randomBytes } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const { Metacom } = require('metacom');
const { Permissions } = require('globalstorage');
const accounts = require('./fixtures/multi-device/protected-build.js');
const { durable } = require('./fixtures/multi-device/replica.js');

const permissions = new Permissions([{ operations: ['read', 'sync'] }]);
const {
  ORIGIN,
  launch,
  readServer,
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
  const client = await Metacom.connect(origin.replace(/^http/, 'ws'));
  t.after(() => client.close());
  const device = account.devices.a;
  const identity = {
    respond: (challenge, expect, withProof) =>
      answerChallenge({
        challenge,
        expect,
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
  await client.load('hosting', 'sync');
  return client;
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
  assert.match(server.xxiiLog(), /sync\/subscribe\s+OK/);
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
  await until(
    () => /sync\/subscribe\s+OK/.test(server.xxiiLog()),
    'subscribed',
  );
  const log = server.xxiiLog();
  assert.doesNotMatch(log, /Sync access denied|auth\/unknown-user/);
  assert.ok(log.indexOf('auth/authenticate') < log.indexOf('sync/subscribe'));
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
      nick === 'Offline Nickname' &&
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
    await startCallServer(t, { XXII_HOSTED: general + ',' + room });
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
  const both = general + ',' + room;
  const parentServer = await startCallServer(t, {
    XXII_NODE_ORIGIN: ORIGIN,
    XXII_HOSTED: both,
    XXII_NODE_PEERS: JSON.stringify({
      [child]: { token, scopes: [general] },
    }),
  });
  const lib = await accounts.load();
  const account = await accounts.createUser(lib, 'hosted-parent-author');
  const parent = await authenticate(t, ORIGIN, account);
  await parent.api.hosting.create({
    scope: room,
    fields: { name: 'Parent-only room', created: Date.now() },
  });
  await parent.api.hosting.select({ scope: general, selected: true });
  await parent.api.sync.subscribe();
  const replica = durable();
  t.after(() => replica.close());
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
  await replica.mutate([
    { op: 'assign', id, entity: 'message', scope: general, fields, sync: true },
    {
      op: 'assign',
      id: attachment,
      entity: 'file',
      scope: general,
      sync: true,
      fields: {
        chat: 'general',
        message: id,
        author: account.userId,
        name: 'parent.txt',
        mime: 'text/plain',
        size: payload.length,
        checksum,
        created: Date.now(),
      },
    },
  ]);
  const { records } = await replica.exchange(null, { permissions });
  assert.equal((await parent.api.sync.push({ records })).applied, 2);
  await parent.load('files');
  const attachments = [{ id: attachment, checksum }];
  const missing = await parent.api.files.missing({ attachments });
  assert.deepEqual(missing, { missing: [attachment], present: [] });
  const upload = async () => {
    const uploader = parent.createBlobUploader(new Blob([payload]));
    const call = parent.api.files.upload({
      id: uploader.id,
      attachment,
      checksum,
    });
    const [stored] = await Promise.all([call, uploader.upload()]);
    assert.equal(stored, true);
  };
  await withNodeLog(parentServer, upload);
  await withNodeLog(parentServer, upload);
  const present = await parent.api.files.missing({ attachments });
  assert.deepEqual(present, { missing: [], present: [attachment] });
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
  await device.api.sync.subscribe();
  const received = await until(async () => {
    try {
      const page = await device.api.sync.pull({});
      if (page.records.length !== records.length + 1) return null;
      return page.records.filter((value) => value.id !== 'general');
    } catch (error) {
      if (error.code !== 409) throw error;
      return null;
    }
  }, 'Parent metadata never reached the subscribed child client');
  const order = (left, right) => left.id.localeCompare(right.id);
  assert.deepEqual(received.sort(order), records.sort(order));
  const before = await readServer();
  assert.ok(!before.some(({ entity }) => entity === 'attachment-bytes'));
  await device.load('files');
  const stream = device.createReadable();
  const download = device.api.files.download({
    id: stream.id,
    attachment,
    checksum,
  });
  const [body, reply] = await withNodeLog(childServer, () =>
    Promise.all([stream.toBlob(), download]),
  );
  assert.equal(reply.size, payload.length);
  assert.deepEqual(Buffer.from(await body.arrayBuffer()), payload);
  const after = await readServer();
  assert.ok(after.some(({ entity }) => entity === 'attachment-bytes'));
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
  await owner.load('files', 'presence');
  await peer.load('files', 'presence');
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
  await owner.api.sync.subscribe();
  await peer.api.sync.subscribe();
  const replica = durable();
  t.after(() => replica.close());
  const attachment = await profilePhotoId(general, author.userId);
  const checksum = createHash('sha256').update(jpeg).digest('hex');
  const change = async (fields) => {
    await replica.assign(PROFILE_PHOTO, attachment, fields, {
      scope: general,
      sync: true,
    });
    const { records } = await replica.exchange(null, {
      permissions,
    });
    return records;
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
  assert.equal((await owner.api.sync.push({ records })).applied, 1);
  const uploader = owner.createBlobUploader(new Blob([jpeg]));
  const upload = owner.api.files.upload({
    id: uploader.id,
    attachment,
    checksum,
  });
  const [stored] = await Promise.all([upload, uploader.upload()]);
  assert.equal(stored, true);
  const metadata = async () => {
    const page = await peer.api.sync.pull({});
    return page.records.find((value) => value.id === attachment);
  };
  const denyBytes = () =>
    assert.rejects(
      peer.api.files.download({
        id: 'unauthorized-photo',
        attachment,
        checksum,
      }),
      /unavailable/i,
    );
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
  const stream = peer.createReadable();
  const download = peer.api.files.download({
    id: stream.id,
    attachment,
    checksum,
  });
  const [body, reply] = await Promise.all([stream.toBlob(), download]);
  assert.equal(reply.size, jpeg.length);
  assert.deepEqual(Buffer.from(await body.arrayBuffer()), jpeg);
  const cleared = await change({ active: false, checksum: '', size: 0 });
  await assert.rejects(
    peer.api.sync.push({ records: cleared }),
    /Incoming record was denied/i,
  );
  assert.equal((await owner.api.sync.push({ records: cleared })).applied, 1);
  assert.equal((await metadata()).state.active.$lww.value, false);
  await denyBytes();
  assert.equal(await peerGrant(), null);

  await select(peer, general, false);
  assert.equal(await metadata(), undefined);
});
