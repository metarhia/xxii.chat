'use strict';

const { createHash } = require('node:crypto');
const { setTimeout } = require('node:timers/promises');
const { productStorage } = require('./storage.js');

const STATIC = '../../application/static/';

const USER = 'a1'.repeat(32);
const DEVICE = 'd1'.repeat(32);
const PEER = 'b2'.repeat(32);
const LINKED = 'e1'.repeat(32);
const OPEN = `chat:ordinary:${'A'.repeat(22)}`;
const OTHER = `chat:ordinary:${'B'.repeat(21)}A`;
const DIRECT = `direct:${USER}_${PEER}`;
const GROUP = `chat:closed:${'C'.repeat(21)}A`;
const PERSONAL = `personal:${USER}`;
const MIB = 1024 * 1024;

const load = async () => ({
  service: await import(`${STATIC}file-service.js`),
  details: await import(`${STATIC}file-details.js`),
  io: await import(`${STATIC}binary-io.js`),
  ids: await import(`${STATIC}ids.js`),
  gs: await import(`${STATIC}globalstorage.js`),
  manifests: await import(`${STATIC}file-manifest.js`),
  chunks: await import(`${STATIC}file-chunks.js`),
  canonical: await import(`${STATIC}canonical.js`),
});

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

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
  return bytes;
};

const sourceOf = (bytes, piece = 64 * 1024) => ({
  size: bytes.length,
  async *[Symbol.asyncIterator]() {
    for (let at = 0; at < bytes.length; at += piece) {
      yield bytes.subarray(at, Math.min(at + piece, bytes.length));
    }
  },
  terminate: async () => {},
});

const collect = async (iterable) => {
  const parts = [];
  for await (const part of iterable) parts.push(Buffer.from(part));
  return Buffer.concat(parts);
};

const coded = (code, fields = {}) =>
  Object.assign(new Error(code), { code, ...fields });

const until = async (check, rounds = 400) => {
  for (let round = 0; round < rounds; round++) {
    if (await check()) return true;
    await setTimeout(5);
  }
  throw new Error('Condition was not reached');
};

const createNode = (lib) => {
  const bytesById = new Map();
  const refs = new Map();
  const entries = new Map();
  const node = {
    online: true,
    stored: [],
    duplicates: [],
    reads: [],
    writes: [],
    copies: [],
    tamper: null,
    fault: null,
  };
  const refOf = (chat, operation) => {
    const key = `${chat}\n${operation}`;
    if (!refs.has(key)) refs.set(key, new Set());
    return refs.get(key);
  };
  const entryKey = (chat, operation, blob) => `${chat}\n${operation}\n${blob}`;
  node.name = (chat, operation, item) => {
    const key = lib.manifests.readFileKey(item.key) ?? new Uint8Array(0);
    entries.set(entryKey(chat, operation, item.blob), key);
  };
  node.keyOf = async (chat, operation, blob) =>
    entries.get(entryKey(chat, operation, blob)) ?? null;
  node.put = (chat, operation, bytes) => {
    const id = sha256(bytes);
    bytesById.set(id, Uint8Array.from(bytes));
    refOf(chat, operation).add(id);
    return id;
  };
  node.has = (chat, operation, id) => refOf(chat, operation).has(id);
  node.held = (chat, operation) => [...refOf(chat, operation)];
  node.bytes = (id) => bytesById.get(id);
  node.count = () => bytesById.size;
  node.putFile = async (chat, bytes, media = {}) => {
    const { name = 'f', mime = 'image/png' } = media;
    const operation = lib.ids.randomId();
    const chunkSize = lib.manifests.chunkSizeOf(bytes.length);
    const chunks = [];
    for (let at = 0; at < bytes.length; at += chunkSize) {
      const plaintext = bytes.subarray(at, at + chunkSize);
      const index = chunks.length;
      const args = { fileKey: null, index, plaintext };
      const sealed = await lib.chunks.sealChunk(args);
      node.put(chat, operation, sealed.bytes);
      chunks.push({ id: sealed.id, plain: sealed.plain });
    }
    const { length } = bytes;
    const manifest = lib.manifests.createManifest({ length, chunks });
    const sealed = await lib.manifests.sealManifest({
      fileKey: null,
      manifest,
    });
    const blob = node.put(
      chat,
      operation,
      new TextEncoder().encode(sealed.text),
    );
    node.name(chat, operation, { blob, key: '' });
    return { chat, operation, blob, name, mime, size: length };
  };
  node.blobsFor = () => {
    const check = async (step, chat, id, onWait) => {
      if (!node.online) throw coded('sync/offline', { away: true });
      await node.fault?.(step, chat, id, onWait);
    };
    return {
      available: () => node.online,
      putBytes: async (chat, operation, id, bytes) => {
        node.writes.push({ chat, operation, id });
        await check('put', chat, id);
        if (sha256(bytes) !== id) throw coded('protected/record');
        refOf(chat, operation).add(id);
        if (bytesById.has(id)) {
          node.duplicates.push({ chat, id });
          return 'duplicate';
        }
        bytesById.set(id, Uint8Array.from(bytes));
        node.stored.push({ chat, id, size: bytes.length });
        return 'stored';
      },
      copy: async (chat, operation, from, ids) => {
        await check('copy', chat, ids[0]);
        const isHeld = ids.every((id) =>
          node.has(from.chat, from.operation, id),
        );
        if (!isHeld) throw coded('protected/missing');
        for (const id of ids) refOf(chat, operation).add(id);
        node.copies.push({ chat, operation, from, ids });
        return true;
      },
      get: async (chat, id, options = {}) => {
        await check('get', chat, id, options.onWait);
        const { operation = '' } = options;
        node.reads.push({ chat, id, operation });
        if (!node.has(chat, operation, id)) return null;
        const bytes = bytesById.get(id).slice();
        return node.tamper ? node.tamper(id, bytes) : bytes;
      },
      collect: async () => {},
    };
  };
  return node;
};

