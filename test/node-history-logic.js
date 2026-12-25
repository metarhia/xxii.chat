'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { randomUUID, webcrypto } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const gs = require('globalstorage');
const { sign, generateKeys } = require('globalstorage/lib/crypto.js');
const build = require('./fixtures/multi-device/account-build.js');
const { defer, temporary } = require('./harness.js');

const STATIC = '../application/static/';
const LOG = 'chat-entry';
const CHAT = 'chat:open:generalChatScopeAbcdeA';
const FIVE = 300000;
const HOUR = 3600000;
const DAY = 86400000;
const T0 = Date.UTC(2026, 0, 1);
const DOMAIN = 'gs:period:2';
const NODE_SCHEMA = { entities: { [LOG]: { strategy: 'log' } } };

const load = async () => ({
  history: await import(`${STATIC}node-history.js`),
  entry: await import(`${STATIC}chat-entry.js`),
  schema: await import(`${STATIC}storage-schema.js`),
});

const coded = (code) => Object.assign(new Error(code), { code });

const library = {
  comparePeriodRecords: gs.comparePeriodRecords,
  compareRecordReference: gs.compareRecordReference,
  verifyEntryProof: gs.verifyEntryProof,
  verifyNodeKeys: gs.verifyNodeKeys,
  periodHash: gs.periodHash,
  endorseNodeKey: gs.endorseNodeKey,
  signRestart: gs.signRestart,
};

const manualTimers = () => {
  const tasks = new Map();
  let id = 0;
  const set = (task, ms) => {
    tasks.set(++id, { task, ms });
    return id;
  };
  const clear = (key) => void tasks.delete(key);
  return { set, clear, size: () => tasks.size };
};

const resign = async (node, record, change) => {
  const { privateKey } = await node.storage.keys.load('periods', {
    version: record.signerVersion,
  });
  const body = { ...record, ...change };
  delete body.signature;
  const signature = await sign(privateKey, DOMAIN, await gs.periodHash(body));
  return { ...body, signature };
};

// `elapsed` moves with the clock unless a test makes the clock jump; a
// node on disk keeps its key store, one in memory starts a new one
const openStorage = async (node) => {
  const { name, clock, where } = node;
  const unlockKey = node.unlockKey ?? (await generateKeys('data')).secretKey;
  const kept = where === null ? { memory: true } : { path: where };
  const storage = await gs.open({
    ...kept,
    schema: NODE_SCHEMA,
    unlockKey,
    now: () => clock.time,
    elapsed: () => clock.elapsed,
    periods: {
      node: name,
      signer: { keyId: 'periods' },
      admin: () => node.admins,
    },
  });
  if (where !== null) node.unlockKey = unlockKey;
  await storage.keys.loadOrCreate('periods', 'sign');
  await storage.periods.advance();
  return storage;
};

const createNode = async (address, name = randomUUID(), where = null) => {
  const clock = { time: T0, elapsed: T0 };
  const events = new EventEmitter();
  const calls = [];
  const confirmations = [];
  const edit = {};
  const node = { address, name, clock, calls, edit, events, where };
  node.admins = [];
  node.unlockKey = null;
  node.storage = await openStorage(node);
  const chain = () => node.storage.periods;
  const pass = (kind, value) => (edit[kind] ? edit[kind](value) : value);
  const api = {
    async state() {
      const { node: own, held, period, closed } = chain().state();
      return { node: own, held, period, closed };
    },
    async path({ from, to } = {}) {
      if (from === undefined) {
        const head = await chain().head();
        return { records: await pass('head', head === null ? [] : [head]) };
      }
      const records = await chain()
        .path(from, to)
        .catch((error) => {
          if (error?.code === 'ENOTFOUND') throw coded('periods/unknown');
          throw error;
        });
      return { records: await pass('path', records) };
    },
    async prove({ chat, seq }) {
      const log = node.storage.entryLog(LOG, chat);
      const proof = await log.prove(seq).catch((error) => {
        if (error?.code === 'ENOTFOUND') return null;
        throw error;
      });
      if (proof === null) throw coded('periods/open');
      return { proof: pass('proof', proof) };
    },
    async key() {
      const history = await chain().keyHistory();
      return pass('key', history ?? { node: name, versions: [] });
    },
    async subscribe() {
      return true;
    },
    async clock() {
      return { ...chain().state(), stoppedEnd: node.stoppedEnd ?? 0 };
    },
    async restarts() {
      return { restarts: await chain().restarts() };
    },
    async notice({ record }) {
      const stopped = await chain().notice(record);
      if (stopped) node.stoppedEnd ??= record.end;
      return stopped;
    },
    async endorse({ version, signature }) {
      await chain().endorse(version, signature);
      return true;
    },
    async restart({ restart }) {
      await chain().restart(restart);
      node.stoppedEnd = null;
      return true;
    },
    async confirm({ time }) {
      const from = chain().state().trusted;
      const state = await chain().confirm({ time });
      const at = clock.time;
      confirmations.push({ userId: 'admin', deviceId: 'd', at, from, to: at });
      return state;
    },
    async confirmations() {
      return { items: [...confirmations].reverse(), next: 0 };
    },
    async check() {
      return { current: null, last: null };
    },
    on: (kind, listener) => events.on(kind, listener),
  };
  const counted = {};
  for (const [method, call] of Object.entries(api)) {
    counted[method] = (...args) => {
      calls.push(method);
      return call(...args);
    };
  }
  node.server = {
    active: true,
    load: async () => {},
    api: { periods: counted },
  };
  node.log = (chat = CHAT) => node.storage.entryLog(LOG, chat);
  node.add = async (operation, content = 'x', chat = CHAT) => {
    const result = await node.log(chat).append({ operation, content });
    return result.entries[0];
  };
  node.advance = async (time) => {
    clock.elapsed += time - clock.time;
    clock.time = time;
    const records = await chain().advance();
    if (records.length > 0) events.emit('closed', { records });
    return records;
  };
  node.jump = (time) => {
    clock.time = time;
  };
  node.head = () => chain().head();
  node.records = async () => {
    const head = await chain().head();
    return head === null ? [] : (await chain().path(1)).toReversed();
  };
  node.reopen = async () => {
    node.storage = await openStorage(node);
  };
  return node;
};

