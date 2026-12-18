'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const STATIC = '../application/static/';
const load = () => import(`${STATIC}chat-states.js`);

const KINDS = {
  direct: { kind: 'direct', mode: 'closed' },
  closed: { kind: 'chat', mode: 'closed' },
  ordinary: { kind: 'chat', mode: 'ordinary' },
  open: { kind: 'chat', mode: 'open' },
  comments: { kind: 'comments', mode: 'open' },
};

const MODERATED = ['ordinary', 'open', 'comments'];

const target = (lib, userId = 'author') =>
  lib.blankState('t', { seq: 1, type: 'message', userId, period: 0 });

test('edit and end only by the author, in every kind', async () => {
  const lib = await load();
  for (const name of Object.keys(KINDS)) {
    const state = target(lib);
    for (const type of ['edit', 'end']) {
      const own = lib.changeAllowed(KINDS[name], state, {
        type,
        userId: 'author',
      });
      const forged = lib.changeAllowed(KINDS[name], state, {
        type,
        userId: 'other',
      });
      assert.equal(own, true, `${type} by the author in ${name}`);
      assert.equal(forged, false, `${type} by another in ${name}`);
    }
  }
});

test('delete of another entry only where moderation exists', async () => {
  const lib = await load();
  for (const name of Object.keys(KINDS)) {
    const state = target(lib);
    const header = { type: 'delete', userId: 'other' };
    const allowed = lib.changeAllowed(KINDS[name], state, header);
    assert.equal(allowed, MODERATED.includes(name), name);
    const own = { type: 'delete', userId: 'author' };
    assert.equal(lib.changeAllowed(KINDS[name], state, own), true, name);
  }
});

test('a delete by another erases only for a named lead', async () => {
  const lib = await load();
  const state = target(lib);
  const chat = KINDS.ordinary;
  const member = { type: 'delete', userId: 'other', leads: false };
  assert.equal(lib.changeAllowed(chat, state, member), false);
  const admin = { type: 'delete', userId: 'other', leads: true };
  assert.equal(lib.changeAllowed(chat, state, admin), true);
  assert.equal(lib.isErasing(state, admin), true);
  const unknown = { type: 'delete', userId: 'other', leads: null };
  assert.equal(lib.changeAllowed(chat, state, unknown), true);
  assert.equal(lib.isErasing(state, unknown), false);
  for (const name of ['open', 'comments']) {
    const header = { type: 'delete', userId: 'other' };
    assert.equal(lib.changeAllowed(KINDS[name], state, header), true, name);
    assert.equal(lib.isErasing(state, header), false, name);
  }
  const unled = { type: 'delete', userId: 'other', leads: false };
  assert.equal(lib.changeAllowed(KINDS.open, state, unled), true);
  const own = { type: 'delete', userId: 'author', leads: false };
  assert.equal(lib.changeAllowed(chat, state, own), true);
  assert.equal(lib.isErasing(state, own), true);
});

test('restore only by the account that deleted', async () => {
  const lib = await load();
  const state = target(lib);
  const chat = KINDS.ordinary;
  const before = { type: 'restore', userId: 'moderator' };
  assert.equal(lib.changeAllowed(chat, state, before), null);
  lib.applyEntry(state, { type: 'delete', userId: 'moderator' }, 5);
  assert.equal(lib.changeAllowed(chat, state, before), true);
  const forged = { type: 'restore', userId: 'author' };
  assert.equal(lib.changeAllowed(chat, state, forged), false);
});

test('an unknown target leaves the decision open', async () => {
  const lib = await load();
  const state = target(lib, '');
  for (const type of ['edit', 'end', 'delete']) {
    const header = { type, userId: 'author' };
    assert.equal(lib.changeAllowed(KINDS.direct, state, header), null, type);
  }
  const react = { type: 'react', userId: 'anyone' };
  assert.equal(lib.changeAllowed(KINDS.direct, state, react), true);
});

test('changes apply in any order of arrival', async () => {
  const lib = await load();
  const early = target(lib);
  lib.applyEntry(early, { type: 'edit', userId: 'author' }, 4);
  const deleted = lib.applyEntry(early, { type: 'delete', userId: 'a' }, 6);
  const late = target(lib);
  lib.applyEntry(late, { type: 'delete', userId: 'a' }, 6);
  lib.applyEntry(late, { type: 'edit', userId: 'author' }, 4);
  assert.deepEqual(deleted.positions, [1, 4]);
  assert.deepEqual(late.edits, early.edits);
  assert.equal(late.deleted, early.deleted);
  const stale = lib.applyEntry(late, { type: 'restore', userId: 'a' }, 5);
  assert.equal(stale.changed, false);
  const restored = lib.applyEntry(late, { type: 'restore', userId: 'a' }, 7);
  assert.deepEqual(restored.positions, [1, 4]);
});

