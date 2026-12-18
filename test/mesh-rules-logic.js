'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../application/static/mesh-rules.js');

const A = 'a'.repeat(64);
const B = 'b'.repeat(64);
const C = 'c'.repeat(64);
const DIRECT = `direct:${A}_${B}`;
const GROUP = `chat:ordinary:${'g'.repeat(22)}`;
const OTHER = `chat:closed:${'Q'.repeat(22)}`;
const OPEN = `chat:open:${'w'.repeat(22)}`;

const hexOf = (n) => n.toString(16).padStart(64, '0');

const deviceOf = (n, userId, status = 'online') => ({
  peer: hexOf(n),
  userId,
  status,
});

test('a scope names the accounts a link may join', async () => {
  const { meshScope, admits, accountScope } = await load();
  assert.deepEqual(meshScope(DIRECT).users, [A, B]);
  assert.equal(meshScope(GROUP).kind, 'group');
  assert.equal(meshScope(accountScope(A)).kind, 'account');
  const invalid = ['hosted:chat:general', `direct:${B}_${A}`, 'x', null];
  for (const text of invalid) assert.equal(meshScope(text), null);
  assert.equal(meshScope(`group:closed:${'h'.repeat(22)}`), null);
  const chat = `chat:closed:${'Q'.repeat(22)}`;
  assert.deepEqual(meshScope(chat), { text: chat, kind: 'group', users: null });
  assert.equal(meshScope(`chat:ordinary:${'Q'.repeat(22)}`).kind, 'group');
  assert.equal(meshScope(`chat:open:${'Q'.repeat(22)}`), null);
  const local = { userId: A };
  assert.equal(admits(DIRECT, local, B), true);
  assert.equal(admits(DIRECT, local, C), false);
  assert.equal(admits(`direct:${B}_${C}`, { userId: C }, A), false);
  assert.equal(admits(accountScope(A), local, A), true);
  assert.equal(admits(accountScope(A), local, B), false);
  assert.equal(admits(accountScope(B), { userId: B }, A), false);
  const member = { role: 'member', since: 1 };
  assert.equal(admits(GROUP, local, C), false);
  assert.equal(admits(GROUP, local, C, member), true);
  assert.equal(admits(DIRECT, null, B), false);
});

test('the plan keeps own devices, open and recent chats', async () => {
  const { planLinks, LIMITS, LINK_LIMIT, accountScope } = await load();
  assert.equal(LINK_LIMIT, 30);
  const local = { userId: A, deviceId: hexOf(0) };
  const own = Array.from({ length: 9 }, (_, i) => deviceOf(i + 1, A));
  own.push(deviceOf(20, A, 'offline'));
  const people = Array.from({ length: 10 }, (_, i) => hexOf(100 + i));
  const scopes = people.map((user) => {
    const [low, high] = [A, user].toSorted();
    return `direct:${low}_${high}`;
  });
  const lists = new Map([[accountScope(A), own]]);
  people.forEach((user, i) => {
    const devices = [0, 1, 2].map((n) => deviceOf(200 + i * 3 + n, user));
    lists.set(scopes[i], [deviceOf(0, A), ...devices]);
  });
  const members = [C, B, hexOf(300), hexOf(301), hexOf(302), hexOf(303)];
  lists.set(
    GROUP,
    members.flatMap((user, i) => [
      deviceOf(400 + i * 2, user),
      deviceOf(401 + i * 2, user),
    ]),
  );
  lists.set(OTHER, [deviceOf(500, C), deviceOf(501, hexOf(302))]);
  const plan = planLinks({
    local,
    screen: [scopes[9], GROUP],
    recent: scopes,
    demand: [OTHER],
    lists,
    members: new Map([
      [GROUP, new Set(members)],
      [OTHER, new Set([C, hexOf(302)])],
    ]),
  });
  const reasons = [...plan.values()].map((entry) => entry.reason);
  const count = (reason) => reasons.filter((name) => name === reason).length;
  assert.equal(count('account'), LIMITS.own);
  assert.equal(count('direct'), LIMITS.accounts * LIMITS.devices);
  assert.equal(count('group'), LIMITS.group);
  assert.equal(count('demand'), 2);
  assert.ok(plan.size <= LINK_LIMIT);
  assert.equal(plan.has(hexOf(20)), false);
  assert.equal(plan.has(local.deviceId), false);
  const directs = [...plan.values()].filter((e) => e.reason === 'direct');
  const accounts = new Set(directs.map((entry) => entry.userId));
  assert.equal(accounts.size, LIMITS.accounts);
  assert.ok(accounts.has(people[9]));
  assert.equal(accounts.has(people[8]), false);
  const grouped = [...plan.values()].filter((e) => e.reason === 'group');
  assert.equal(new Set(grouped.map((entry) => entry.userId)).size, 4);
  assert.ok(grouped.every((entry) => entry.scope === GROUP));
});