const createDevice = async (m, first, lib = library, admin = null) => {
  const schema = m.schema.productSchema;
  const storage = await gs.open({ memory: true, schema });
  const events = [];
  const reported = [];
  const found = [];
  const timers = manualTimers();
  const clock = { time: T0 };
  const device = { storage, events, reported, found, timers, clock };
  device.node = first;
  device.connection = () => {
    const { node } = device;
    if (node === null) return null;
    return { client: node.server, address: node.address, name: node.name };
  };
  device.serviceOn = (store) =>
    m.history.createNodeHistory({
      storage: store,
      connection: device.connection,
      localAuthor: (chat, id) => id !== device.foreign,
      recover: (...args) => device.recover?.(...args),
      library: lib,
      broadcast: (name, data) => events.push({ name, data }),
      finding: (view) => found.push(view),
      report: (error) => reported.push(error),
      now: () => device.clock.time,
      signKey: async () => admin,
      timers,
    });
  device.service = device.serviceOn(storage);
  device.copy = async (node, chat = CHAT) => {
    const page = await node.log(chat).read({ limit: 100 });
    const copy = storage.entryCopy(LOG, chat, node.name);
    await copy.store(page, { erasures: true });
  };
  device.findings = () => device.service.api.findings();
  device.close = async () => {
    device.service.close();
    await storage.close();
  };
  return device;
};

const kinds = (findings) => findings.map((item) => item.kind).sort();

const setup = async (t, address = 'wss://one.example') => {
  const m = await load();
  const node = await createNode(address);
  const device = await createDevice(m, node);
  t.after(async () => {
    await device.close();
    await node.storage.close();
  });
  return { m, node, device };
};

const fiveMinutes = async (node, count, from = T0) => {
  for (let i = 1; i <= count; i++) {
    await node.add(`op-${from}-${i}`);
    await node.advance(from + i * FIVE);
  }
};

const quietly = async (node, time) => {
  node.clock.elapsed += time - node.clock.time;
  node.clock.time = time;
  await node.storage.periods.advance();
};

const calls = (node, name) => node.calls.filter((item) => item === name);

const replacing = (forged) => (list) =>
  list.map((record) => (record.seq === forged.seq ? forged : record));

test('a node that only extends its history gives no finding', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 2);
  await device.service.connected();
  const head = await node.head();
  const first = await device.service.api.overview();
  assert.equal(first.node, node.address);
  assert.equal(first.name, node.name);
  assert.equal(first.connected, true);
  assert.equal(first.record, head.seq);
  assert.equal(first.closed, head.start);
  assert.equal(first.end, head.end);
  assert.ok(node.calls.includes('subscribe'));
  await fiveMinutes(node, 1, T0 + 2 * FIVE);
  await device.service.refresh();
  const next = await device.service.api.overview();
  assert.equal(next.record, head.seq + 1);
  assert.deepEqual(next.findings, []);
  assert.deepEqual(device.reported, []);
  const changed = device.events.filter((e) => e.name === 'nodehistory/changed');
  assert.ok(changed.length >= 2);
});

test('the newest record is named for signed entries', async (t) => {
  const { node, device } = await setup(t);
  assert.equal(await device.service.newest(), null);
  await fiveMinutes(node, 2);
  await device.service.connected();
  const head = await node.head();
  const named = await device.service.newest();
  assert.deepEqual(named, { seq: head.seq, hash: await gs.periodHash(head) });
  device.node = null;
  assert.deepEqual(await device.service.newest(), named);
});

test('a node without records is checked later', async (t) => {
  const { device } = await setup(t);
  await device.service.connected();
  const view = await device.service.api.overview();
  assert.equal(view.record, 0);
  assert.equal(view.closed, -1);
  assert.ok(view.checked > 0);
  assert.deepEqual(view.findings, []);
});

