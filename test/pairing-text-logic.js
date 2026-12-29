'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const STATIC = path.join(__dirname, '../application/static');
const load = () => import('../application/static/pairing-text.js');
const plain = (text) => `${text}`.replace(/[\u2068\u2069]/g, '');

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
    assert.ok(!plain(errorText(code)).includes(code), code);
  }
  assert.equal(plain(errorText('x/y')), 'Pairing failed (x/y)');
});

test('the countdown never goes below zero', async () => {
  const { countdown, statusText } = await load();
  assert.equal(countdown(61000, 0), '1:01');
  assert.equal(countdown(1000, 5000), '0:00');
  assert.equal(countdown(300000, 0), '5:00');
  assert.equal(statusText('odd'), 'odd');
});

test('the join confirmation reflects account, terms and merge', async () => {
  const { impactLines } = await load();
  const view = {
    userRows: ['AAAA BBBB'],
    policy: 'replace',
    terms: { kind: 'storage' },
  };
  const replace = impactLines(view);
  assert.match(plain(replace[0]), /AAAA BBBB/);
  assert.match(replace[1], /storage device: it keeps encrypted copies/);
  const full = impactLines({ ...view, terms: { kind: 'full' } });
  assert.match(full[1], /full device: it reads and writes everything/);
  const merge = impactLines({
    ...view,
    policy: 'merge',
    merge: { contacts: 2, notes: 1 },
  });
  assert.notDeepEqual(merge.slice(2), replace.slice(2));
  assert.match(plain(merge.join('\n')), /2 contact addresses, 1 saved note\b/);
});
