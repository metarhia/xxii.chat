'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const OWN = 'a1'.repeat(32);
const OTHER = 'b2'.repeat(32);
const THIRD = 'c3'.repeat(32);
const DEVICE = 'd4'.repeat(32);
const OPEN = `chat:ordinary:${'A'.repeat(22)}`;
const CLOSED = `chat:closed:${'B'.repeat(21)}A`;
const DIRECT = `direct:${OWN}_${OTHER}`;
const PERSONAL = `personal:${OWN}`;
const FILE = 'e'.repeat(64);
const EARLY = `${'E'.repeat(21)}A`;
const LATE = `${'F'.repeat(21)}A`;
const UNKNOWN = `${'G'.repeat(21)}A`;
const OWN_NEW = `${'H'.repeat(21)}A`;
const SEQS = new Map([
  [EARLY, 4],
  [LATE, 12],
]);

const setup = async (options = {}) => {
  const { createFileRights } =
    await import('../application/static/file-rights.js');
  const world = {
    local: { userId: OWN, deviceId: 'd0'.repeat(32) },
    roster: new Map([[THIRD, { role: 'member', since: 10 }]]),
    rosters: new Map(),
    devices: new Map([[DEVICE, options.kind ?? 'full']]),
    blocked: new Set(),
    pending: new Set(),
    asked: [],
  };
  const lists = {
    member: async (chat, userId) =>
      (world.rosters.get(chat) ?? world.roster).get(userId) ?? null,
    seqOf: async (chat, operation) => SEQS.get(operation) ?? null,
  };
  const authorize = createFileRights({
    local: () => world.local,
    lists: () => (world.local ? lists : null),
    peerOf: async (userId, device) => {
      world.asked.push({ userId, device });
      const kind = world.devices.get(device);
      return kind ? { userId, kind } : null;
    },
    isBlocked: async (userId) => world.blocked.has(userId),
    isPending: async ({ operation }) => world.pending.has(operation),
  });
  const may = (userId, scope, operation = LATE, blob = FILE) =>
    authorize({ device: DEVICE, userId, scope, operation, blob });
  return { world, may };
};

test('a group gives files to the accounts of its verified roster', async () => {
  const { world, may } = await setup();
  assert.equal(await may(THIRD, OPEN), true);
  assert.equal(await may(OTHER, OPEN), false);
  assert.deepEqual(world.asked.at(-1), { userId: OTHER, device: DEVICE });
  world.roster.delete(THIRD);
  assert.equal(await may(THIRD, OPEN), false);
});

test('a closed group newcomer gets no file from before joining', async () => {
  const { world, may } = await setup();
  assert.equal(await may(THIRD, CLOSED, LATE), true);
  assert.equal(await may(THIRD, CLOSED, EARLY), false);
  assert.equal(await may(THIRD, CLOSED, UNKNOWN), false);
  assert.equal(await may(THIRD, OPEN, EARLY), true);
  world.pending.add(OWN_NEW);
  assert.equal(await may(THIRD, CLOSED, OWN_NEW), true);
  assert.equal(await may(OTHER, CLOSED, OWN_NEW), false);
});

test('a file forwarded after joining is given by that entry only', async () => {
  const { world, may } = await setup();
  assert.equal(await may(THIRD, CLOSED, LATE, FILE), true);
  assert.equal(await may(THIRD, CLOSED, EARLY, FILE), false);
  world.roster.set(THIRD, { role: 'member', since: 2 });
  assert.equal(await may(THIRD, CLOSED, EARLY, FILE), true);
});

test('files are never given for a bare digest', async () => {
  const { world, may } = await setup();
  assert.equal(await may(THIRD, OPEN, null), false);
  assert.equal(await may(THIRD, OPEN, 'x'), false);
  assert.equal(await may(THIRD, OPEN, LATE, null), false);
  assert.equal(await may(THIRD, OPEN, LATE, 'x'), false);
  assert.deepEqual(world.asked, []);
});

test('a storage device keeps group files but reads no personal', async () => {
  const { may } = await setup({ kind: 'storage' });
  assert.equal(await may(THIRD, CLOSED), true);
  assert.equal(await may(THIRD, OPEN), true);
  assert.equal(await may(OWN, PERSONAL), false);
});

test('direct and personal files keep their accounts', async () => {
  const { world, may } = await setup();
  assert.equal(await may(OTHER, DIRECT), true);
  assert.equal(await may(THIRD, DIRECT), false);
  assert.equal(await may(OWN, PERSONAL), true);
  assert.equal(await may(OTHER, PERSONAL), false);
  world.blocked.add(OTHER);
  assert.equal(await may(OTHER, DIRECT), false);
  world.devices.clear();
  assert.equal(await may(OWN, PERSONAL), false);
});

test('a direct contact gets a common group, not one it left', async () => {
  const { world, may } = await setup();
  const member = { role: 'member', since: 1 };
  world.rosters.set(OPEN, new Map([[OTHER, member]]));
  world.rosters.set(CLOSED, new Map([[OTHER, member]]));
  assert.equal(await may(OTHER, DIRECT), true);
  assert.equal(await may(OTHER, OPEN), true);
  assert.equal(await may(OTHER, CLOSED), true);
  world.rosters.get(CLOSED).delete(OTHER);
  assert.equal(await may(OTHER, CLOSED), false);
  assert.equal(await may(OTHER, OPEN), true);
});

test('nothing is given while the account is locked', async () => {
  const { world, may } = await setup();
  world.local = null;
  assert.equal(await may(THIRD, OPEN), false);
  assert.deepEqual(world.asked, []);
});
