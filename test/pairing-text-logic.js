'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const STATIC = path.join(__dirname, '../application/static');
const load = () => import('../application/static/pairing-text.js');

const INTERNAL = new Set([
  'identity/off',
  'pairing/none',
  'pairing/id',
  'pairing/unknown',
  'pairing/inbound',
  'pairing/forward',
  'pairing/offer',
  'pairing/method',
  'pairing/policy',
  'pairing/mesh',
  'pairing/peer-unreachable',
  'membership/unavailable',
  'enroll/same-user',
]);

const codesOf = () => {
  const found = new Set();
  for (const name of ['pairing-service.js', 'pairing-view.js']) {
    const source = fs.readFileSync(path.join(STATIC, name), 'utf8');
    for (const match of source.matchAll(/coded\('([\w/-]+)'\)/g)) {
      found.add(match[1]);
    }
  }
  return found;
};

test('every user-facing service error has its own text', async () => {
  const { errorText } = await load();
  const codes = codesOf();
  assert.ok(codes.size > 10);
  for (const code of codes) {
    if (INTERNAL.has(code)) continue;
    assert.ok(!errorText(code).includes(code), code);
  }
  assert.equal(errorText('x/y'), 'Pairing failed (x/y)');
});

test('the countdown never goes below zero', async () => {
  const { countdown, statusText } = await load();
  assert.equal(countdown(61000, 0), '1:01');
  assert.equal(countdown(1000, 5000), '0:00');
  assert.equal(countdown(300000, 0), '5:00');
  assert.equal(statusText('forwarded'), 'Waiting for the managing device');
  assert.equal(statusText('odd'), 'odd');
});

test('the join confirmation explains its data impact', async () => {
  const { impactLines } = await load();
  const view = {
    userRows: ['AAAA BBBB'],
    policy: 'replace',
    terms: { perms: ['store-ciphertext'], history: 'none' },
  };
  const text = impactLines(view).join('\n');
  assert.match(text, /AAAA BBBB/);
  assert.match(text, /Storage/);
  assert.match(text, /no earlier history/);
  assert.match(text, /previous data remains inactive/);
  assert.match(text, /previous account’s data stays on this device/);
  const merge = impactLines({
    ...view,
    policy: 'merge',
    terms: null,
    merge: { contacts: 2 },
  });
  assert.match(merge.join('\n'), /set by the device that invites you/);
  assert.match(merge.join('\n'), /Review 2 contact addresses for merge/);
  assert.match(merge.join('\n'), /unverified suggestions/);
});