test('the closed event starts a comparison', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  const before = calls(node, 'path').length;
  await fiveMinutes(node, 1, T0 + FIVE);
  await device.service.refresh();
  assert.ok(calls(node, 'path').length > before);
  assert.equal((await device.service.api.overview()).record, 2);
});

test('a changed record is a conflict and the kept one stays', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 3);
  await device.service.connected();
  const head = await node.head();
  const forged = await resign(node, head, { root: '0'.repeat(64) });
  node.edit.head = replacing(forged);
  await device.service.refresh();
  const findings = await device.findings();
  assert.deepEqual(kinds(findings), ['conflict']);
  assert.equal(findings[0].record, head.seq);
  assert.equal(findings[0].start, head.start);
  assert.equal(findings[0].noticed, false);
  assert.deepEqual(device.found, findings);
  const events = device.events.filter((e) => e.name === 'nodehistory/finding');
  assert.equal(events.length, 1);
  await device.service.refresh();
  assert.equal((await device.findings()).length, 1);
  assert.equal((await device.service.api.overview()).record, head.seq);
  delete node.edit.head;
  await device.service.refresh();
  assert.equal((await device.findings()).length, 1);
});

test('a history cut off at the end is a rollback', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 3);
  await device.service.connected();
  const [, second] = await node.records();
  node.edit.head = () => [second];
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'rollback');
  node.edit.head = () => [];
  await device.service.refresh();
  const reasons = (await device.findings()).map((item) => item.reason);
  assert.ok(reasons.includes('No records'));
});

test('a wrong signature is a finding', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 2);
  await device.service.connected();
  await fiveMinutes(node, 1, T0 + 2 * FIVE);
  const flip = (record) => {
    const flipped = record.signature.startsWith('A') ? 'B' : 'A';
    return { ...record, signature: flipped + record.signature.slice(1) };
  };
  node.edit.path = (list) =>
    list.map((record, i) => (i === 0 ? flip(record) : record));
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'signature');
  assert.equal(finding.reason, 'Bad signature');
  assert.equal((await device.service.api.overview()).record, 2);
});

test('a finding is noticed once', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 2);
  await device.service.connected();
  const [first] = await node.records();
  node.edit.head = () => [first];
  await device.service.refresh();
  const [finding] = await device.findings();
  const { noticed } = device.service.api;
  assert.equal(await noticed({ id: finding.id }), true);
  assert.equal(await noticed({ id: finding.id }), false);
  assert.equal((await device.findings())[0].noticed, true);
  await assert.rejects(noticed({ id: 'x' }), { code: 'periods/invalid' });
});

test('a held clock is shown and confirmed', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.add('after a jump');
  node.jump(T0 + 3 * DAY);
  device.clock.time = T0 + 3 * DAY;
  const held = await device.service.api.clock();
  assert.equal(held.held, true);
  assert.equal(held.clock, T0 + 3 * DAY);
  assert.ok(held.trusted < held.clock);
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  const confirmed = await device.service.api.confirm();
  assert.equal(confirmed.held, false);
  const { items } = await device.service.api.confirmations({});
  assert.equal(items.length, 1);
  assert.equal(items[0].to, T0 + 3 * DAY);
  await node.advance(T0 + 3 * DAY + FIVE);
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  const { confirmations } = device.service.api;
  assert.throws(() => confirmations({ before: -1 }), {
    code: 'periods/invalid',
  });
  device.node = null;
  await assert.rejects(device.service.api.clock(), { code: 'sync/offline' });
});

test('two nodes keep two chains', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 3);
  await device.service.connected();
  const other = await createNode('wss://two.example');
  t.after(() => other.storage.close());
  await fiveMinutes(other, 1);
  device.node = other;
  await device.service.connected();
  assert.deepEqual(await device.findings(), []);
  const second = await device.service.api.overview();
  assert.equal(second.node, other.address);
  assert.equal(second.record, 1);
  device.node = node;
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  assert.equal((await device.service.api.overview()).record, 3);
  device.node = null;
  const last = await device.service.api.overview();
  assert.equal(last.node, node.address);
  assert.equal(last.connected, false);
});

test('another storage waits for the person and settles nothing', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 3);
  await device.service.connected();
  const [, second] = await node.records();
  node.edit.head = () => [second];
  await device.service.refresh();
  const renewed = await createNode(node.address);
  t.after(() => renewed.storage.close());
  await fiveMinutes(renewed, 1);
  device.node = renewed;
  await device.service.refresh();
  await device.service.refresh();
  const findings = await device.findings();
  assert.deepEqual(kinds(findings), ['rollback', 'storage']);
  assert.ok(findings.every((item) => item.settled === 0));
  const storage = findings.find((item) => item.kind === 'storage');
  assert.equal(storage.reason, 'The node runs a new storage');
  const view = await device.service.api.overview();
  assert.equal(view.name, node.name);
  assert.equal(view.record, 3);
  assert.equal(await device.service.newest(), null);
  device.clock.time = T0 + DAY;
  const trusted = await device.service.api.trust({ node: node.address });
  assert.equal(trusted.record, 1);
  const settled = await device.findings();
  assert.ok(settled.every((item) => item.settled === T0 + DAY));
  const after = await device.service.api.overview();
  assert.equal(after.name, renewed.name);
  assert.equal(after.record, 1);
});

