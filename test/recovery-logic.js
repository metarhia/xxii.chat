'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const build = require('./fixtures/multi-device/account-build.js');
const fixture = require('./fixtures/multi-device/recovery.json');
const { codeOf: errorOf } = require('./fakes.js');

const STATIC = '../application/static/';

const setup = async () => {
  const lib = await build.load();
  lib.package = await import(`${STATIC}recovery.js`);
  lib.restore = await import(`${STATIC}account-recovery.js`);
  lib.records = await import(`${STATIC}identity-records.js`);
  const r1 = await build.recoveryOf(lib, 'recovery-secret-1');
  const r2 = await build.recoveryOf(lib, 'recovery-secret-2');
  return { lib, r1, r2 };
};

const storeOf = (user) => ({
  userId: user.userId,
  texts: () => user.texts(),
  periods: () => user.periods(),
  state: () => user.state(),
});

const ownerOf = (user) => ({
  useAccount: async (task) => task(storeOf(user)),
});

const freshOf = async (lib, tag) => {
  const user = await build.createUser(lib, tag);
  const device = user.devices.a;
  const { signPrivate } = device.keys;
  const { signDescriptor } = lib.records;
  const descriptor = await signDescriptor(device.descriptor, signPrivate);
  const enrolled = [];
  const own = {
    userId: user.userId,
    deviceId: device.deviceId,
    descriptor,
    enrolled: null,
  };
  const identity = {
    api: { identity: async () => own },
    useAccount: async (task) => task(storeOf(user)),
    use: async (task) => task({ signPrivate }),
    enroll: async (fields) => {
      enrolled.push(fields);
      return { userId: fields.genesis };
    },
  };
  return { user, device, identity, enrolled };
};

const accountOf = async (lib) => {
  const user = await build.createUser(lib, 'rec');
  await user.add('b', 'full', 2);
  await user.add('s', 'storage', 3);
  await user.add('c', 'full', 4);
  await user.rotate(5);
  const { exportPackage } = lib.package;
  const credential = await exportPackage(user.recovery().secret);
  const bundle = await lib.restore.exportAccount(ownerOf(user));
  return { user, credential, bundle };
};

const bundleOf = (texts, periods) => JSON.stringify({ v: 2, texts, periods });

const nodeOf = (lib, user) => {
  const audience = 'a'.repeat(64);
  const texts = user.texts();
  const periods = user.periods();
  const read = async (userId, signRead) => {
    const challenge = 'c'.repeat(22);
    const sig = await signRead({ userId, challenge, audience });
    const { recovery } = await lib.list.replay(texts, periods);
    const key = lib.canonical.unb64u(recovery.sign);
    const signature = lib.canonical.unb64u(sig, 64);
    const body = { userId, challenge, audience };
    const isValid = await lib.suite.verify(
      key,
      'account-read',
      body,
      signature,
      1024,
    );
    const isKnown = userId === user.userId;
    if (!isValid || !isKnown) {
      throw Object.assign(new Error('denied'), { code: 'account/denied' });
    }
    return async (after) => {
      const head = await lib.list.eventIdOf(texts.at(-1));
      const events = texts
        .map((text, i) => ({ seq: i + 1, period: periods[i], text }))
        .slice(after, after + 2);
      return { record: { seq: texts.length, head }, events };
    };
  };
  const sent = [];
  const send = async (userId, events) => {
    const state = await lib.list.replay(texts, periods);
    await lib.list.replay(events, [], state);
    sent.push({ userId, events });
    for (const text of events) {
      texts.push(text);
      periods.push(periods.at(-1) + 1);
    }
    return { head: await lib.list.eventIdOf(texts.at(-1)) };
  };
  return { read, send, sent, texts, periods };
};

const sender = () => {
  const sent = [];
  const send = async (userId, events) => {
    sent.push({ userId, events });
    return { head: '' };
  };
  return { sent, send };
};

test('recovery package round trips and tolerates copying noise', async () => {
  const { lib, r1, r2 } = await setup();
  const recovery = lib.package;
  const text = await recovery.exportPackage(r2.secret);
  assert.equal(text, fixture.packageCurrent);
  assert.match(text, /^XXII-RC1(-[A-Z2-7]{5}){12}$/);
  assert.deepEqual(await recovery.importPackage(text), r2.secret);
  const lower = ` ${text.toLowerCase()}\n`;
  assert.deepEqual(await recovery.importPackage(lower), r2.secret);
  const flat = text.replaceAll('-', ' ');
  assert.deepEqual(await recovery.importPackage(flat), r2.secret);
  assert.equal(await recovery.exportPackage(r1.secret), fixture.packageFirst);
  assert.equal(lib.canonical.hex(r2.secret), fixture.secretCurrent);
});

