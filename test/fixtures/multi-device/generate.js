'use strict';

const fs = require('node:fs');
const path = require('node:path');

const STATIC = '../../../application/static/';

const write = (name, data) => {
  const file = path.join(__dirname, name);
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
};

const canonicalCases = {
  accept: [
    { value: { b: 1, a: [true, false, null, 'x'] } },
    { value: {} },
    { value: [] },
    { value: { name: 'say "hi" \\ \u0001\u001f' } },
    { value: { name: 'é中😀' } },
    { value: { max: 9007199254740991, zero: 0 } },
    { value: { deleted: '\u007f' } },
    { value: [[[[[[]]]]]] },
    { value: { aB3: { cD: [{ e: 1 }] } } },
  ],
  reject: [
    { text: '{ "a":1}', error: 'canonical/not-canonical' },
    { text: '{"a":1} ', error: 'canonical/not-canonical' },
    { text: '{"a":1,"a":2}', error: 'canonical/not-canonical' },
    { text: '{"b":1,"a":2}', error: 'canonical/not-canonical' },
    { text: '{"a":1.5}', error: 'canonical/number' },
    { text: '{"a":1.0}', error: 'canonical/not-canonical' },
    { text: '{"a":1e2}', error: 'canonical/not-canonical' },
    { text: '{"a":-1}', error: 'canonical/number' },
    { text: '{"a":-0}', error: 'canonical/number' },
    { text: '{"a":01}', error: 'canonical/syntax' },
    { text: '{"a":9007199254740992}', error: 'canonical/number' },
    { text: '{"a":1e999}', error: 'canonical/number' },
    { text: '{"a":"\\u00e9"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\n"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\/"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\u001F"}', error: 'canonical/not-canonical' },
    { text: '{"a":"\\ud800"}', error: 'canonical/surrogate' },
    { text: '{"a":"é"}', error: 'canonical/normalization' },
    { text: '{"A":1}', error: 'canonical/key' },
    { text: '{"a-b":1}', error: 'canonical/key' },
    { text: '{"__proto__":1}', error: 'canonical/key' },
    { text: `{"${'a'.repeat(33)}":1}`, error: 'canonical/key' },
    { text: '[[[[[[[]]]]]]]', error: 'canonical/depth' },
    { text: '﻿{}', error: 'canonical/syntax' },
    { text: '{} x', error: 'canonical/syntax' },
    { text: '', error: 'canonical/syntax' },
    { text: '{"a":undefined}', error: 'canonical/syntax' },
  ],
  base64url: [
    { text: '', length: 0, valid: true },
    { text: 'AA', length: 1, valid: true },
    { text: 'AAAA', length: 3, valid: true },
    { text: '-_8', length: 2, valid: true },
    { text: 'AB', valid: false },
    { text: 'AA==', valid: false },
    { text: 'A', valid: false },
    { text: 'AAAAA', valid: false },
    { text: 'A+8', valid: false },
    { text: 'A/8', valid: false },
    { text: 'AA', length: 2, valid: false },
    { text: 'AA ', valid: false },
  ],
};

