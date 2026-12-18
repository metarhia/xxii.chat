'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const gs = require('globalstorage');

const { productSchema } = require('../application/static/storage-schema.js');
const build = require('./fixtures/multi-device/account-build.js');
const kit = require('./fixtures/files-kit.js');
const harness = require('./harness.js');
const { ORIGIN, startCallServer, connectAs, acceptAccount } = harness;

const STATIC = '../application/static/';
const DATA_KEYS = ['xxii-protected-state', 'xxii-protected-bodies'];
const SHOWN_MS = 15000;
const CHAT = 'chat:closed:personalsyncnodechatA';
const CONTACT = 'contacts:bob';
const SETTINGS = 'app-settings:main';
const PROFILE = 'profile:main';
const RECORDING = 'recordings:rec-1';
const MODULES = [
  'personal-sync.js',
  'account-seeds.js',
  'personal-merge.js',
  'file-service.js',
  'node-blobs.js',
];

const until = async (probe, ms, pause = 20) => {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await probe()) return true;
    if (Date.now() > deadline) return false;
    await delay(pause);
  }
};

// A device as the worker runs it: the seeds come from the account events
// sealed to its own key, the node calls go over its own connection, and
// the file service takes the keys of the own scope from the list
const deviceOf = async (t, user, label, modules) => {
  const { createPersonalSync, personalNode, createSeeds } = modules;
  const { createFileService, createNodeBlobs } = modules;
  const client = await connectAs(ORIGIN, user, label);
  harness.defer(t, () => client.close());
  await client.load('periods');
  const { node } = await client.api.periods.state();
  const storage = await gs.open({ memory: true, schema: productSchema });
  harness.defer(t, () => storage.close());
  for (const id of DATA_KEYS) await storage.keys.loadOrCreate(id, 'data', {});
  const device = user.devices[label];
  const errors = [];
  const report = (error) => errors.push(error);
  const own = { userId: user.userId, deviceId: device.deviceId };
  let sync = null;
  const files = createFileService({
    storage,
    account: async () => own,
    keyOf: (chat, operation, blob) => sync.keyOf(chat, operation, blob),
    nodeBlobs: createNodeBlobs({ connection: () => client, storage, report }),
    report,
  });
  const told = new Set();
  const broadcast = (name, data) => {
    if (name !== 'personal/changed') return;
    for (const id of data.ids) told.add(id);
  };
  const seed = async (number) => {
    const seeds = await createSeeds({
      texts: user.texts(),
      deviceId: device.deviceId,
      keys: device.keys.encKeys,
    });
    const found = await seeds.seed(number);
    return found.slice();
  };
  sync = createPersonalSync({
    storage,
    nodeName: async () => node,
    node: personalNode(() => client),
    files,
    account: async () => ({
      ...own,
      state: user.state(),
      signPrivate: device.keys.signPrivate,
      seed,
    }),
    broadcast,
    report,
  });
  const close = async () => {
    await sync.stop();
    client.close();
    await storage.close();
  };
  harness.defer(t, () => sync.stop());
  await sync.start();
  // Heads of the own list come as the worker's chat lists pass them on
  await client.load('chats');
  const scope = `personal:${user.userId}`;
  client.api.chats.on('head', (data) => {
    if (data?.chat !== scope) return;
    sync.reconnected().catch((error) => errors.push(error));
  });
  await client.api.chats.subscribe({});
  return { label, client, sync, files, errors, told, close };
};

// The administrator device adds the joiner and sends the new account
// events to the node, as the pairing flow ends
const pair = async (user, admin, label) => {
  await user.add(label, 'full');
  await admin.client.load('account');
  const { record } = await admin.client.api.account.read({
    userId: user.userId,
    after: 0,
    limit: 1,
  });
  const events = user.texts().slice(record.seq);
  await admin.client.api.account.append({ userId: user.userId, events });
};

