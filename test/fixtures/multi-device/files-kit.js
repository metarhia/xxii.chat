'use strict';

const build = require('./personal-build.js');

const STATIC = '../../../application/static/';

const INTERACTIVE = [
  'read-direct',
  'read-personal',
  'receive-call',
  'relay',
  'send-message',
  'store-ciphertext',
  'write-personal',
];

const MARKER = 'PLAINTEXT-MARKER-0123456789-abcdef';

const bytesOf = (length, seed = 1) => {
  const bytes = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    bytes[i] = x & 255;
  }
  bytes.set(Buffer.from(MARKER), 0);
  return bytes;
};

const sourceOf = async function* (bytes, piece = 262144) {
  for (let at = 0; at < bytes.length; at += piece) {
    yield bytes.subarray(at, Math.min(at + piece, bytes.length));
  }
};

const collect = async (iterable) => {
  const parts = [];
  for await (const part of iterable) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
};

const createServer = (lib, options = {}) => {
  const scopes = new Map();
  const server = {
    scopes,
    online: true,
    quota: options.quota ?? Infinity,
    gets: [],
    puts: [],
    removed: [],
    tamper: null,
  };
  const used = (scope) => {
    let total = 0;
    for (const bytes of scopes.get(scope)?.values() ?? []) {
      total += bytes.length;
    }
    return total;
  };
  const denied = (code) => Object.assign(new Error(code), { code });
  server.remoteFor = (allowed, label = 'x') => {
    const check = (scope) => {
      if (!server.online) throw denied('offline');
      if (!allowed.includes(scope)) throw denied('protected/forbidden');
      if (!scopes.has(scope)) scopes.set(scope, new Map());
      return scopes.get(scope);
    };
    return {
      have: async (scope, ids) => {
        const store = check(scope);
        return ids.filter((id) => store.has(id));
      },
      get: async (scope, id) => {
        const store = check(scope);
        server.gets.push({ label, id });
        const bytes = store.get(id);
        if (bytes === undefined) return null;
        if (server.tamper) return server.tamper(id, bytes.slice());
        return bytes.slice();
      },
      put: async (scope, id, bytes) => {
        const store = check(scope);
        const actual = await lib.manifest.blobIdOf(bytes);
        if (actual !== id) throw denied('protected/record');
        if (used(scope) + bytes.length > server.quota) {
          throw denied('protected/quota');
        }
        server.puts.push({ label, id });
        store.set(id, bytes.slice());
        return { status: 'stored' };
      },
      remove: async (scope, ids) => {
        const store = check(scope);
        let removed = 0;
        for (const id of ids) if (store.delete(id)) removed++;
        server.removed.push(...ids);
        return { removed };
      },
      list: async (scope, after) => {
        const store = check(scope);
        const ids = [...store.keys()].sort();
        const rest = after ? ids.filter((id) => id > after) : ids;
        const page = rest.slice(0, 2);
        const next = rest.length > 2 ? page[page.length - 1] : null;
        return { ids: page, next };
      },
    };
  };
  return server;
};

const load = async () => {
  const lib = await build.load();
  lib.manifest = await import(STATIC + 'file-manifest.js');
  lib.fileService = await import(STATIC + 'file-service.js');
  lib.fileOp = await import(STATIC + 'file-operation.js');
  lib.fileFetch = await import(STATIC + 'file-fetch.js');
  return lib;
};

const shareKeys = async (from, to) => {
  const { queue } = from.running.active();
  const mine = queue.list().filter((e) => e.recipient === to.entry.deviceId);
  const items = mine.map((item) => ({ seq: item.id, text: item.text }));
  await to.running.active().keys.accept(items);
  await queue.done(mine.map((item) => item.id));
};

const opsOf = (device) =>
  device.running
    .active()
    .store.outbox.due(1000)
    .map((entry, position) => ({ text: entry.text, position }));

const relay = async (from, to) => {
  const store = to.running.active().store;
  await store.receive(opsOf(from));
  await to.files.notify();
};

const createWorld = async (options = {}) => {
  const lib = await load();
  const alice = await build.createUser(lib, options.tag ?? 'files');
  await alice.admit('b', INTERACTIVE);
  await alice.admit('s', ['store-ciphertext'], 'none', 'server');
  const a = await build.createDevice(lib, alice, 'a');
  const b = await build.createDevice(lib, alice, 'b');
  for (const device of [a, b]) {
    device.running = device.service();
    await device.running.start();
  }
  await shareKeys(a, b);
  const scope = lib.scopes.personalScope(alice.userId);
  const server = createServer(lib, options);
  const clock = { time: Date.now() };
  const world = { clock, devices: () => [] };
  const links = new Set();
  const byId = new Map();
  for (const device of [a, b]) byId.set(device.entry.deviceId, device);
  for (const device of [a, b]) {
    const id = device.entry.deviceId;
    const peers = () =>
      [...byId.keys()].filter(
        (peer) => peer !== id && links.has([id, peer].sort().join('|')),
      );
    const find = async (target, scope) => {
      const peer = peers().includes(target) ? byId.get(target) : null;
      if (!peer) return null;
      const state = await peer.store.status();
      const allowed = state.state.devices
        .get(id)
        ?.perms.includes('read-personal');
      if (!allowed) return null;
      const refs = await peer.files.referenced();
      return refs?.scope === scope ? { peer, refs } : null;
    };
    const mesh = {
      devices: peers,
      peer: {
        have: async (target, scope, ids) => {
          const found = await find(target, scope);
          if (!found) return [];
          const { peer, refs } = found;
          return ids.filter(
            (id) => refs.ids.has(id) && peer.files.blobs.has(id),
          );
        },
        get: async (target, scope, id) => {
          const found = await find(target, scope);
          if (!found?.refs.ids.has(id)) return null;
          const bytes = await found.peer.files.blobs.read(id);
          if (!bytes || !world.meshTamper) return bytes;
          return world.meshTamper(id, bytes);
        },
      },
    };
    device.mesh = mesh;
    device.events = [];
    device.createFiles = () =>
      lib.fileService.createFileService({
        scope: () => {
          const running = device.running.active();
          if (running === null) return null;
          const { store, keyring } = running;
          const { userId, deviceId } = store;
          return { scope: store.scope, userId, deviceId, store, keyring };
        },
        replica: device.replica,
        remote: server.remoteFor([scope], device.label),
        mesh,
        broadcast: (name, data) => device.events.push({ name, data }),
        report: (error) => device.reports.push(error),
        now: () => clock.time,
        devices: () => world.devices(),
      });
    device.files = device.createFiles();
  }
  const link = (x, y) =>
    links.add([x.entry.deviceId, y.entry.deviceId].sort().join('|'));
  const unlink = (x, y) =>
    links.delete([x.entry.deviceId, y.entry.deviceId].sort().join('|'));
  Object.assign(world, { lib, alice, a, b, server, scope, links, byId });
  Object.assign(world, { link, unlink });
  return world;
};

module.exports = {
  ...build,
  INTERACTIVE,
  MARKER,
  bytesOf,
  sourceOf,
  collect,
  createServer,
  createWorld,
  relay,
  shareKeys,
};
