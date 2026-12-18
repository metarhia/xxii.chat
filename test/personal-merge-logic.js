'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const merge = import('../application/static/personal-merge.js');
const registry = import('../application/static/personal-registry.js');

test('targets are stable, bounded and safe', async () => {
  const { targetOf } = await merge;
  assert.equal(targetOf('hidden', 'chats:x'), 'hidden:chats:x');
  const long = targetOf('saved-messages', 'a'.repeat(300));
  assert.ok(long.length <= 128);
  assert.equal(long, targetOf('saved-messages', 'a'.repeat(300)));
  assert.notEqual(long, targetOf('saved-messages', 'b'.repeat(300)));
  assert.match(
    targetOf('saved-messages', 'a b\n'),
    /^saved-messages:~[0-9a-f]{16}$/,
  );
  assert.match(targetOf('hidden', '~x'), /^hidden:~[0-9a-f]{16}$/);
});

test('block state is causal', async () => {
  const { blockOps, isBlockedValue } = await merge;
  const apply = (value, ops) => ({ ...value, ...ops[0]?.fields });
  let value = {};
  value = apply(value, blockOps('b', 'p', value, 'a', true));
  assert.equal(isBlockedValue(value), true);
  assert.deepEqual(blockOps('b', 'p', value, 'a', true), []);
  const unblock = blockOps('b', 'p', value, 'b', false);
  const concurrent = blockOps('b', 'p', {}, 'c', true);
  const both = apply(apply(value, unblock), concurrent);
  assert.equal(isBlockedValue(both), true);
  assert.equal(isBlockedValue(apply(value, unblock)), false);
  const last = blockOps('b', 'p', both, 'b', false);
  assert.equal(isBlockedValue(apply(both, last)), false);
  const again = blockOps('b', 'p', apply(both, last), 'a', true);
  assert.equal(isBlockedValue(apply(apply(both, last), again)), true);
});

test('placement bisects and rebalances when gaps vanish', async () => {
  const { between, placeOps } = await merge;
  assert.equal(between(undefined, undefined), 1);
  assert.equal(between(1, undefined), 2);
  assert.equal(between(undefined, 1), 0);
  assert.equal(between(1, 2), 1.5);
  assert.equal(between(1, 1 + Number.EPSILON), null);
  const tight = [
    { id: 'a', pos: 1 },
    { id: 'b', pos: 1 + Number.EPSILON },
    { id: 'c', pos: 5 },
  ];
  const moves = placeOps(tight, 'c', 1);
  assert.deepEqual(
    moves.map((m) => m.id),
    ['a', 'c', 'b'],
  );
  assert.deepEqual(
    moves.map((m) => m.pos),
    [1, 2, 3],
  );
  assert.deepEqual(placeOps(tight, 'c', 99), [{ id: 'c', pos: 2 }]);
});

test('hashed keys keep their original key in the view', async () => {
  const { putOps, viewSet } = await merge;
  const key = 'k'.repeat(200);
  const [one] = putOps('saved-messages', key, { text: 'x' });
  const items = [{ id: one.target, value: { ...one.fields } }];
  assert.equal(viewSet('saved-messages', items)[0].key, key);
});

test('a draft is one record of four bounded fields', async () => {
  const { checkValue } = await registry;
  const { planOps, viewOf } = await merge;
  const input = { text: 'x', mentions: [['peer', 'Alex']], files: [] };
  const [one] = planOps('drafts', { type: 'edit', key: 'general', input });
  const isValid = (name) => checkValue('drafts', name, one.fields[name]);
  assert.deepEqual(Object.keys(one.fields).filter(isValid).length, 5);
  assert.equal(checkValue('drafts', 'text', 'x'.repeat(20001)), false);
  assert.equal(checkValue('drafts', 'mentions', [['a']]), false);
  assert.equal(checkValue('drafts', 'files', [{ id: 5 }]), false);
  assert.equal(checkValue('drafts', 'd-a', { text: 'x' }), false);
  const items = [{ id: one.target, value: one.fields }];
  const view = viewOf('drafts', { drafts: items }).get('general');
  assert.equal(view.current.text, 'x');
  assert.deepEqual(view.conflicts, []);
  const [gone] = planOps('drafts', { type: 'clear', key: 'general' });
  assert.equal(gone.gone, true);
});