const valueOf = async (device, entity, target) => {
  const page = await device.sync.api.query({ entity, target });
  return page.items[0]?.value ?? null;
};

const isSettled = async (device, target) => {
  const isPending = await device.sync.isPending(target);
  return !isPending;
};

const noteId = (key) => `saved-messages:${key}`;

const note = (device, key, text) =>
  device.sync.api.mutate({
    entity: 'saved-messages',
    target: noteId(key),
    fields: { on: true, key, text },
  });

const sees = async (device, key) => {
  const found = await valueOf(device, 'saved-messages', noteId(key));
  return typeof found?.text === 'string';
};

const codesOf = (device) =>
  device.errors.map((error) => error.code ?? error.message);

const stateOf = async (device) => {
  const view = await device.sync.api.state();
  const codes = codesOf(device);
  return JSON.stringify({ state: view.state, code: view.code, codes });
};

const modulesOf = async () => {
  const loaded = MODULES.map((name) => import(`${STATIC}${name}`));
  const parts = await Promise.all(loaded);
  return Object.assign({}, ...parts);
};

const isReady = async (device) => {
  const view = await device.sync.api.state();
  return view.state === 'ready';
};

const holdOn = async (device, scope, bytes, meta) => {
  const size = bytes.length;
  const source = kit.sourceOf(bytes);
  const { local } = await device.files.hold({ chat: scope, size }, source);
  return { local, size, ...meta };
};

const readOn = (device, source, field) => {
  const file = source.files[field];
  const route = { ...source.from, ...file };
  return kit.readAll({ service: device.files }, route, file.size);
};

test('the personal list reaches a second own device', async (t) => {
  await startCallServer(t);
  const modules = await modulesOf();
  const lib = await build.load();
  const user = await build.createUser(lib, 'personal-pair');
  await acceptAccount(user);
  const a = await deviceOf(t, user, 'a', modules);
  assert.ok(await until(() => isReady(a), SHOWN_MS), await stateOf(a));

  const contact = { name: 'Bob', at: 1 };
  const named = { entity: 'contacts', target: CONTACT, fields: contact };
  await a.sync.api.mutate(named);
  const input = { text: 'unsent', mentions: [] };
  const left = { type: 'edit', key: CHAT, input };
  const draft = modules.planOps('drafts', left, {}, {})[0];
  await a.sync.api.mutate(draft);
  const theme = { theme: 'light' };
  const setting = { entity: 'app-settings', target: SETTINGS, fields: theme };
  await a.sync.api.mutate(setting);
  const targets = [CONTACT, draft.target, SETTINGS];
  const isSent = async () => {
    const settled = await Promise.all(targets.map((id) => isSettled(a, id)));
    return settled.every(Boolean);
  };
  assert.ok(await until(isSent, SHOWN_MS), `a sends: ${await stateOf(a)}`);

  await pair(user, a, 'b');
  const b = await deviceOf(t, user, 'b', modules);
  await b.sync.reconnected();
  assert.ok(await until(() => isReady(b), SHOWN_MS), await stateOf(b));
  const isShown = async () => {
    const found = await valueOf(b, 'contacts', CONTACT);
    return found?.name === 'Bob';
  };
  assert.ok(await until(isShown, SHOWN_MS), `b reads: ${await stateOf(b)}`);
  assert.deepEqual(await valueOf(b, 'contacts', CONTACT), contact);
  const drafted = await valueOf(b, 'drafts', draft.target);
  assert.equal(drafted?.text, 'unsent');
  const settings = await valueOf(b, 'app-settings', SETTINGS);
  assert.equal(settings?.theme, 'light');
  for (const id of targets) assert.ok(b.told.has(id), `b tells ${id}`);

  await note(a, 'n1', 'before the third device');
  assert.ok(await until(() => sees(b, 'n1'), SHOWN_MS), await stateOf(b));
  const renamed = { name: 'Robert' };
  await b.sync.api.mutate({ ...named, fields: renamed });
  const isRenamed = async () => {
    const found = await valueOf(a, 'contacts', CONTACT);
    return found?.name === 'Robert';
  };
  assert.ok(await until(isRenamed, SHOWN_MS), `a reads: ${await stateOf(a)}`);

  await b.close();
  await note(a, 'n2', 'while the second device is away');
  await pair(user, a, 'c');
  const c = await deviceOf(t, user, 'c', modules);
  await c.sync.reconnected();
  assert.ok(await until(() => sees(c, 'n1'), SHOWN_MS), await stateOf(c));
  assert.ok(await until(() => sees(c, 'n2'), SHOWN_MS), await stateOf(c));
  assert.equal((await valueOf(c, 'contacts', CONTACT))?.name, 'Robert');
  await note(c, 'n3', 'from the third device');
  assert.ok(await until(() => sees(a, 'n3'), SHOWN_MS), await stateOf(a));
  const codes = [a, b, c].flatMap(codesOf);
  assert.deepEqual(codes, []);
});