test('damaged recovery packages are rejected', async () => {
  const { lib } = await setup();
  const recovery = lib.package;
  const text = fixture.packageCurrent;
  const flip = (index) => {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const char = text[index];
    const other = alphabet[(alphabet.indexOf(char) + 1) % 32];
    return text.slice(0, index) + other + text.slice(index + 1);
  };
  const cases = {
    'package/checksum': flip(12),
    'package/label': text.replace('XXII-RC1', 'XXII-RC2'),
    'package/length': text.slice(0, -6),
    'package/alphabet': text.replace('A', '1'),
    'package/text': text + 'A'.repeat(300),
  };
  for (const [code, input] of Object.entries(cases)) {
    assert.equal(await errorOf(recovery.importPackage(input)), code, code);
  }
  const padding = `${text.slice(0, -1)}B`;
  const code = await errorOf(recovery.importPackage(padding));
  assert.ok(['package/padding', 'package/checksum'].includes(code));
  assert.equal(await errorOf(recovery.importPackage(7)), 'package/text');
});

test('the credential is separate from every device key', async () => {
  const { lib, r1, r2 } = await setup();
  const { hex } = lib.canonical;
  const user = await build.createUser(lib, 'sep');
  await user.add('b');
  const recoveryPublic = hex(r1.keys.sign.publicKey);
  const encPublic = hex(r1.keys.enc.publicKey);
  for (const device of Object.values(user.devices)) {
    assert.notEqual(hex(device.keys.signPublic), recoveryPublic);
    assert.notEqual(hex(device.keys.encKeys.publicKey), encPublic);
  }
  const { fingerprintOf } = lib.package;
  const fingerprint = await fingerprintOf(r1.keys.sign.publicKey);
  assert.match(fingerprint, /^([0-9a-f]{4} ){3}[0-9a-f]{4}$/);
  const other = await fingerprintOf(r2.keys.sign.publicKey);
  assert.notEqual(fingerprint, other);
});

test('rehearsal checks the credential against the account', async () => {
  const { lib } = await setup();
  const { rehearse, exportPackage } = lib.package;
  const user = await build.createUser(lib, 'reh');
  await user.rotate();
  const current = await exportPackage(user.recovery().secret);
  const state = user.state();
  const ok = await rehearse(current, state, true);
  assert.equal(ok.registered, true);
  assert.equal(ok.matchesSign, true);
  assert.equal(ok.matchesEnc, true);
  const old = await rehearse(fixture.packageFirst, state, true);
  assert.equal(old.matchesSign, false);
  assert.equal(old.matchesEnc, false);
  const bad = rehearse('XXII-RC1-AAAAA', state, true);
  assert.equal(await errorOf(bad), 'package/length');
  assert.deepEqual(user.state(), state);
});

test('an account without a recovery key exports no backup', async () => {
  const { lib } = await setup();
  const user = await build.createUser(lib, 'none');
  const unset = lib.restore.exportAccount(ownerOf(user));
  assert.equal(await errorOf(unset), 'recover/unavailable');
  await user.rotate();
  const text = await lib.restore.exportAccount(ownerOf(user));
  const periods = user.periods();
  assert.deepEqual(JSON.parse(text), { v: 2, texts: user.texts(), periods });
});

test('a fresh device recovers the account with the package', async () => {
  const { lib } = await setup();
  const { user, credential, bundle } = await accountOf(lib);
  const { a, b, s, c } = user.devices;
  const review = await lib.restore.reviewBackup({ args: { bundle } });
  const listed = review.devices.map((device) => device.deviceId);
  assert.deepEqual(listed, [a.deviceId, b.deviceId, s.deviceId, c.deviceId]);
  const admins = review.devices.map((device) => device.isAdmin);
  assert.deepEqual(admins, [true, false, false, false]);
  assert.equal(review.userId, user.userId);
  assert.equal(review.fresh, false);
  const fresh = await freshOf(lib, 'new');
  const { sent, send } = sender();
  const keep = [s.deviceId, b.deviceId];
  const expected = fresh.user.userId;
  const args = { bundle, credential, expected, keep };
  await lib.restore.recoverAccount({ identity: fresh.identity, send, args });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].userId, user.userId);
  const texts = [...user.texts(), ...sent[0].events];
  const state = await lib.list.replay(texts);
  assert.equal(state.admin, fresh.device.deviceId);
  const removedOf = (device) =>
    lib.list.deviceOf(state, device.deviceId).removed;
  assert.equal(removedOf(b), 0);
  assert.equal(removedOf(s), 0);
  assert.notEqual(removedOf(a), 0);
  assert.notEqual(removedOf(c), 0);
  assert.deepEqual(state.recovery, user.state().recovery);
  const [enrolled] = fresh.enrolled;
  assert.equal(enrolled.genesis, texts[0]);
  assert.deepEqual(enrolled.events, texts.slice(1));
  assert.deepEqual(enrolled.periods, [2, 3, 4, 5, 5]);
  assert.equal(enrolled.expected, expected);
  const { createSeeds } = await import(`${STATIC}account-seeds.js`);
  const seeds = await createSeeds({
    texts,
    deviceId: fresh.device.deviceId,
    keys: fresh.device.keys.encKeys,
  });
  const before = user.state().number;
  assert.deepEqual(await seeds.seed(before), user.seed());
  assert.equal(seeds.number, before + 1);
});

