'use strict';

const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const gs = require('globalstorage');
const { sign } = require('globalstorage/lib/crypto.js');

const { productSchema } = require('../application/static/storage-schema.js');
const { createKit } = require('./fixtures/multi-device/chats-kit.js');
const { appendOn, foundOn } = require('./fixtures/multi-device/node-client.js');
const { createClock } = require('./fixtures/node-clock.js');
const harness = require('./harness.js');
const { ORIGIN, startCallServer, stopServer } = harness;
const { connectAs, acceptAccount } = harness;

const LOG = 'chat-entry';
const DOMAIN = 'gs:period:2';
const BLOCK_SIZE = 16;
const BLOCKS_PER_FOLDER = 4096;
const PERIOD_MS = 5 * 60 * 1000;
const WAIT_MS = 60000;
const POLL_MS = 100;

const library = {
  comparePeriodRecords: gs.comparePeriodRecords,
  compareRecordReference: gs.compareRecordReference,
  verifyEntryProof: gs.verifyEntryProof,
  verifyNodeKeys: gs.verifyNodeKeys,
  periodHash: gs.periodHash,
};

const readConfig = (name) => {
  const file = path.join(__dirname, '..', 'application/config', name);
  return vm.runInNewContext(fsSync.readFileSync(file, 'utf8'));
};

const periods = readConfig('periods.js');

const until = async (probe, message) => {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const found = await probe();
    if (found) return found;
    await delay(POLL_MS);
  }
  throw new Error(message);
};

const connect = async (t, account) => {
  const client = await connectAs(ORIGIN, account);
  harness.defer(t, () => client.close());
  await client.load('periods', 'chats');
  return client;
};

// The newest record with another root, signed by the node's key
const forgeRecord = async (storage) => {
  const record = await storage.periods.head();
  const options = { version: record.signerVersion };
  const { privateKey } = await storage.keys.load(periods.keyId, options);
  const body = { ...record, root: 'e'.repeat(64) };
  delete body.signature;
  const hash = await gs.periodHash(body);
  const forged = { ...body, signature: await sign(privateKey, DOMAIN, hash) };
  return { record, forged };
};

// The newest record of the node exchanged for another under its seq while
// the node stops
const exchangeRecord = async (dataPath) => {
  const where = path.join(dataPath, 'globalstorage');
  const signer = { keyId: periods.keyId };
  const schema = productSchema;
  const storage = await gs.open({ path: where, schema, periods: { signer } });
  const { record, forged } = await forgeRecord(storage).finally(() =>
    storage.close(),
  );
  const folder = path.join(where, 'periods', 'records');
  const block = Math.floor((record.seq - 1) / BLOCK_SIZE);
  const shard = Math.floor(block / BLOCKS_PER_FOLDER);
  const file = path.join(folder, String(shard), `${block}.json`);
  const records = JSON.parse(await fs.readFile(file, 'utf8'));
  const at = (record.seq - 1) % BLOCK_SIZE;
  assert.deepEqual(records[at], record);
  records[at] = forged;
  await fs.writeFile(file, JSON.stringify(records));
  return forged;
};

const options = { timeout: 300000 };

test('A device notices a record the node exchanged', options, async (t) => {
  const dir = harness.temporary(t, 'xxii-history-');
  const dataPath = path.join(dir, 'data');
  const clock = await createClock(dir);
  const { createNodeHistory } =
    await import('../application/static/node-history.js');
  const kit = await createKit({});
  const writer = await kit.user('history-writer');
  const device = await gs.open({ memory: true, schema: productSchema });
  harness.defer(t, () => device.close());
  const link = { client: null, name: '' };
  const events = [];
  const reported = [];
  const service = createNodeHistory({
    storage: device,
    connection: () => {
      const { client, name } = link;
      return client && { client, address: ORIGIN, name };
    },
    library,
    broadcast: (name, data) => events.push({ name, data }),
    report: (error) => reported.push(error),
  });
  harness.defer(t, () => service.close());
  const start = () => startCallServer(t, clock.environment, dataPath);
  const server = await start();
  await acceptAccount(writer);
  link.client = await connect(t, writer);
  const { api } = link.client;
  const open = { mode: 'open' };
  const { scope: chat } = await foundOn(link.client, kit, writer, open);
  const body = { content: 'a signed period', nick: 'writer', timestamp: 1 };
  const fields = { scope: chat, type: 'message', body };
  const text = await kit.write(writer, 'a', fields);
  const [{ seq }] = await appendOn(link.client, chat, [text]);

  const state = await api.periods.state();
  link.name = state.node;
  await clock.to(state.period + PERIOD_MS + 2000);
  const closed = async () => {
    const now = await api.periods.state();
    return now.closed >= state.period;
  };
  await until(closed, `No record of ${state.period}`);

  const page = await api.chats.read({ chat, after: 0, limit: 128 });
  const copy = device.entryCopy(LOG, chat, link.name);
  await copy.store({ entries: page.entries, head: page.head });

  await service.connected();
  const checked = await service.api.check({ chat, seq });
  assert.equal(checked.result, 'valid', checked.reason);
  assert.equal(checked.start, state.period);
  assert.deepEqual(await service.api.findings(), []);
  const kept = await service.api.overview();
  assert.ok(kept.record >= 1);
  assert.equal(kept.name, state.node);
  assert.equal(kept.closed, state.period);

  link.client.close();
  link.client = null;
  await stopServer(server);
  await exchangeRecord(dataPath);
  await start();
  link.client = await connect(t, writer);
  await service.connected();
  const findings = await service.api.findings();
  assert.equal(findings.length, 1);
  assert.equal(findings[0].kind, 'conflict');
  assert.equal(findings[0].reason, 'Another record under the kept seq');
  assert.equal(findings[0].start, state.period);
  const told = events.filter((item) => item.name === 'nodehistory/finding');
  assert.equal(told.length, 1);
  assert.deepEqual(reported, []);
});
