'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const globalstorage = require('globalstorage');

const APP = path.join(__dirname, '../application');

const hook = (name, sandbox) => {
  const file = path.join(APP, 'db/globalstorage', name);
  const source = fs.readFileSync(file, 'utf8');
  return vm.runInNewContext(source, sandbox, { filename: file });
};

const load = (file) => require(path.join(APP, 'static', file));

const environment = (owner, events) => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'xxii-service-'));
  const registered = [];
  const register = (unit, methods, options) => {
    registered.push({ unit, names: Object.keys(methods).sort(), options });
    return () => events.push('unregister');
  };
  const protections = [];
  const setProtection = (options) => protections.push(options);
  const parent = { close: async () => events.push('parent') };
  const sandbox = {
    application: { worker: { owner }, register, setProtection },
    npm: { globalstorage },
    node: { path },
    lib: { shared: { load } },
    process: { cwd: () => data, env: { XXII_DATA: data } },
    console,
    config: { hosting: { resources: [] }, services: { grace: 25 } },
    db: { globalstorage: {} },
    domain: {
      'node-peer': {
        usesCheckpoints: () => false,
        checkpointIssuer: () => null,
        mirrors: () => false,
        connect: () => parent,
      },
      hosting: {
        refreshPermissions: () => {},
        scope: (kind, id) => `hosted:${kind}:${id}`,
      },
      files: { publishBinary: async () => false },
    },
  };
  const remove = () => fs.rmSync(data, { recursive: true, force: true });
  return { sandbox, registered, protections, remove };
};

test('only the owner worker opens and registers storage', async (t) => {
  const { sandbox, registered, remove } = environment(false, []);
  t.after(remove);
  sandbox.npm = null;
  assert.equal(await hook('start.js', sandbox)(), undefined);
  assert.deepEqual(registered, []);
  assert.deepEqual(sandbox.db.globalstorage, {});
});

test('the owner gives the node key to the server as identity', async (t) => {
  const { sandbox, protections, remove } = environment(true, []);
  t.after(remove);
  await hook('start.js', sandbox)();
  const { storage, service } = sandbox.db.globalstorage;
  t.after(async () => {
    await hook('stop.js', sandbox)();
  });
  assert.equal(protections.length, 1);
  const [options] = protections;
  assert.deepEqual(Object.keys(options), ['identity']);
  const identity = await options.identity();
  assert.deepEqual(Object.keys(identity).sort(), ['privateKey', 'publicKey']);
  const keys = await storage.keys.loadOrCreate('xxii-node-identity', 'sign');
  const pem = (key) => globalstorage.exportKey(key, 'pem');
  assert.equal(await pem(identity.publicKey), await pem(keys.publicKey));
  assert.equal(typeof service.close, 'function');
  const other = environment(false, []);
  t.after(other.remove);
  other.sandbox.npm = null;
  await hook('start.js', other.sandbox)();
  assert.deepEqual(other.protections, []);
});

test('storage exposes its routes and stops after the service', async (t) => {
  const events = [];
  const { sandbox, registered, remove } = environment(true, events);
  t.after(remove);
  await hook('start.js', sandbox)();
  const database = sandbox.db.globalstorage;
  assert.deepEqual(registered, [
    {
      unit: 'globalstorage',
      names: [
        'anchor',
        'boundary',
        'confirmed',
        'editing',
        'exportPage',
        'finish',
        'importPage',
        'manifest',
        'prepare',
        'readRanges',
        'release',
        'writeRanges',
      ],
      options: { access: 'public' },
    },
  ]);
  const { service, storage } = database;
  const close = service.close;
  service.close = async (options) => {
    events.push(['service', options.grace]);
    await close(options);
    events.push('service closed');
  };
  const closeStorage = storage.close.bind(storage);
  storage.close = async () => {
    events.push('storage');
    await closeStorage();
  };
  await hook('stop.js', sandbox)();
  assert.deepEqual(events, [
    'parent',
    ['service', 25],
    'unregister',
    'service closed',
    'storage',
  ]);
});

test('storage stops even when an earlier close fails', async (t) => {
  for (const failing of ['parent', 'service']) {
    const events = [];
    const { sandbox, remove } = environment(true, events);
    t.after(remove);
    await hook('start.js', sandbox)();
    const database = sandbox.db.globalstorage;
    const { service, storage } = database;
    const fault = new Error(`${failing} failed`);
    database.parent.close = async () => {
      events.push('parent');
      if (failing === 'parent') throw fault;
    };
    const close = service.close;
    service.close = async (options) => {
      events.push('service');
      await close(options);
      if (failing === 'service') throw fault;
    };
    const closeStorage = storage.close.bind(storage);
    storage.close = async () => {
      events.push('storage');
      await closeStorage();
    };
    await assert.rejects(hook('stop.js', sandbox)(), fault);
    assert.deepEqual(events, ['parent', 'service', 'unregister', 'storage']);
  }
});

test('a root of an earlier format is reported and refused', async (t) => {
  const { sandbox, registered, remove } = environment(true, []);
  t.after(remove);
  const root = path.join(sandbox.process.env.XXII_DATA, 'globalstorage');
  const state = path.join(root, 'state');
  fs.mkdirSync(state, { recursive: true });
  const meta = { format: 1, replica: crypto.randomUUID(), created: 0 };
  fs.writeFileSync(path.join(state, 'meta.json'), JSON.stringify(meta));
  const logged = [];
  sandbox.console = { ...console, error: (...args) => logged.push(args) };
  await assert.rejects(hook('start.js', sandbox)(), {
    code: 'ECORRUPT',
    message: 'Unsupported storage metadata',
  });
  assert.deepEqual(registered, []);
  assert.equal(logged.length, 1);
  const [text, cause] = logged[0];
  assert.equal(
    text,
    `Storage at ${root} uses an unsupported format; remove it to start fresh`,
  );
  assert.equal(cause.code, 'ECORRUPT');
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(state, 'meta.json'))).format,
    1,
  );
});
