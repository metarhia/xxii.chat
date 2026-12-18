'use strict';

const assert = require('node:assert/strict');
const fsSync = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const { setTimeout: delay } = require('node:timers/promises');
const gs = require('globalstorage');
const { open, verifyNodeKeys, verifyEntryProof, verifyPeriodRecord } = gs;
const { endorseNodeKey } = gs;

const { productSchema } = require('../application/static/storage-schema.js');
const { createKit } = require('./fixtures/multi-device/chats-kit.js');
const { appendOn, foundOn } = require('./fixtures/multi-device/node-client.js');
const { createClock } = require('./fixtures/node-clock.js');
const harness = require('./harness.js');
const { ORIGIN, startCallServer, stopServer, nodeAdmin, connectAs } = harness;
const { acceptAccount } = harness;

const HOUR_MS = 60 * 60 * 1000;
const PERIOD_MS = 5 * 60 * 1000;
const WAIT_MS = 60000;
const POLL_MS = 100;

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

// Events `periods/closed` of a connection, from `subscribe` on
const listen = async (client) => {
  const events = [];
  client.api.periods.on('closed', (data) => events.push(data));
  await client.api.periods.subscribe();
  return events;
};

const recordOf = (events, start) => {
  for (const { records } of events) {
    const found = records.find((record) => record.start === start);
    if (found) return found;
  }
  return null;
};

// Lists past one step of the check, in the node's storage while it stops
const addLists = async (dataPath, count) => {
  const signer = { keyId: periods.keyId };
  const where = path.join(dataPath, 'globalstorage');
  const storage = await open({
    path: where,
    schema: productSchema,
    periods: { signer },
  });
  try {
    for (let i = 0; i < count; i++) {
      const log = storage.entryLog('period-confirmation', `local:clock-${i}`);
      const content = { userId: 'clock', deviceId: 'clock', at: i };
      await log.append([{ operation: `list-${i}`, content }]);
    }
    const head = await storage.periods.head();
    const { privateKey } = await storage.keys.load(periods.keyId);
    const start = head.start + 2 * HOUR_MS;
    const future = { ...head, start, end: start + PERIOD_MS };
    const hash = await gs.periodHash(future);
    future.signature = await gs.sign(privateKey, 'gs:period:2', hash);
    await storage.keys.rotate(periods.keyId);
    return future;
  } finally {
    await storage.close();
  }
};

const options = { timeout: 300000 };