test('files of personal records reach a second own device', async (t) => {
  await startCallServer(t);
  const modules = await modulesOf();
  const lib = await build.load();
  const user = await build.createUser(lib, 'personal-files');
  await acceptAccount(user);
  const scope = `personal:${user.userId}`;
  const a = await deviceOf(t, user, 'a', modules);
  assert.ok(await until(() => isReady(a), SHOWN_MS), await stateOf(a));

  const picture = kit.bytesOf(300_000, 8);
  const meta = { name: 'me.jpg', mime: 'image/jpeg' };
  const avatar = await holdOn(a, scope, picture, meta);
  const profile = { entity: 'profile', target: PROFILE };
  await a.sync.api.mutate({ ...profile, fields: { avatar } });
  const isPictured = () => isSettled(a, PROFILE);
  assert.ok(await until(isPictured, SHOWN_MS), await stateOf(a));
  const pictured = await a.sync.sourceOf('profile', PROFILE);
  assert.equal(pictured?.files.avatar.size, picture.length);

  const clip = kit.bytesOf(200_000, 9);
  const file = await holdOn(a, scope, clip, {
    name: 'Call',
    mime: 'video/webm',
  });
  const named = { entity: 'recordings', target: RECORDING };
  const fields = { name: 'Call', kind: 'recording', file, duration: 9, at: 1 };
  await a.sync.api.mutate({ ...named, fields });
  const isRecorded = () => isSettled(a, RECORDING);
  assert.ok(await until(isRecorded, SHOWN_MS), await stateOf(a));
  const recorded = await a.sync.sourceOf('recordings', RECORDING);
  await a.sync.api.mutate({ ...named, fields: { name: 'Standup' } });
  assert.ok(await until(isRecorded, SHOWN_MS), await stateOf(a));
  const renamed = await a.sync.sourceOf('recordings', RECORDING);
  assert.notEqual(renamed.from.operation, recorded.from.operation);
  assert.deepEqual(renamed.files, recorded.files);

  await pair(user, a, 'b');
  const b = await deviceOf(t, user, 'b', modules);
  await b.sync.reconnected();
  const isShown = async () => {
    const shown = await valueOf(b, 'profile', PROFILE);
    const kept = await valueOf(b, 'recordings', RECORDING);
    return shown?.avatar?.blob !== undefined && kept?.name === 'Standup';
  };
  assert.ok(await until(isShown, SHOWN_MS), `b reads: ${await stateOf(b)}`);
  assert.deepEqual(await b.sync.sourceOf('profile', PROFILE), pictured);
  assert.deepEqual(await b.sync.sourceOf('recordings', RECORDING), renamed);
  assert.deepEqual(await readOn(b, pictured, 'avatar'), Buffer.from(picture));
  assert.deepEqual(await readOn(b, renamed, 'file'), Buffer.from(clip));
  assert.deepEqual([a, b].flatMap(codesOf), []);
});