test('a seen version survives a change of storage', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  const first = await node.head();
  await node.storage.keys.rotate('periods');
  await fiveMinutes(node, 1, T0 + FIVE);
  node.edit.head = () => [first];
  await device.service.connected();
  assert.equal((await device.service.api.overview()).record, 0);
  const renewed = await createNode(node.address);
  t.after(() => renewed.storage.close());
  await fiveMinutes(renewed, 1);
  device.node = renewed;
  await device.service.connected();
  assert.deepEqual(kinds(await device.findings()), ['replaced', 'storage']);
  assert.equal((await device.service.api.overview()).name, node.name);
});

test('a storage without a signed history goes on with another', async (t) => {
  const { node, device } = await setup(t);
  await device.service.connected();
  assert.equal((await device.service.api.overview()).record, 0);
  const renewed = await createNode(node.address);
  t.after(() => renewed.storage.close());
  await fiveMinutes(renewed, 1);
  device.node = renewed;
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  const view = await device.service.api.overview();
  assert.equal(view.name, renewed.name);
  assert.equal(view.record, 1);
});

test('a key history of another storage is a finding', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  node.edit.key = (history) => ({ ...history, node: randomUUID() });
  await device.service.connected();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'node');
  assert.equal(finding.reason, 'Record of another node');
});

test('another key under the kept version is a finding', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 2);
  await device.service.connected();
  await node.storage.close();
  await node.reopen();
  await fiveMinutes(node, 1, T0 + 2 * FIVE);
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'key');
  assert.equal(finding.reason, 'Another key under the trusted version');
  assert.equal((await device.service.api.overview()).record, 2);
});

test('a rotated key is followed when the old one endorses it', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.storage.keys.rotate('periods');
  await fiveMinutes(node, 1, T0 + FIVE);
  assert.equal((await node.head()).signerVersion, 2);
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  assert.equal((await device.service.api.overview()).record, 2);
});

test('a seen version survives a failed path until trust', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  const first = await node.head();
  await node.storage.keys.rotate('periods');
  await node.add('later');
  await quietly(node, T0 + 2 * FIVE);
  node.edit.head = () => [first];
  await device.service.refresh();
  assert.deepEqual(kinds(await device.findings()), ['replaced']);
  device.service.close();
  device.service = device.serviceOn(device.storage);
  node.edit.key = (history) => ({
    ...history,
    versions: history.versions.slice(0, 1),
  });
  await device.service.connected();
  const findings = await device.findings();
  assert.deepEqual(kinds(findings), ['key', 'replaced']);
  const key = findings.find((item) => item.kind === 'key');
  assert.equal(key.reason, 'The history ends below version 2');
  await device.service.api.trust({ node: node.address });
  await device.service.refresh();
  assert.ok((await device.findings()).every((item) => item.settled > 0));
});

test('a long path is checked a page at a time across a rotation', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  device.service.close();
  await fiveMinutes(node, 9, T0 + FIVE);
  await node.storage.keys.rotate('periods');
  await fiveMinutes(node, 1, T0 + 10 * FIVE);
  device.service = device.serviceOn(device.storage);
  const pages = [];
  node.edit.path = (records) => {
    pages.push(records[0].seq);
    return records.slice(0, 2);
  };
  await device.service.connected();
  assert.equal((await device.service.api.overview()).record, 11);
  assert.deepEqual(pages, gs.entryPath(11, 1).slice(0, -1));
  assert.deepEqual(await device.findings(), []);
});

test('the path starts at the announced head', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.add('second');
  await quietly(node, T0 + 2 * FIVE);
  await node.add('third');
  await quietly(node, T0 + 3 * FIVE);
  node.edit.path = (records) => records.slice(1);
  await device.service.refresh();
  assert.equal((await device.service.api.overview()).record, 1);
});

test('a page cannot change the record that joins it', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.add('second');
  await quietly(node, T0 + 2 * FIVE);
  await node.add('third');
  await quietly(node, T0 + 3 * FIVE);
  node.edit.path = (records) => {
    if (records[0].seq === 3) return records.slice(0, 2);
    return [{ ...records[0], root: '0'.repeat(64) }, records[1]];
  };
  await device.service.refresh();
  assert.equal((await device.service.api.overview()).record, 1);
  assert.ok(calls(node, 'path').length >= 4);
});

test('a version nothing endorses is a finding', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.storage.keys.rotate('periods');
  await fiveMinutes(node, 1, T0 + FIVE);
  node.edit.key = (history) => ({
    ...history,
    versions: history.versions.map((item) =>
      item.version === 2 ? { ...item, endorsement: item.proof } : item,
    ),
  });
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'key');
});