test('a recovery refuses wrong inputs before it sends', async () => {
  const { lib } = await setup();
  const { user, credential, bundle } = await accountOf(lib);
  const fresh = await freshOf(lib, 'bad');
  const { sent, send } = sender();
  const expected = fresh.user.userId;
  const base = { bundle, credential, expected, keep: [] };
  const run = (fields) => {
    const args = { ...base, ...fields };
    return lib.restore.recoverAccount({ identity: fresh.identity, send, args });
  };
  const cases = [
    [{ credential: fixture.packageFirst }, 'recover/credential'],
    [{ keep: [fresh.device.deviceId] }, 'recover/keep'],
    [{ expected: user.userId }, 'identity/changed'],
    [{ bundle: '{}' }, 'recover/bundle'],
    [{ bundle: bundleOf(user.texts().slice(1), [1, 1, 1, 1]) }],
    [{ bundle: bundleOf(fresh.user.texts(), [1]) }],
    [{ bundle: bundleOf(user.texts(), [1, 3, 2, 4, 5]) }],
    [{ bundle: bundleOf(user.texts(), [1]) }],
  ];
  for (const [fields, code = 'recover/bundle'] of cases) {
    assert.equal(await errorOf(run(fields)), code);
  }
  await fresh.user.add('b');
  assert.equal(await errorOf(run({})), 'recover/already-linked');
  assert.equal(sent.length, 0);
});

test('an old backup recovers through the node', async () => {
  const { lib } = await setup();
  const { user, credential, bundle } = await accountOf(lib);
  await user.add('d', 'full', 6);
  await user.remove('d', 7);
  const node = nodeOf(lib, user);
  const fresh = await freshOf(lib, 'late');
  const expected = fresh.user.userId;
  const args = { bundle, credential, expected, keep: [] };
  const { read, send } = node;
  const review = await lib.restore.reviewBackup({ read, args });
  assert.equal(review.fresh, true);
  await lib.restore.recoverAccount({
    identity: fresh.identity,
    send,
    read,
    args,
  });
  const texts = [...user.texts(), ...node.sent[0].events];
  const state = await lib.list.replay(texts);
  assert.equal(state.admin, fresh.device.deviceId);
  assert.deepEqual(fresh.enrolled[0].events, texts.slice(1));
});

test('the code and the account id are enough with the node', async () => {
  const { lib } = await setup();
  const { user, credential } = await accountOf(lib);
  const node = nodeOf(lib, user);
  const fresh = await freshOf(lib, 'bare');
  const { read, send } = node;
  const expected = fresh.user.userId;
  const args = { userId: user.userId, credential, expected, keep: [] };
  const review = await lib.restore.reviewBackup({ read, args });
  assert.equal(review.devices.length, 4);
  await lib.restore.recoverAccount({
    identity: fresh.identity,
    send,
    read,
    args,
  });
  assert.equal(node.sent.length, 1);
  const none = { userId: user.userId, expected, keep: [] };
  const task = lib.restore.recoverAccount({
    identity: fresh.identity,
    send,
    args: { ...none, credential },
  });
  assert.equal(await errorOf(task), 'recover/unavailable');
});

test('a replaced code reads nothing and recovers nothing', async () => {
  const { lib } = await setup();
  const { user, credential, bundle } = await accountOf(lib);
  await user.rotate(6);
  const node = nodeOf(lib, user);
  const fresh = await freshOf(lib, 'old');
  const { read, send } = node;
  const expected = fresh.user.userId;
  const bare = { userId: user.userId, credential, expected, keep: [] };
  const denied = lib.restore.recoverAccount({
    identity: fresh.identity,
    send,
    read,
    args: bare,
  });
  assert.equal(await errorOf(denied), 'account/denied');
  const stale = lib.restore.recoverAccount({
    identity: fresh.identity,
    send,
    read,
    args: { ...bare, bundle },
  });
  assert.equal(await errorOf(stale), 'entry/prior');
  assert.equal(node.sent.length, 0);
});

test('a recovery cut off after sending enrolls on a second try', async () => {
  const { lib } = await setup();
  const { user, credential } = await accountOf(lib);
  const node = nodeOf(lib, user);
  const fresh = await freshOf(lib, 'cut');
  const { read, send } = node;
  const expected = fresh.user.userId;
  const args = { userId: user.userId, credential, expected, keep: [] };
  const recover = () =>
    lib.restore.recoverAccount({ identity: fresh.identity, send, read, args });
  const { enroll } = fresh.identity;
  fresh.identity.enroll = async () => {
    throw new Error('crash');
  };
  await assert.rejects(recover(), { message: 'crash' });
  assert.equal(node.sent.length, 1);
  fresh.identity.enroll = enroll;
  await recover();
  assert.equal(node.sent.length, 1);
  const [done] = fresh.enrolled;
  assert.deepEqual([done.genesis, ...done.events], node.texts);
  assert.deepEqual(done.periods, node.periods.slice(1));
  const state = await lib.list.replay(node.texts, node.periods);
  assert.equal(state.admin, fresh.device.deviceId);
});