const createMesh = () => {
  const served = new Map();
  const mesh = {
    asked: [],
    allow: async () => true,
    link: (device, blobs) => served.set(device, blobs),
    unlink: (device) => served.delete(device),
    devices: () => [...served.keys()],
    peers: () =>
      [...served].map(([device, blobs]) => ({
        get: async (route, id) => {
          mesh.asked.push({ device, ...route, id });
          const isAllowed = await mesh.allow(device, route);
          const isHeld = isAllowed ? await blobs.has(route, id) : false;
          return isHeld ? blobs.read(route, id) : null;
        },
      })),
  };
  return mesh;
};

const lastingFiles = (lib) => ({
  ...lib.gs.createMemoryFiles(),
  close: async () => {},
});

const createDevice = async (lib, options = {}) => {
  const { node = null, mesh = null } = options;
  const files = options.files ?? lib.gs.createMemoryFiles();
  const clock = options.clock ?? { time: Date.now() };
  const userId = options.userId ?? USER;
  const deviceId = options.deviceId ?? DEVICE;
  const storage = await productStorage({ files });
  const events = [];
  const reports = [];
  const asked = [];
  const account = async () => ({ userId, deviceId });
  const known = options.keyOf ?? node?.keyOf ?? (async () => null);
  const keyOf = async (chat, operation, blob) => {
    asked.push({ chat, operation, blob });
    return known(chat, operation, blob);
  };
  const service = lib.service.createFileService({
    storage,
    account,
    keyOf,
    isStored: options.isStored,
    nodeBlobs: node?.blobsFor() ?? null,
    peers: mesh ? mesh.peers : undefined,
    broadcast: (name, data) => events.push({ name, data }),
    report: (error) => reports.push(error),
    now: () => clock.time,
  });
  const close = () => storage.close();
  const device = { storage, files, clock, service, events, reports, asked };
  return { ...device, node, close };
};

const holdBytes = async (device, chat, bytes, meta = {}) => {
  const size = bytes.length;
  const { local } = await device.service.hold({ chat, size }, sourceOf(bytes));
  const name = meta.name ?? 'file.bin';
  const mime = meta.mime ?? 'application/octet-stream';
  return { local, name, mime, size, ...meta };
};

const routeOf = (chat, item, operation) => ({
  chat,
  operation,
  blob: item.blob,
  name: item.name,
  mime: item.mime,
  size: item.size,
});

const post = async (lib, device, chat, files) => {
  const opId = lib.ids.randomId();
  await device.service.claim(chat, opId, files);
  const sealed = await device.service.seal(chat, opId, files);
  const staged = await device.service.stage(chat, opId);
  for (const item of sealed.files) device.node?.name(chat, opId, item);
  const [item] = sealed.files;
  const route = routeOf(chat, item, opId);
  return { opId, sealed, staged, item, route };
};

const send = async (lib, device, chat, bytes, meta = {}) => {
  const file = await holdBytes(device, chat, bytes, meta);
  const sent = await post(lib, device, chat, [file]);
  return { file, ...sent };
};

const readAll = (device, route, length) =>
  collect(device.service.range(route, 0, length));

module.exports = {
  USER,
  DEVICE,
  PEER,
  LINKED,
  OPEN,
  OTHER,
  DIRECT,
  GROUP,
  PERSONAL,
  MIB,
  load,
  sha256,
  bytesOf,
  sourceOf,
  collect,
  coded,
  until,
  createNode,
  createMesh,
  lastingFiles,
  createDevice,
  holdBytes,
  post,
  send,
  routeOf,
  readAll,
};