test('Periods close, prove and hold on the node clock', options, async (t) => {
  const dir = harness.temporary(t, 'xxii-periods-');
  const dataPath = path.join(dir, 'data');
  const clock = await createClock(dir);
  const kit = await createKit({});
  const reader = await kit.user('clock-reader');
  let chat = '';
  const admin = await nodeAdmin();
  const signIn = (account) => connect(t, account);
  let server;
  const start = async () => {
    server = await startCallServer(t, clock.environment, dataPath);
  };
  const stop = () => stopServer(server);

  const append = async (client, content) => {
    const body = { content, nick: 'clock', timestamp: 1 };
    const text = await kit.write(reader, 'a', {
      scope: chat,
      type: 'message',
      body,
    });
    const [result] = await appendOn(client, chat, [text]);
    return result.seq;
  };

  // Moves the clock past the open period; its record comes as an event
  const close = async (client, events) => {
    const state = await client.api.periods.state();
    await clock.to(state.period + PERIOD_MS + 2000);
    const found = () => recordOf(events, state.period);
    const record = await until(found, `No record of ${state.period}`);
    assert.equal(record.node, state.node);
    return record;
  };

  const proven = async (client, seq, check) => {
    const args = { chat, seq };
    const { proof } = await client.api.periods.prove(args);
    assert.equal(proof.entries.at(-1).seq, seq);
    const result = await verifyEntryProof(proof, {
      publicKey: check.publicKey,
    });
    assert.equal(result.valid, true, result.reason);
    return result.record;
  };

  await start();
  await acceptAccount(reader);
  const first = await signIn(reader);
  ({ scope: chat } = await foundOn(first, kit, reader, { mode: 'open' }));
  const firstEvents = await listen(first);
  const firstSeq = await append(first, 'before the first close');
  const firstRecord = await close(first, firstEvents);
  const history = await first.api.periods.key();
  assert.equal(history.node, firstRecord.node);
  assert.equal(history.versions.length, 1);
  const { version, publicKey } = history.versions[0];
  const trusted = { version, publicKey };
  const firstCheck = await verifyNodeKeys(history, { trusted });
  assert.equal(firstCheck.valid, true, firstCheck.reason);
  assert.equal(firstRecord.signerVersion, version);
  assert.equal(
    await verifyPeriodRecord(firstRecord, firstCheck.publicKey),
    true,
  );
  const firstTop = await proven(first, firstSeq, firstCheck);
  assert.equal(firstTop.signerVersion, version);
  first.close();
  await stop();

  const future = await addLists(dataPath, periods.lists + 64);
  await start();
  const second = await signIn(reader);
  const secondEvents = await listen(second);
  const secondSeq = await append(second, 'after the rotation');
  const secondRecord = await close(second, secondEvents);
  const rotated = await second.api.periods.key();
  assert.equal(rotated.versions.length, 2);
  const secondCheck = await verifyNodeKeys(rotated, { trusted });
  assert.equal(secondCheck.valid, true, secondCheck.reason);
  assert.equal(secondRecord.signerVersion, version + 1);
  const signed = [firstRecord, secondRecord];
  for (const record of signed) {
    const isValid = await verifyPeriodRecord(record, secondCheck.publicKey);
    assert.equal(isValid, true);
  }
  const secondTop = await proven(second, secondSeq, secondCheck);
  assert.equal(secondTop.signerVersion, version + 1);
  second.close();

  let chief = await signIn(admin);
  // The administrator's device signs the new key version
  const { signPrivate } = admin.devices.a.keys;
  const newer = version + 1;
  const signature = await endorseNodeKey(rotated, newer, signPrivate);
  const endorsed = { version: newer, signature };
  assert.equal(await chief.api.periods.endorse(endorsed), true);
  const withAdmin = await chief.api.periods.key();
  assert.equal(withAdmin.versions.at(-1).admin, signature);
  const idle = async () => {
    const { current, last } = await chief.api.periods.check();
    return current === null && last !== null;
  };
  await until(idle, 'The first check did not end');
  const now = () => future.end;
  assert.ok(await verifyPeriodRecord(future, secondCheck.publicKey, { now }));
  assert.equal(await chief.api.periods.notice({ record: future }), false);
  const before = await chief.api.periods.clock();
  assert.equal(before.stopped, false);
  assert.equal(before.stoppedEnd, 0);
  assert.equal(before.held, false);
  chief.close();

  await clock.jump(25 * HOUR_MS);
  chief = await signIn(admin);
  const held = async () => {
    const state = await chief.api.periods.clock();
    return state.held ? state : null;
  };
  const holding = await until(held, 'The clock is not held after a day');
  assert.ok(holding.trusted < before.trusted + HOUR_MS);
  assert.ok(holding.clock >= before.clock + 24 * HOUR_MS);
  const reading = await signIn(reader);
  await append(reading, 'while the clock is held');
  const state = await reading.api.periods.state();
  assert.equal(state.held, true);
  assert.equal(state.closed, secondRecord.start);
  reading.close();

  const stepped = async () => {
    const { current } = await chief.api.periods.check();
    return current?.steps === 1 ? current : null;
  };
  const midway = await until(stepped, 'The check made no first step');
  chief.close();
  await stop();
  await start();

  chief = await signIn(admin);
  const restarted = await chief.api.periods.clock();
  assert.equal(restarted.held, true);
  const chiefEvents = await listen(chief);
  const confirmed = await chief.api.periods.confirm({ time: clock.now() });
  assert.equal(confirmed.held, false);
  assert.ok(confirmed.trusted >= holding.clock);
  const released = () => chiefEvents.length > 0;
  await until(released, 'No period closed after the confirmation');
  const { items } = await chief.api.periods.confirmations({});
  assert.equal(items[0].userId, admin.userId);
  assert.equal(items[0].from, restarted.trusted);
  assert.ok(items[0].to >= items[0].from + 24 * HOUR_MS);

  const resumed = async () => {
    const { current, last } = await chief.api.periods.check();
    const isDone = current === null && last?.started === midway.started;
    return isDone ? last : null;
  };
  const last = await until(resumed, 'The check did not go on');
  assert.ok(last.steps >= 2);
  assert.equal(last.valid, true);
  assert.equal(last.count, 0);
  chief.close();
});