test('direct changes use signed order independently of position', async () => {
  const lib = await load();
  const changes = [
    ['react', 'a', 9, 'x'],
    ['react', 'a', 8, 'z'],
    ['vote', 'a', 2, 'x'],
    ['vote', 'a', 2, 'y'],
    ['pin', 'a', 1, 'z'],
    ['unpin', 'a', 2, 'a'],
    ['pin', 'b', 0, 'b'],
  ];
  const apply = (items) => {
    const state = target(lib);
    for (const [i, [type, userId, seen, opId]] of items.entries()) {
      const change = { type, userId, seen, opId, scope: 'direct:pair' };
      lib.applyEntry(state, change, i + 2);
    }
    const id = (seq) => items[seq - 2][3];
    return [id(state.react.a), id(state.vote.a), id(state.pinAt), state.pinned];
  };
  for (const order of [changes, changes.toReversed()]) {
    assert.deepEqual(apply(order), ['x', 'y', 'b', true]);
  }
});

test('between accounts the later bounded pin time wins', async () => {
  const lib = await load();
  const { settleDirect } = await import(`${STATIC}direct-changes.js`);
  const chat = 'direct:pair';
  const period = 1_700_000_100_000;
  const ahead = period + 5 * 60 * 1000;
  const top = 'zzzzzzzzzzzzzzzzzzzzzw';
  const pin = (type, opId, userId, seq, at, seen = 0) => ({
    ...{ type, opId, userId, seq, seen, chat, period },
    body: { at },
  });
  const settle = (changes) => {
    const state = target(lib, 'a');
    settleDirect(state, changes);
    return state.pinned;
  };
  const far = pin('unpin', top, 'b', 2, Number.MAX_SAFE_INTEGER);
  const own = pin('pin', 'AAAAAAAAAAAAAAAAAAAAAA', 'a', 3, ahead);
  assert.equal(settle([far, own]), false);
  const later = pin('pin', 'AAAAAAAAAAAAAAAAAAAAAB', 'a', 4, ahead + 1, 1);
  assert.equal(settle([far, own, later]), false);
  const next = { ...later, seq: 5, period: period + 60000 };
  assert.equal(settle([far, own, next]), true);
  const old = pin('unpin', top, 'b', 2, period - 1);
  assert.equal(settle([old, own]), true);
  const equal = pin('unpin', top, 'b', 2, ahead);
  assert.equal(settle([equal, own]), false);
  assert.equal(lib.boundedTime(ahead + 9, 0, period), ahead);
  assert.equal(lib.boundedTime(1, period), 1);
});

const rule = (lib, roles, owners, author, change) =>
  lib.membersRule({ roles: new Map(Object.entries(roles)), owners }, author, {
    prior: 0,
    add: change.add ?? [],
    remove: change.remove ?? [],
  });

test('the table of roles in a members entry', async () => {
  const lib = await load();
  const roles = { o: 'owner', a: 'admin', m: 'member', r: 'reader' };
  const add = (userId, role) => ({ add: [{ userId, role }] });
  const cases = [
    { by: 'o', change: add('x', 'admin'), code: '' },
    { by: 'o', change: add('x', 'owner'), code: '' },
    { by: 'a', change: add('x', 'member'), code: '' },
    { by: 'a', change: add('x', 'reader'), code: '' },
    { by: 'a', change: add('x', 'admin'), code: 'entry/role' },
    { by: 'a', change: { remove: ['o'] }, code: 'entry/role' },
    { by: 'a', change: { remove: ['m'] }, code: '' },
    { by: 'm', change: add('x', 'member'), code: 'entry/role' },
    { by: 'm', change: { remove: ['m'] }, code: '' },
    { by: 'r', change: { remove: ['r'] }, code: '' },
    { by: 'r', change: { remove: ['m'] }, code: 'entry/role' },
    { by: 'o', change: { remove: ['nobody'] }, code: 'entry/member' },
    { by: 'o', change: { remove: ['o'] }, code: 'entry/owner' },
    { by: 'x', change: add('y', 'member'), code: 'entry/role' },
  ];
  for (const { by, change, code } of cases) {
    const result = rule(lib, roles, 1, by, change);
    assert.equal(result.code, code, `${by} ${JSON.stringify(change)}`);
  }
  const two = rule(lib, roles, 1, 'o', add('a', 'owner'));
  assert.deepEqual(two, { code: '', owners: 2 });
});

test('the first members entry adds its author as owner', async () => {
  const lib = await load();
  const founder = { add: [{ userId: 'f', role: 'owner' }] };
  assert.deepEqual(rule(lib, {}, 0, 'f', founder), { code: '', owners: 1 });
  const other = { add: [{ userId: 'g', role: 'owner' }] };
  assert.equal(rule(lib, {}, 0, 'f', other).code, 'entry/role');
  const member = { add: [{ userId: 'f', role: 'member' }] };
  assert.equal(rule(lib, {}, 0, 'f', member).code, 'entry/role');
});