test('members linked for another reason reach the group', async () => {
  const { planLinks, LIMITS } = await load();
  const local = { userId: A, deviceId: hexOf(0) };
  const others = [C, hexOf(300), hexOf(301), hexOf(302), hexOf(303)];
  const group = [deviceOf(10, B), deviceOf(11, B)];
  others.forEach((user, i) => group.push(deviceOf(20 + i, user)));
  const lists = new Map([
    [DIRECT, [deviceOf(10, B), deviceOf(11, B)]],
    [GROUP, group],
  ]);
  const linked = new Set([hexOf(24)]);
  const members = new Map([[GROUP, new Set([B, ...others])]]);
  const input = { local, screen: [DIRECT, GROUP], lists, members, linked };
  const plan = planLinks(input);
  const grouped = [...plan].filter(([, entry]) => entry.reason === 'group');
  assert.equal(grouped.length, LIMITS.group - 1);
  assert.ok(grouped.every(([, entry]) => entry.userId !== B));
  assert.equal(plan.get(hexOf(24))?.reason, 'group');
  assert.equal(plan.get(hexOf(10)).reason, 'direct');
  const alone = planLinks({ ...input, screen: [GROUP] });
  const reasons = [...alone.values()].map((entry) => entry.reason);
  assert.deepEqual(reasons, ['group', 'group', 'group', 'group']);
  assert.equal(alone.get(hexOf(24))?.reason, 'group');
});

test('a group links only accounts of the verified roster', async () => {
  const { planLinks } = await load();
  const local = { userId: A, deviceId: hexOf(0) };
  const stranger = hexOf(900);
  const lists = new Map([[GROUP, [deviceOf(1, stranger), deviceOf(2, B)]]]);
  const input = { local, screen: [GROUP], demand: [GROUP], lists };
  assert.deepEqual([...planLinks(input).keys()], []);
  const members = new Map([[GROUP, new Set([B])]]);
  const plan = planLinks({ ...input, members });
  assert.deepEqual([...plan.keys()], [hexOf(2)]);
});

test('a stranger or a chat not accepted is refused', async () => {
  const { refusalOf, reasonOf, accountScope } = await load();
  const local = { userId: A };
  const counts = { account: 0, direct: 0, group: 0, demand: 0 };
  const accepted = new Set([DIRECT, GROUP]);
  const base = { local, accepted, kept: [DIRECT], counts };
  const ask = (scope, userId, extra = {}) =>
    refusalOf({ ...base, scope, userId, ...extra });
  assert.equal(ask(DIRECT, B), '');
  assert.equal(ask(DIRECT, C), 'mesh/scope');
  assert.equal(ask(accountScope(A), A), '');
  assert.equal(ask(accountScope(A), B), 'mesh/scope');
  const member = { role: 'member', since: 1 };
  assert.equal(ask(GROUP, C), 'mesh/scope');
  assert.equal(ask(GROUP, C, { member }), '');
  assert.equal(ask(OTHER, C, { member }), 'mesh/scope');
  assert.equal(ask('hosted:chat:general', B), 'mesh/scope');
  assert.equal(reasonOf(GROUP, [DIRECT]), 'demand');
  assert.equal(reasonOf(DIRECT, [DIRECT]), 'direct');
  const pair = { ...counts, devices: 2 };
  assert.equal(ask(DIRECT, B, { counts: pair }), 'mesh/limit');
  const full = { ...counts, demand: 4, direct: 16 };
  assert.equal(ask(GROUP, C, { member, counts: full }), 'mesh/limit');
  assert.equal(ask(DIRECT, B, { counts: full }), 'mesh/limit');
  assert.equal(ask(DIRECT, B, { kept: [], counts: full }), 'mesh/limit');
  assert.equal(ask(DIRECT, B, { kept: [], counts }), '');
});

test('mayRead follows the account, the kind and the roster', async () => {
  const { mayRead } = await load();
  const { personalScope } = await import('../application/static/scopes.js');
  const local = { userId: A };
  const own = { userId: A, kind: 'full' };
  const contact = { userId: B, kind: 'full' };
  const member = { role: 'reader', since: 6 };
  const check = (peer, chat, extra = null) =>
    mayRead({ local, peer, chat, member: extra });
  assert.equal(check(own, personalScope(A)), true);
  assert.equal(check(contact, personalScope(A)), false);
  assert.equal(check({ userId: A, kind: 'storage' }, personalScope(A)), false);
  assert.equal(check(own, OPEN), true);
  assert.equal(check(contact, OPEN), false);
  assert.equal(check(contact, DIRECT), true);
  assert.equal(check({ userId: C, kind: 'full' }, DIRECT), false);
  assert.equal(check(contact, GROUP), false);
  assert.equal(check(contact, GROUP, member), true);
  assert.equal(check(contact, OTHER, member), true);
  assert.equal(check(own, OTHER), false);
  assert.equal(check(contact, 'group:open:x'), false);
  const chat = `chat:ordinary:${'Q'.repeat(22)}`;
  assert.equal(check(contact, chat), false);
  assert.equal(check(contact, chat, member), true);
  assert.equal(check(contact, `chat:open:${'Q'.repeat(22)}`, member), false);
  assert.equal(mayRead({ local: null, peer: own, chat: GROUP }), false);
});

test('forced relay needs a TURN URL even with a STUN server', async () => {
  const { canConnect } = await load();
  const relay = (...urls) => ({
    iceTransportPolicy: 'relay',
    iceServers: urls.map((urls) => ({ urls })),
  });
  assert.equal(canConnect({ iceServers: [] }), true);
  assert.equal(canConnect(relay()), false);
  assert.equal(canConnect(relay('stun:localhost')), false);
  assert.equal(canConnect(relay('turn:localhost')), true);
  assert.equal(canConnect(relay(['stun:localhost', 'turns:localhost'])), true);
});
