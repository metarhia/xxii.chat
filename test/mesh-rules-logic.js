'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/mesh-rules.js');

test('sync frames are authorized per scope and participant', async () => {
  const { authorizeSync, tagOf } = await load();
  const a = 'a'.repeat(64);
  const b = 'b'.repeat(64);
  const c = 'c'.repeat(64);
  const text = `{"s":"direct:${a}_${b}","t":"hello"}`;
  assert.equal(tagOf(text), `${a}_${b}`);
  assert.equal(tagOf('{"t":"hello"}'), null);
  assert.equal(tagOf(`{"s":"direct:${b}_${a}"}`), null);
  const perms = ['read-direct'];
  const local = { userId: a };
  const input = (principal, body) => ({ text: body, local, principal });
  assert.equal(authorizeSync(input({ userId: b, perms }, text)), true);
  assert.equal(authorizeSync(input({ userId: a, perms }, text)), true);
  assert.equal(authorizeSync(input({ userId: c, perms }, text)), false);
  assert.equal(authorizeSync(input({ userId: b, perms: [] }, text)), false);
  const personal = '{"t":"hello"}';
  assert.equal(authorizeSync(input({ userId: a, perms: [] }, personal)), true);
  assert.equal(authorizeSync(input({ userId: b, perms }, personal)), false);
  assert.equal(authorizeSync({ text, local: null, principal: null }), false);
});