test('an unknown key version asks for the history again', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.storage.keys.rotate('periods');
  await node.add('late');
  await quietly(node, T0 + 2 * FIVE);
  let isStale = true;
  node.edit.key = (history) => {
    if (!isStale) return history;
    isStale = false;
    return { ...history, versions: history.versions.slice(0, 1) };
  };
  const before = calls(node, 'key').length;
  await device.service.refresh();
  assert.equal(calls(node, 'key').length - before, 2);
  assert.deepEqual(await device.findings(), []);
  assert.equal((await device.service.api.overview()).record, 2);
});

test('a retry remembers the version just seen', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  for (let i = 2; i <= 3; i++) {
    await node.storage.keys.rotate('periods');
    await node.add(`version-${i}`);
    await quietly(node, T0 + i * FIVE);
  }
  let count = 2;
  node.edit.key = (history) => ({
    ...history,
    versions: history.versions.slice(0, count--),
  });
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding?.reason, 'The history ends below version 2');
});

test('an unknown version is reported after three passes', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.storage.keys.rotate('periods');
  node.edit.key = (history) => ({
    ...history,
    versions: history.versions.slice(0, 1),
  });
  await node.add('quiet');
  await quietly(node, T0 + 2 * FIVE);
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  assert.equal(device.timers.size(), 1);
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'unverifiable');
  assert.equal(finding.reason, 'Unknown key version');
});

test('a message is checked against the kept record', async (t) => {
  const { node, device } = await setup(t);
  const entry = await node.add('first');
  await node.advance(T0 + FIVE);
  await node.add('open');
  await device.copy(node);
  await device.service.connected();
  const head = await node.head();
  const { check } = device.service.api;
  const valid = await check({ chat: CHAT, seq: entry.seq });
  assert.equal(valid.result, 'valid');
  assert.equal(valid.proven, 'entry');
  assert.equal(valid.start, head.start);
  assert.equal(valid.end, head.end);
  assert.equal(valid.period, T0);
  const open = await check({ chat: CHAT, seq: entry.seq + 1 });
  assert.equal(open.result, 'open');
  const missing = await check({ chat: CHAT, seq: 9 });
  assert.equal(missing.result, 'missing');
  await assert.rejects(check({ chat: 'x', seq: 1 }), {
    code: 'periods/invalid',
  });
  device.node = null;
  const offline = await check({ chat: CHAT, seq: entry.seq });
  assert.equal(offline.result, 'offline');
  assert.deepEqual(await device.findings(), []);
});

test('a proof by a newer record is checked after a refresh', async (t) => {
  const { node, device } = await setup(t);
  const entry = await node.add('first');
  await node.advance(T0 + FIVE);
  await device.copy(node);
  await device.service.connected();
  await node.add('later');
  await quietly(node, T0 + 2 * FIVE);
  const before = calls(node, 'path').length;
  const result = await device.service.api.check({ chat: CHAT, seq: 1 });
  assert.ok(calls(node, 'path').length > before);
  assert.equal(result.result, 'valid');
  assert.equal(result.start, (await node.head()).start);
  assert.equal(entry.seq, 1);
  assert.deepEqual(await device.findings(), []);
});

test('an old proof reaches a device away during a rotation', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  const entry = await node.add('before the change');
  await quietly(node, T0 + 2 * FIVE);
  const proof = await node.log().prove(entry.seq);
  assert.equal(proof.record.signerVersion, 1);
  await device.copy(node);
  device.service.close();
  await node.storage.keys.rotate('periods');
  await fiveMinutes(node, 8, T0 + 2 * FIVE);
  device.service = device.serviceOn(device.storage);
  node.edit.proof = () => proof;
  node.edit.path = (records) => records.slice(0, 2);
  const check = () => device.service.api.check({ chat: CHAT, seq: entry.seq });
  const result = await check();
  assert.equal(result.result, 'valid', result.reason);
  assert.equal(result.proven, 'entry');
  assert.equal(result.start, proof.record.start);
  assert.equal((await device.service.api.overview()).record, 10);
  assert.deepEqual(await device.findings(), []);
  node.edit.path = (records) => records.slice(0, -1);
  assert.notEqual((await check()).result, 'valid');
});

test('a proof that fails is a finding', async (t) => {
  const { node, device } = await setup(t);
  const entry = await node.add('first');
  await node.add('second');
  await node.advance(T0 + FIVE);
  await device.copy(node);
  await device.service.connected();
  node.edit.proof = (proof) => ({ ...proof, index: proof.index + 1 });
  const { check } = device.service.api;
  const result = await check({ chat: CHAT, seq: entry.seq });
  assert.equal(result.result, 'invalid');
  assert.ok(result.reason !== '');
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'proof');
  assert.equal(finding.chat, CHAT);
  assert.equal(finding.seq, entry.seq);
  const scope = 'chat:open:otherChatScopeAbcdefgA';
  node.edit.proof = (proof) => ({ ...proof, scope });
  const other = await check({ chat: CHAT, seq: entry.seq });
  assert.equal(other.reason, 'Proof of another list');
});

