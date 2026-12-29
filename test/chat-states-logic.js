'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { open } = require('globalstorage');

const STATIC = '../application/static/';
const load = () => import(`${STATIC}chat-states.js`);

const storeOf = async (t) => {
  const { productSchema } = await import(`${STATIC}storage-schema.js`);
  const { storageProducts } = await import(`${STATIC}storage-products.js`);
  const storage = await open({ memory: true, schema: productSchema });
  t.after(() => storage.close());
  return { storage, products: storageProducts(storage) };
};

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

test('only the latest choice stays on a message', async () => {
  const lib = await load();
  const state = target(lib);
  const changes = [];
  const past = new Set();
  for (let i = 0; i < 3000; i++) {
    const type = i % 2 ? 'react' : 'vote';
    const userId = String(i % 3);
    changes.push({ type, userId, seq: i * 13 + 2 });
  }
  const apply = (change) => {
    const result = lib.applyEntry(state, change, change.seq);
    if (result.past) past.add(result.past);
  };
  for (const change of changes) apply(change);
  for (const change of changes.toReversed()) apply(change);
  assert.equal(Object.hasOwn(state, 'past'), false);
  const current = lib.namedOf(state).filter((seq) => seq > 0);
  assert.equal(current.length, 6);
  assert.equal(past.size, changes.length - 6);
  assert.deepEqual(
    [...past],
    changes.slice(0, -6).map(({ seq }) => seq),
  );
});

test('a late direct reaction indexes the losing signed choice', async () => {
  const lib = await load();
  const state = target(lib);
  const scope = 'direct:pair';
  const first = { scope, type: 'react', userId: 'a', seen: 7, opId: 'g' };
  lib.applyEntry(state, first, 10);
  const same = lib.applyEntry(state, first, 10);
  assert.equal(same.past, undefined);
  const loser = { ...first, seen: 5, opId: 'f' };
  assert.equal(lib.applyEntry(state, loser, 20).past, 20);
  const winner = { ...first, opId: 'h' };
  assert.equal(lib.applyEntry(state, winner, 5).past, 10);
  assert.deepEqual(state.react, { a: 5 });
});

test('sparse changes survive replay and a failed erasure', async (t) => {
  const { storage, products } = await storeOf(t);
  const past = await import(`${STATIC}chat-past.js`);
  const scope = 'local:chat-state:test';
  const positions = Array.from({ length: 200 }, (_, i) => i * 503 + 2);
  const args = [products, scope, 'a'];
  await past.savePast(...args, positions);
  await past.savePast(...args, positions.toReversed());
  await past.savePast(products, scope, 'b', [3, 7]);
  const all = async (target) => {
    const found = [];
    for await (const row of past.pastOf(storage, scope, target)) {
      found.push(...row.seqs);
    }
    return found.sort((a, b) => a - b);
  };
  assert.deepEqual(await all('a'), positions);
  const erased = new Set();
  const erase = async (seq) => erased.add(seq);
  const interrupted = async (seq) => {
    if (erased.size === 80) throw new Error('No space');
    await erase(seq);
  };
  const below = positions[175];
  await assert.rejects(past.dropPast(storage, ...args, below, interrupted));
  await past.dropPast(storage, ...args, below, erase);
  const sorted = [...erased].sort((a, b) => a - b);
  assert.deepEqual(sorted, positions.slice(0, 175));
  assert.deepEqual(await all('a'), positions.slice(175));
  assert.deepEqual(await all('b'), [3, 7]);
});

test('a copy erases old votes and reactions, even late ones', async (t) => {
  const { storage, products } = await storeOf(t);
  const { createChatChanges } = await import(`${STATIC}chat-changes.js`);
  const chat = 'chat:open:AAAAAAAAAAAAAAAAAAAAAA';
  const node = await storeOf(t);
  const log = node.storage.entryLog('chat-entry', chat);
  const copy = storage.entryCopy('chat-entry', chat);
  const listed = [];
  const add = (type, target = '') => {
    const operation = String(listed.length + 1);
    const header = { type, userId: 'a', target, opId: operation };
    listed.push({ operation, content: { header } });
  };
  add('message');
  add('react', '1');
  add('vote', '1');
  add('message');
  add('vote', '4');
  add('react', '1');
  add('vote', '1');
  add('delete', '1');
  add('restore', '1');
  add('vote', '1');
  add('react', '1');
  add('delete', '1');
  await log.append(listed);
  const page = await log.read({ after: 0, limit: 12 });
  await copy.store(page);
  const errors = [];
  const changes = createChatChanges({
    storage,
    products,
    report: (error) => errors.push(error),
    lockOf: () => (task) => task(),
    copyOf: () => copy,
    dropRecord: products.delete,
    parsedOf: (entry) => entry.content,
    checkEntry: async (current, scope, entry) => entry.content,
  });
  const current = {};
  const learn = (...positions) => {
    const entries = positions.map((seq) => ({
      ...page.entries[seq - 1],
      period: 1,
    }));
    return changes.learnChanges(current, chat, entries);
  };
  const erased = async () => {
    const { entries } = await copy.read({ after: 0, limit: 12 });
    return entries.filter((entry) => entry.erased).map((entry) => entry.seq);
  };
  await learn(1, 4, 5, 6, 7, 8, 9);
  await learn(2, 2);
  await changes.sweepDue(current);
  assert.deepEqual(await erased(), []);
  await learn(12, 10, 11, 6);
  const state = await changes.readState(chat, '1');
  assert.equal(Object.hasOwn(state, 'past'), false);
  await changes.sweepDue(current);
  assert.deepEqual(await erased(), [1, 2, 6, 7, 10, 11]);
  await learn(3, 3);
  await changes.sweepDue(current);
  assert.deepEqual(await erased(), [1, 2, 3, 6, 7, 10, 11]);
  assert.deepEqual(errors, []);
  const left = await storage.query({ entity: 'chat-change', limit: 10 });
  assert.equal(left.items.length, 0);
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
