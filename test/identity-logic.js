'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/multi-device/ids.json');
const negatives = require('./fixtures/multi-device/identity-negative.json');

const loadRecords = () => import('../application/static/identity-records.js');
const loadIds = () => import('../application/static/ids.js');
const loadSuite = () => import('../application/static/suite.js');
const loadCanonical = () => import('../application/static/canonical.js');

const bytes = (text) => Uint8Array.from(Buffer.from(text, 'hex'));

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  return '';
};

const keysFrom = async (item) => {
  const suite = await loadSuite();
  const sign = suite.seedToPkcs8('ed25519', bytes(item.signSeed));
  const enc = suite.seedToPkcs8('x25519', bytes(item.encSeed));
  return {
    signPrivate: await suite.importPrivate('ed25519', sign),
    signPublic: await suite.publicOf('ed25519', sign),
    encPrivate: await suite.importPrivate('x25519', enc),
    encPublic: await suite.publicOf('x25519', enc),
  };
};

test('fixture seeds derive the recorded public keys', async () => {
  const { hex } = await loadCanonical();
  for (const name in fixture.keys) {
    const item = fixture.keys[name];
    assert.equal(item.testOnly, true);
    const keys = await keysFrom(item);
    assert.equal(hex(keys.signPublic), item.signPublic);
    assert.equal(hex(keys.encPublic), item.encPublic);
  }
});

test('device descriptor is rebuilt byte for byte and verifies', async () => {
  const records = await loadRecords();
  const { canonicalText } = await loadCanonical();
  const keys = await keysFrom(fixture.keys.deviceA);
  const body = await records.describeDevice({
    signPublic: keys.signPublic,
    encPublic: keys.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  const record = await records.signDescriptor(body, keys.signPrivate);
  assert.equal(canonicalText(record), fixture.deviceA.descriptor);
  const read = await records.readDescriptor(fixture.deviceA.descriptor);
  assert.equal(read.deviceId, fixture.deviceA.deviceId);
  assert.equal(read.body.name, 'Laptop');
  const again = await records.readDescriptor(record);
  assert.deepEqual(again.record, read.record);
  const phone = await records.readDescriptor(fixture.deviceB.descriptor);
  assert.equal(phone.body.kind, 'mobile');
});

test('negative fixtures fail closed with the recorded reason', async () => {
  const records = await loadRecords();
  assert.equal(negatives.length, 15);
  for (const item of negatives) {
    const code = await errorOf(records.readDescriptor(item.input));
    assert.equal(code, item.error, item.name);
  }
});

test('a changed name, kind, field or signature is refused', async () => {
  const records = await loadRecords();
  const record = JSON.parse(fixture.deviceA.descriptor);
  const changes = [
    [{ name: 'La\u202eptop' }, 'descriptor/name'],
    [{ kind: 'toaster' }, 'descriptor/kind'],
    [{ v: 2 }, 'descriptor/version'],
    [{ extra: 1 }, 'descriptor/fields'],
    [{ sig: `${record.sig}==` }, 'base64url/invalid'],
  ];
  for (const change of changes) {
    const changed = { ...record, ...change[0] };
    assert.equal(await errorOf(records.readDescriptor(changed)), change[1]);
  }
});

test('oversize and non-text inputs are rejected', async () => {
  const records = await loadRecords();
  const big = new Uint8Array(5000);
  assert.equal(
    await errorOf(records.readDescriptor(big)),
    'canonical/oversize',
  );
  assert.equal(await errorOf(records.readDescriptor(5)), 'descriptor/shape');
  assert.equal(await errorOf(records.readDescriptor(null)), 'descriptor/shape');
  const input = new TextEncoder().encode(fixture.deviceA.descriptor);
  const read = await records.readDescriptor(input);
  assert.equal(read.deviceId, fixture.deviceA.deviceId);
});

test('a new device signs a descriptor that verifies', async () => {
  const records = await loadRecords();
  const suite = await loadSuite();
  const signing = await suite.generateSigning(true);
  const agreement = await suite.generateAgreement(true);
  const body = await records.describeDevice({
    signPublic: signing.publicKey,
    encPublic: agreement.publicKey,
    name: 'Server',
    kind: 'server',
  });
  const record = await records.signDescriptor(body, signing.privateKey);
  const read = await records.readDescriptor(record);
  assert.equal(read.deviceId, body.deviceId);
  assert.deepEqual(read.body, body);
});

test('a device is named by its browser and system only', async () => {
  const { deviceName } = await loadRecords();
  const agents = [
    [
      'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
      'Firefox on Linux',
    ],
    [
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
      'Edge on Windows',
    ],
    [
      'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 ' +
        '(KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      'Chrome on Android',
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) ' +
        'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 ' +
        'Mobile/15E148 Safari/604.1',
      'Safari on iOS',
    ],
    [
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ' +
        'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 ' +
        'Safari/605.1.15',
      'Safari on macOS',
    ],
    ['', 'Browser'],
  ];
  for (const [agent, name] of agents) assert.equal(deviceName(agent), name);
});

test('identifiers have strict shapes', async () => {
  const ids = await loadIds();
  const { hex } = await loadCanonical();
  const suite = await loadSuite();
  const user = fixture.deviceB.deviceId;
  const device = fixture.deviceA.deviceId;
  assert.equal(ids.isId('user', user), true);
  assert.equal(ids.isId('device', device), true);
  assert.equal(ids.isId('event', device), true);
  for (const bad of [
    '',
    user.toUpperCase(),
    user.slice(1),
    `${user}0`,
    5,
    null,
  ]) {
    assert.equal(ids.isId('user', bad), false);
  }
  assert.equal(ids.isId('unknown', user), false);
  assert.equal(ids.isId('constructor', user), false);
  const random = ids.randomId();
  assert.equal(random.length, 22);
  for (const kind of [
    'session',
    'operation',
    'admission',
    'transfer',
    'invite',
  ]) {
    assert.equal(ids.isId(kind, random), true);
  }
  assert.equal(ids.isId('operation', random.slice(1)), false);
  assert.equal(ids.isId('operation', `${random.slice(0, 21)}B`), false);
  const low = `${'0'.repeat(63)}1`;
  const high = 'f'.repeat(64);
  const pair = ids.conversationIdOf(high, low);
  assert.equal(pair, `${low}_${high}`);
  assert.equal(ids.conversationIdOf(low, high), pair);
  assert.equal(ids.isConversationId(pair), true);
  assert.equal(ids.isConversationId(`${high}_${low}`), false);
  assert.equal(ids.isConversationId(`${low}_${low}`), false);
  assert.equal(ids.isConversationId('a_b'), false);
  assert.equal(ids.isConversationId(`${pair}_${low}`), false);
  assert.throws(() => ids.conversationIdOf(low, low), /conversation-same/);
  assert.throws(() => ids.conversationIdOf(low, 'x'), /id\/user/);
  assert.deepEqual(ids.peersOf(pair), { low, high });
  const rows = ids.fingerprintRows(user);
  assert.equal(rows.length, 4);
  assert.equal(rows.join(' ').replace(/ /g, ''), user);
  const key = bytes(fixture.keys.deviceA.signPublic);
  assert.equal(await ids.deviceIdOf(key), device);
  const material = new Uint8Array(33);
  material.set(key, 1);
  material[0] = 1;
  const expected = await suite.hash('device-id', material);
  assert.equal(hex(expected), device);
  await assert.rejects(ids.deviceIdOf(key.slice(1)), /key-length/);
});