test('a proof by a record the device did not keep is noticed', async (t) => {
  const { node, device } = await setup(t);
  const entry = await node.add('first');
  await node.advance(T0 + FIVE);
  await device.copy(node);
  await device.service.connected();
  const fork = await createNode(node.address, node.name);
  t.after(() => fork.storage.close());
  const forked = await fork.add('first');
  await fork.advance(T0 + FIVE);
  const shown = await fork.server.api.periods.prove({
    chat: CHAT,
    seq: forked.seq,
  });
  node.edit.proof = () => shown.proof;
  const result = await device.service.api.check({
    chat: CHAT,
    seq: entry.seq,
  });
  assert.equal(result.result, 'invalid');
  assert.equal(
    result.reason,
    'The proof names another record under a kept seq',
  );
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'proof');
});

test('an opened chat is checked at most once a day', async (t) => {
  const { m, node, device } = await setup(t);
  await node.add('first');
  await node.advance(T0 + FIVE);
  await node.add('open');
  await device.copy(node);
  await device.service.connected();
  const proved = () => calls(node, 'prove').length;
  await device.service.opened(CHAT);
  assert.equal(proved(), 1);
  await device.service.opened(CHAT);
  assert.equal(proved(), 1);
  const restarted = m.history.createNodeHistory({
    storage: device.storage,
    connection: device.connection,
    library,
    broadcast: () => {},
    now: () => device.clock.time,
  });
  await restarted.opened(CHAT);
  restarted.close();
  assert.equal(proved(), 1);
  device.clock.time = T0 + DAY + 1;
  const scope = 'chat:open:otherChatScopeAbcdefgA';
  node.edit.proof = (proof) => ({ ...proof, scope });
  await device.service.opened(CHAT);
  assert.equal(proved(), 2);
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'proof');
  assert.equal(device.service.opened('x'), null);
});

test('an entry names a record the device checks', async (t) => {
  const { m, node, device } = await setup(t);
  const lib = await build.load();
  const alice = await build.createUser(lib, 'alice');
  const write = async (record) => {
    const { text, opId } = await m.entry.createListEntry({
      userId: alice.userId,
      deviceId: alice.devices.a.deviceId,
      signPrivate: alice.devices.a.keys.signPrivate,
      scope: CHAT,
      type: 'message',
      body: { content: 'named', nick: 'Alice', timestamp: 1 },
      record,
    });
    return node.add(opId, { op: text, shown: 1 });
  };
  await node.add('first');
  await node.advance(T0 + FIVE);
  const first = await node.head();
  const reference = { seq: first.seq, hash: await gs.periodHash(first) };
  await write(reference);
  await node.advance(T0 + 2 * FIVE);
  await device.copy(node);
  await device.service.connected();
  const before = calls(node, 'path').length;
  await device.service.opened(CHAT);
  assert.deepEqual(await device.findings(), []);
  assert.equal(calls(node, 'path').length - before, 1);

  device.clock.time = T0 + DAY + 1;
  await write({ seq: first.seq, hash: '0'.repeat(64) });
  await node.advance(T0 + 3 * FIVE);
  await device.copy(node);
  await device.service.refresh();
  device.foreign = alice.userId;
  await device.service.opened(CHAT);
  assert.deepEqual(await device.findings(), []);
  device.foreign = '';
  device.clock.time += DAY + 1;
  const proof = await node.log().prove(3);
  node.edit.proof = () => proof;
  await node.storage.keys.rotate('periods');
  for (let i = 4; i <= 10; i++) {
    await node.add(`later-${i}`);
    await quietly(node, T0 + i * FIVE);
  }
  const pages = [];
  node.edit.path = (records) => {
    pages.push(records[0].seq);
    return records.slice(0, 2);
  };
  await device.service.opened(CHAT);
  assert.ok(pages.includes(10));
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'reference');
  assert.equal(finding.record, first.seq);
  assert.equal(finding.chat, CHAT);
  assert.deepEqual(device.found, [finding]);
});

test('a closed service stops writing', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  device.service.close();
  await device.service.connected();
  assert.equal(node.calls.length, 0);
  assert.equal((await device.service.api.overview()).record, 0);
});

