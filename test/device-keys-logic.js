'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const fixture = require('./fixtures/multi-device/keyset.json');
const ids = require('./fixtures/multi-device/ids.json');

const loadKeys = () => import('../application/static/device-keys.js');
const loadSuite = () => import('../application/static/suite.js');
const loadCanonical = () => import('../application/static/canonical.js');

const errorOf = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error.code;
  }
  return '';
};

test('the fixture keyset parses and matches the fixture device', async () => {
  const { checkKeyset } = await loadKeys();
  const checked = await checkKeyset(fixture.valid.text);
  assert.equal(checked.deviceId, fixture.valid.deviceId);
  assert.equal(checked.deviceId, ids.deviceA.deviceId);
  assert.equal(checked.record.seq, 1);
});

test('every invalid fixture keyset is rejected with its reason', async () => {
  const { checkKeyset } = await loadKeys();
  for (const item of fixture.invalid) {
    const code = await errorOf(checkKeyset(item.text));
    assert.equal(code, item.error, item.name);
  }
});

test('a generated keyset round-trips and imports non-extractable', async () => {
  const keys = await loadKeys();
  const suite = await loadSuite();
  const built = await keys.createKeyset({ seq: 3, createdAt: 5 });
  const checked = await keys.checkKeyset(built.text);
  assert.equal(checked.deviceId, built.deviceId);
  assert.equal(checked.record.seq, 3);
  const runtime = await keys.importKeyset(checked);
  assert.equal(runtime.signPrivate.extractable, false);
  assert.equal(runtime.encPrivate.extractable, false);
  assert.deepEqual(runtime.signPrivate.usages, ['sign']);
  assert.deepEqual(runtime.encPrivate.usages, ['deriveBits']);
  await assert.rejects(suite.exportPkcs8(runtime.signPrivate));
  const message = new Uint8Array([1, 2, 3]);
  const signature = await suite.signBytes(runtime.signPrivate, message);
  const isValid = await suite.verifyBytes(
    runtime.signPublic,
    message,
    signature,
  );
  assert.equal(isValid, true);
});

test('generated keysets are independent and unique', async () => {
  const keys = await loadKeys();
  const first = await keys.createKeyset();
  const second = await keys.createKeyset();
  assert.notEqual(first.deviceId, second.deviceId);
  assert.notEqual(first.record.sign.pkcs8, second.record.sign.pkcs8);
  assert.notEqual(first.record.sign.pkcs8, first.record.enc.pkcs8);
});

test('signing and agreement keys are different algorithms', async () => {
  const { checkKeyset } = await loadKeys();
  const { unb64u } = await loadCanonical();
  const checked = await checkKeyset(fixture.valid.text);
  const { sign, enc } = checked.record;
  const signBytes = unb64u(sign.pkcs8);
  const encBytes = unb64u(enc.pkcs8);
  assert.equal(signBytes.length, 48);
  assert.notEqual(signBytes[11], encBytes[11]);
});

test('a swapped key kind with a valid checksum is rejected', async () => {
  const keys = await loadKeys();
  const canonical = await loadCanonical();
  const built = await keys.createKeyset();
  const record = { ...built.record };
  delete record.check;
  record.sign = { ...record.enc };
  const check = await keys.checksumOf(record);
  const text = canonical.canonicalText({ ...record, check });
  const code = await errorOf(keys.checkKeyset(text));
  assert.match(code, /^keyset\/sign-/);
});

test('oversize and non-string input is rejected', async () => {
  const { checkKeyset } = await loadKeys();
  const big = ' '.repeat(2000) + fixture.valid.text;
  assert.equal(await errorOf(checkKeyset(big)), 'canonical/oversize');
  assert.equal(await errorOf(checkKeyset(null)), 'keyset/shape');
  assert.equal(await errorOf(checkKeyset('')), 'canonical/syntax');
});

test('wipeKeys clears exported private bytes', async () => {
  const keys = await loadKeys();
  const generated = await keys.generateKeys();
  assert.ok(generated.sign.pkcs8.some((byte) => byte !== 0));
  keys.wipeKeys(generated);
  assert.ok(generated.sign.pkcs8.every((byte) => byte === 0));
  assert.ok(generated.enc.pkcs8.every((byte) => byte === 0));
});
