'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { productStorage } = require('./fixtures/storage.js');
const fixture = require('./fixtures/multi-device/keyset.json');

test('restricted keys import the device fixture', async () => {
  const db = await productStorage();
  const saved = JSON.parse(fixture.valid.text);
  const { deviceIdOf } = await import('../application/static/ids.js');
  const { unb64u } = await import('../application/static/canonical.js');
  const { importPrivate } = await import('../application/static/suite.js');
  for (const [name, purpose] of [
    ['sign', 'ed25519'],
    ['enc', 'x25519'],
  ]) {
    const raw = unb64u(saved[name].pub);
    const privateKey = unb64u(saved[name].pkcs8);
    const pair = await db.keys.import('fixture-' + name, purpose, {
      publicKey: raw,
      privateKey,
    });
    assert.equal(pair.privateKey.extractable, false);
    if (purpose === 'ed25519') {
      assert.equal(await deviceIdOf(raw), fixture.valid.deviceId);
    }
    const wrong = purpose === 'ed25519' ? 'x25519' : 'ed25519';
    await assert.rejects(importPrivate(wrong, privateKey));
  }
});
