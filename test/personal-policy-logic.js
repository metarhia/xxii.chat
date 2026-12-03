'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const policy = import('../application/static/personal-policy.js');

test('synced reset generates portable defaults', async () => {
  const lib = await policy;
  const ctx = { device: 'a', now: 5 };
  const ops = lib.syncedResetOps('app-settings', {}, ctx);
  assert.equal(ops.length, 1);
  assert.equal(ops[0].fields.theme, 'dark');
});