const main = async () => {
  const canonical = await import(`${STATIC}canonical.js`);
  const suite = await import(`${STATIC}suite.js`);
  const records = await import(`${STATIC}identity-records.js`);
  const { b64u, hex, utf8, concat, canonicalText } = canonical;

  const flip = (text) => {
    const bytes = canonical.unb64u(text, 64);
    bytes[0] ^= 1;
    return canonical.b64u(bytes);
  };

  const seedOf = async (label) =>
    suite.sha256(utf8(`xxii-md-v1/test-seed/${label}`));

  const keysOf = async (label) => {
    const signSeed = await seedOf(`${label}-sign`);
    const encSeed = await seedOf(`${label}-enc`);
    const signPkcs8 = suite.seedToPkcs8('ed25519', signSeed);
    const encPkcs8 = suite.seedToPkcs8('x25519', encSeed);
    return {
      signSeed,
      encSeed,
      signPrivate: await suite.importPrivate('ed25519', signPkcs8),
      signPublic: await suite.publicOf('ed25519', signPkcs8),
      encPublic: await suite.publicOf('x25519', encPkcs8),
    };
  };

  const a = await keysOf('device-a');
  const b = await keysOf('device-b');
  const recovery = await keysOf('recovery');

  const bodyA = await records.describeDevice({
    signPublic: a.signPublic,
    encPublic: a.encPublic,
    name: 'Laptop',
    kind: 'desktop',
  });
  const descriptorA = await records.signDescriptor(bodyA, a.signPrivate);
  const bodyB = await records.describeDevice({
    signPublic: b.signPublic,
    encPublic: b.encPublic,
    name: 'Phone — тест',
    kind: 'mobile',
  });
  const descriptorB = await records.signDescriptor(bodyB, b.signPrivate);

  const testKey = (keys) => ({
    testOnly: true,
    signSeed: hex(keys.signSeed),
    encSeed: hex(keys.encSeed),
    signPublic: hex(keys.signPublic),
    encPublic: hex(keys.encPublic),
  });

  write('canonical.json', canonicalCases);
  write('ids.json', {
    note: 'Test keys only. Seeds are SHA-256 of the label below.',
    seedLabel: 'xxii-md-v1/test-seed/<name>-sign|enc',
    keys: {
      deviceA: testKey(a),
      deviceB: testKey(b),
      recovery: testKey(recovery),
    },
    deviceA: {
      deviceId: bodyA.deviceId,
      descriptor: canonicalText(descriptorA),
    },
    deviceB: {
      deviceId: bodyB.deviceId,
      descriptor: canonicalText(descriptorB),
    },
  });

  const wrongAlgorithm = hex(
    await suite.hash('device-id', concat(Uint8Array.of(2), a.signPublic)),
  );
  const resign = async (record, keys, purpose, limit) => {
    const body = {};
    for (const name in record) if (name !== 'sig') body[name] = record[name];
    const signature = await suite.sign(keys.signPrivate, purpose, body, limit);
    return { ...body, sig: b64u(signature) };
  };

  const D = descriptorA;
  const text = canonicalText;
  const negatives = [];
  const add = (name, kind, input, error) =>
    negatives.push({ name, kind, input, error });

  const set = (record, name, value) => ({ ...record, [name]: value });
  const without = (record, name) => {
    const copy = { ...record };
    delete copy[name];
    return copy;
  };
  const zeros = b64u(new Uint8Array(32));

  const d = (name, input, error) => add(name, 'descriptor', input, error);
  d(
    'tampered signature',
    text(set(D, 'sig', flip(D.sig))),
    'descriptor/signature',
  );
  d(
    'signed by another key',
    text(await resign(D, b, 'device', 512)),
    'descriptor/signature',
  );
  d(
    'signed with genesis purpose',
    text(await resign(D, a, 'genesis', 512)),
    'descriptor/signature',
  );
  d('version downgrade', text(set(D, 'v', 0)), 'descriptor/version');
  d(
    'device id of another key',
    text(set(D, 'deviceId', bodyB.deviceId)),
    'descriptor/device-id',
  );
  d(
    'device id with wrong algorithm byte',
    text(set(D, 'deviceId', wrongAlgorithm)),
    'descriptor/device-id',
  );
  d(
    'name too long in bytes',
    text(set(D, 'name', '\u0442'.repeat(33))),
    'descriptor/name',
  );
  d('empty name', text(set(D, 'name', '')), 'descriptor/name');
  d(
    'decomposed name',
    JSON.stringify(set(D, 'name', 'e\u0301')),
    'canonical/normalization',
  );
  d('all-zero enc', text(set(D, 'enc', zeros)), 'descriptor/enc/small-order');
  d(
    'short sign key',
    text(set(D, 'sign', b64u(new Uint8Array(31)))),
    'descriptor/sign',
  );
  d('missing kind', text(without(D, 'kind')), 'descriptor/fields');
  d('null kind', text(set(D, 'kind', null)), 'descriptor/kind');
  d('whitespace', JSON.stringify(D, null, 1), 'canonical/not-canonical');
  d('oversize', ' '.repeat(600) + text(D), 'canonical/oversize');

  write('identity-negative.json', negatives);
};

main();
