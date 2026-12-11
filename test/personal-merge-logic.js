'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const merge = import('../application/static/personal-merge.js');
const drafts = import('../application/static/drafts-merge.js');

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

test('read marks cover only messages known when they were set', async () => {
  const { readOps, isRead, floorOf } = await merge;
  const first = readOps('g', {}, 'a', 100, 1000);
  assert.equal(first.length, 1);
  const value = first[0].fields;
  assert.deepEqual(readOps('g', value, 'a', 80, 2000), []);
  assert.equal(floorOf(value), 100);
  assert.equal(isRead({ timestamp: 99, arrived: 1001 }, value), false);
  assert.equal(isRead({ timestamp: 99 }, value), true);
});

test('hashed keys keep their original key in the view', async () => {
  const { putOps, viewSet } = await merge;
  const key = 'k'.repeat(200);
  const [one] = putOps('saved-messages', key, { text: 'x' });
  const items = [{ id: one.target, value: { ...one.fields } }];
  assert.equal(viewSet('saved-messages', items)[0].key, key);
});

test('draft versions supersede only what they have seen', async () => {
  const { editDraft, resolveDraft, clearDraft, versionsOf, supersedes } =
    await drafts;
  const make = (value, device, text, now) =>
    editDraft(value, device, { text }, now);
  const base = make({}, 'a', 'one', 10);
  const afterA = make(base, 'a', 'two', 20);
  const branchB = make(base, 'b', 'other', 15);
  const merged = { ...base, ...afterA, ...branchB };
  const { current, conflicts } = resolveDraft(merged);
  assert.equal(current.device, 'a');
  assert.deepEqual(
    conflicts.map((c) => c.text),
    ['other'],
  );
  const [x, y] = versionsOf(merged);
  assert.equal(supersedes(x, y), false);
  assert.equal(supersedes(y, x), false);
  const seen = { ...merged, ...make(merged, 'b', 'final', 30) };
  assert.equal(resolveDraft(seen).conflicts.length, 0);
  const cleared = { ...seen, ...clearDraft(seen, 'b', 40) };
  assert.equal(resolveDraft(cleared).current, null);
  const next = editDraft(cleared, 'a', { text: 'again' }, 50);
  assert.equal(resolveDraft({ ...cleared, ...next }).current.text, 'again');
});

test('draft input is bounded and typed', async () => {
  const { isVersion, editDraft, MAX_TEXT } = await drafts;
  const [version] = Object.values(editDraft({}, 'a', { text: 'x' }, 1));
  assert.equal(isVersion(version), true);
  assert.equal(
    isVersion({ ...version, text: 'x'.repeat(MAX_TEXT + 1) }),
    false,
  );
  assert.equal(isVersion({ ...version, mentions: [['a']] }), false);
  assert.equal(isVersion({ ...version, files: [{ id: 5 }] }), false);
});