test('trusting the history again starts a new chain', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 3);
  await device.service.connected();
  const { trust } = device.service.api;
  await node.storage.close();
  await node.reopen();
  await node.add('after the restore');
  await quietly(node, T0 + 5 * FIVE);
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'key');
  assert.equal(finding.settled, 0);
  device.node = null;
  await assert.rejects(trust({ node: node.address }), { code: 'sync/offline' });
  device.node = node;
  await assert.rejects(trust({ node: 'wss://other' }), {
    code: 'periods/invalid',
  });
  device.clock.time = T0 + DAY;
  const trusted = await trust({ node: node.address });
  assert.equal(trusted.trustedAt, T0 + DAY);
  assert.equal(trusted.record, 1);
  const [settled] = await device.findings();
  assert.equal(settled.id, finding.id);
  assert.equal(settled.settled, T0 + DAY);
  const view = await device.service.api.overview();
  assert.equal(view.trustedAt, T0 + DAY);
  assert.equal(view.record, 1);
  await fiveMinutes(node, 1, T0 + 5 * FIVE);
  await device.service.refresh();
  assert.equal((await device.findings()).length, 1);
  const [first] = await node.records();
  node.edit.head = () => [first];
  await device.service.refresh();
  const findings = await device.findings();
  assert.deepEqual(kinds(findings), ['key', 'rollback']);
});

test('a node that cannot be checked is not trusted again', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 2);
  await device.service.connected();
  node.edit.head = (list) =>
    list.map((record) => ({ ...record, signature: record.signature.slice(1) }));
  await assert.rejects(device.service.api.trust({ node: node.address }), {
    code: 'periods/unverifiable',
  });
  assert.equal((await device.service.api.overview()).trustedAt, 0);
});

const brokenBy = async (t, change) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 2);
  await device.service.connected();
  await node.add('unseen');
  await quietly(node, T0 + 3 * FIVE);
  node.edit.path = replacing(await change(node, await node.head()));
  await device.service.refresh();
  const findings = await device.findings();
  return findings.map((item) => `${item.kind}: ${item.reason}`);
};

test('a record outside its chain is a finding at once', async (t) => {
  const other = await brokenBy(t, (node, head) =>
    resign(node, head, { node: randomUUID() }),
  );
  assert.deepEqual(other, ['node: Record of another node']);
  const unlinked = await brokenBy(t, (node, head) =>
    resign(node, head, { prev: '0'.repeat(64) }),
  );
  assert.equal(unlinked.length, 1);
  assert.match(unlinked[0], /^previous: /);
});

test('a record of a replaced key version is a finding at once', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.storage.keys.rotate('periods');
  await node.add('unseen');
  await quietly(node, T0 + 2 * FIVE);
  const late = await node.head();
  assert.equal(late.signerVersion, 2);
  const old = await resign(node, { ...late, signerVersion: 1 }, {});
  node.edit.path = replacing(old);
  const before = calls(node, 'key').length;
  await device.service.refresh();
  assert.equal(calls(node, 'key').length - before, 1);
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'replaced');
  assert.equal(finding.reason, 'Key version does not sign this record');
});

test('the newest endorsed key version is trusted after a pass', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  await node.storage.keys.rotate('periods');
  await fiveMinutes(node, 1, T0 + FIVE);
  await device.service.refresh();
  assert.deepEqual(await device.findings(), []);
  node.edit.key = (history) => ({
    ...history,
    versions: history.versions.slice(0, 1),
  });
  await device.service.refresh();
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'key');
  assert.equal(finding.reason, 'The history ends below version 2');
});

test('content proves a message, the place a deleted one', async (t) => {
  const { node, device } = await setup(t);
  const kept = await node.add('kept');
  const gone = await node.add('gone');
  const mark = await node.add('mark');
  await node.advance(T0 + FIVE);
  await device.copy(node);
  await device.service.connected();
  const { check } = device.service.api;
  const shown = await check({ chat: CHAT, seq: kept.seq });
  assert.equal(shown.result, 'valid');
  assert.equal(shown.proven, 'entry');
  assert.equal(await node.log().erase(gone.seq, { mark: mark.seq }), 'marked');
  await node.add('later');
  await node.advance(T0 + 2 * FIVE);
  await node.add('after the hour');
  await node.advance(T0 + HOUR + 3 * FIVE);
  const page = await node.log().read({ limit: 100 });
  assert.equal(page.entries[gone.seq - 1].erased, true);
  await device.copy(node);
  await device.service.refresh();
  const deleted = await check({ chat: CHAT, seq: gone.seq });
  assert.equal(deleted.result, 'valid');
  assert.equal(deleted.proven, 'link');
  assert.deepEqual(await device.findings(), []);
});

test('a proof of the place only does not prove what is shown', async (t) => {
  const m = await load();
  const node = await createNode('wss://one.example');
  const placeOnly = {
    ...library,
    verifyEntryProof: (proof, options) => {
      const { salt, content, erased, ...link } = options.entry;
      assert.ok(salt && content !== null && erased === false);
      return gs.verifyEntryProof(proof, { ...options, entry: link });
    },
  };
  const device = await createDevice(m, node, placeOnly);
  t.after(async () => {
    await device.close();
    await node.storage.close();
  });
  const entry = await node.add('shown');
  await node.advance(T0 + FIVE);
  await device.copy(node);
  await device.service.connected();
  const result = await device.service.api.check({ chat: CHAT, seq: entry.seq });
  assert.equal(result.result, 'invalid');
  assert.equal(result.reason, 'The proof does not cover the message');
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'proof');
});

// An administrator's device key, as the worker gives it
const adminKey = async () => {
  const pair = await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ]);
  const raw = await webcrypto.subtle.exportKey('raw', pair.publicKey);
  const publicKey = Buffer.from(raw).toString('base64url');
  return { privateKey: pair.privateKey, publicKey };
};

test('a restored node hears of the record it lost and waits', async (t) => {
  const m = await load();
  const dir = temporary(t, 'xxii-restore-');
  const live = path.join(dir, 'live');
  const backup = path.join(dir, 'backup');
  const node = await createNode('wss://one.example', randomUUID(), live);
  defer(t, () => node.storage.close());
  const admin = await adminKey();
  node.admins = [{ ed25519: admin.publicKey }];
  const device = await createDevice(m, node, library, admin);
  defer(t, () => device.close());
  await fiveMinutes(node, 2);
  assert.deepEqual(await device.service.api.endorse(), { signed: 1 });
  assert.deepEqual(await device.service.api.endorse(), { signed: 0 });
  await node.storage.close();
  await fs.cp(live, backup, { recursive: true });
  await node.reopen();
  await fiveMinutes(node, 1, T0 + 2 * FIVE);
  await device.service.connected();
  const lost = await node.head();
  assert.equal(lost.seq, 3);

  await node.storage.close();
  await fs.rm(live, { recursive: true });
  await fs.cp(backup, live, { recursive: true });
  await node.reopen();
  assert.equal((await node.head()).seq, 2);
  await device.service.refresh();
  await device.service.refresh();
  assert.deepEqual(calls(node, 'notice'), ['notice']);
  const [finding] = await device.findings();
  assert.equal(finding.kind, 'rollback');
  await node.add('while stopped');
  assert.deepEqual(await node.advance(T0 + 5 * FIVE), []);

  device.clock.time = T0;
  const { restart } = device.service.api;
  assert.deepEqual(await restart({ reason: 'Restored from a copy' }), {
    seq: 2,
  });
  const [kept] = await node.storage.periods.restarts();
  assert.equal(kept.seq, 2);
  assert.equal(kept.reason, 'Restored from a copy');
  assert.equal(kept.at, lost.end);
  await restart({ reason: 'Another restart' });
  const last = (await node.storage.periods.restarts()).at(-1);
  assert.equal(last.at, lost.end + 1);
  const records = await node.advance(T0 + 6 * FIVE);
  assert.ok(records.length > 0);
  await restart({});
  const next = (await node.storage.periods.restarts()).at(-1);
  assert.equal(next.at, (await node.head()).end);
  await assert.rejects(restart({ reason: 'x'.repeat(1025) }), {
    code: 'periods/invalid',
  });
  await device.service.refresh();
  const after = await device.service.api.overview();
  assert.equal(after.record, lost.seq);
  assert.ok((await device.findings()).every((item) => item.settled === 0));
});

test('a device without an administrator key signs nothing', async (t) => {
  const { node, device } = await setup(t);
  await fiveMinutes(node, 1);
  await device.service.connected();
  const { endorse, restart } = device.service.api;
  await assert.rejects(endorse(), { code: 'auth/required' });
  await assert.rejects(restart({}), { code: 'auth/required' });
  device.node = null;
  await assert.rejects(endorse(), { code: 'sync/offline' });
});

test('only explicit trust resumes a comparison after restart', async (t) => {
  const { device, node } = await setup(t);
  await fiveMinutes(node, 3);
  const calls = [];
  device.recover = async (name, progress, save) => {
    assert.equal(name, node.name);
    calls.push(progress);
    if (calls.length > 1) return;
    await save({ before: 34 });
    throw Object.assign(new Error('offline'), { code: 'sync/offline' });
  };
  await device.service.connected();
  assert.deepEqual(calls, []);
  await device.service.api.trust({ node: node.address });
  assert.deepEqual(calls, [{}]);
  device.service.close();
  device.service = device.serviceOn(device.storage);
  node.edit.head = () => [];
  await device.service.connected();
  assert.deepEqual(calls, [{}]);
  delete node.edit.head;
  await device.service.refresh();
  await device.service.refresh();
  assert.deepEqual(calls, [{}, { before: 34 }]);
});

test('a covered entry is found behind large ones', async (t) => {
  const { node, device } = await setup(t);
  await node.add('covered');
  await node.advance(T0 + FIVE);
  const large = 'x'.repeat(250000);
  const copy = device.storage.entryCopy(LOG, CHAT, node.name);
  for (let i = 0; i < 20; i++) {
    const entry = await node.add(`large ${i}`, large);
    const { seq, hash, period } = entry;
    const page = await node.log().read({ limit: i === 0 ? 2 : 1 });
    const head = { seq, hash, period };
    await copy.store({ entries: page.entries, head });
  }
  await device.service.connected();
  await device.service.opened(CHAT);
  assert.equal(calls(node, 'prove').length, 1);
});
