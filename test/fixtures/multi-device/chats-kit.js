'use strict';

const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const build = require('./account-build.js');
const session = require('./session-client.js');

const STATIC = '../../../application/static/';
const ORIGIN = 'https://chat.example';

const createKit = async ({ domain, network, isRefused }) => {
  const lib = await build.load();
  const entry = await import(`${STATIC}chat-entry.js`);
  const keys = await import(`${STATIC}list-keys.js`);
  const scopes = await import(`${STATIC}scopes.js`);
  const record = await import(`${STATIC}conversation-record.js`);
  const protocol = await import(`${STATIC}auth.js`);
  const personal = await import(`${STATIC}personal-list.js`);
  const options = { domain, protocol, origin: ORIGIN, network, isRefused };
  const logins = session.createLogin(options);

  const ok = (value) => {
    assert.ok(!isRefused(value), `${value?.code} ${value?.cause}`);
    return value;
  };

  const isCode = (value, code) => {
    assert.ok(isRefused(value), `${code} expected`);
    assert.strictEqual(value.code, code);
  };

  // Bytes the node holds, as an upload leaves them
  const store = async (storage, bytes) => {
    const size = bytes.length;
    const draft = await storage.binary.open({ namespace: 'files', size });
    await draft.write(bytes, 0);
    const binary = await draft.seal();
    await draft.close();
    return binary;
  };

  const signer = (user, label) => {
    const device = user.devices[label];
    const { deviceId } = device;
    const { userId } = user;
    return { userId, deviceId, signPrivate: device.keys.signPrivate };
  };

  // Bodies made in the sandbox of a test come from another realm
  const write = async (user, label, fields) => {
    const body = structuredClone(fields.body);
    const signed = signer(user, label);
    const made = await entry.createListEntry({ ...signed, ...fields, body });
    return made.text;
  };

  // `key` is `{ commit, material }`, as `keysFor` gives it
  const seal = async (user, label, key, fields) => {
    const body = structuredClone(fields.body);
    const signed = signer(user, label);
    const options = { ...signed, ...fields, body, key };
    const made = await entry.sealListEntry(options);
    return made.text;
  };

  // A `keys` entry for these accounts at their current numbers
  const keysFor = async (user, label, scope, members, broken = '') => {
    const named = members.map((member) => {
      const state = member.state();
      const { userId, number } = state;
      return { userId, number, public: state.public };
    });
    const made = await keys.makeChatKey(scope, named, broken);
    const text = await write(user, label, {
      scope,
      type: 'keys',
      body: made.body,
    });
    const key = { commit: made.body.commit, material: made.key };
    return { text, key, body: made.body };
  };

  const message = (content) => ({ content, nick: 'tester', timestamp: 1 });

  // Personal entries at the account's number; the node opens none, so the
  // keys are random
  const personalKeys = { nameKey: randomBytes(32), material: randomBytes(32) };
  const personalEntry = async (user, label, fields) => {
    const signed = signer(user, label);
    const { number } = user.state();
    const given = structuredClone(fields);
    const options = { ...signed, number, ...personalKeys, ...given };
    if (given.type === 'checkpoint') return personal.createCheckpoint(options);
    const stamp = personal.stampOf(1, signed.deviceId);
    const state = personal.changeOf({ value: given.value ?? 1 }, stamp);
    return personal.createPersonalEntry({ ...options, state });
  };
  const liveOf = (pairs) => personal.liveOf(new Map(pairs));

  // An account event signed as given, without the checks of account-list:
  // for events the node must refuse
  const signEvent = async (device, fields) => {
    const { canonicalText, b64u } = lib.canonical;
    const body = structuredClone(fields);
    const max = lib.list.EVENT_MAX_BYTES;
    const { signPrivate } = device.keys;
    const sig = await lib.suite.sign(signPrivate, 'event', body, max);
    return canonicalText({ ...body, sig: b64u(sig) });
  };

  // A signature over fields made in the sandbox of a test
  const signWith = async (key, purpose, fields, max = 2048) => {
    const body = structuredClone(fields);
    return lib.canonical.b64u(await lib.suite.sign(key, purpose, body, max));
  };

  const direct = async (left, right) => {
    const one = await logins.login(left, 'a');
    const two = await logins.login(right, 'a');
    const { fingerprint, replica } = await domain.auth.identity();
    const home = { endpoint: ORIGIN, fingerprint, replica };
    const author = (user) => {
      const { seq, head } = user.state();
      return { ...signer(user, 'a'), home, seq, head };
    };
    const asked = await record.createRequest({
      ...author(left),
      peer: right.userId,
      peerHome: home,
    });
    const sent = await domain.conversation.request(one, { text: asked.text });
    if (isRefused(sent)) throw new Error(`request: ${sent.code}`);
    const accepted = await record.createAccept({
      ...author(right),
      request: asked,
    });
    const answer = { text: accepted.text };
    const done = await domain.conversation.accept(two, answer);
    if (isRefused(done)) throw new Error(`accept: ${done.code}`);
    const id = lib.ids.conversationIdOf(left.userId, right.userId);
    return { scope: scopes.directScope(id), clients: [one, two] };
  };

  // Account events the node has not seen, sent from the administrator
  // device; the first sign-in founds the list
  const publish = async (owner) => {
    const client = await logins.login(owner, owner.adminLabel ?? 'a');
    const record = await domain.accounts.recordOf(owner.userId);
    const events = owner.texts().slice(record.seq);
    if (events.length === 0) return;
    const { userId } = owner;
    const done = await domain.accounts.append(client, { userId, events });
    if (isRefused(done)) throw new Error(`account/append: ${done.code}`);
  };

  const add = async (owner, label, kind = 'full') => {
    const device = await owner.add(label, kind);
    await publish(owner);
    return device;
  };

  const remove = async (owner, label) => {
    await owner.remove(label);
    await publish(owner);
  };

  const user = (tag) => build.createUser(lib, tag);
  const randomId = () => lib.ids.randomId();

  // A `chat:` scope and the founding that gives its id
  const foundingOf = async (owner, { mode, writers = 'all' }) => {
    const salt = lib.canonical.b64u(lib.suite.randomBytes(16));
    const founding = { mode, writers, founder: owner.userId, salt };
    const id = await entry.chatIdOf(founding);
    return { scope: `chat:${mode}:${id}`, founding };
  };

  // The first entry of a `chat:` list: the owner and `add`, pairs of an
  // account and its role
  const found = async (owner, label, { mode, writers, add = [] }) => {
    const { scope, founding } = await foundingOf(owner, { mode, writers });
    const pairs = [[owner, 'owner'], ...add];
    const members = pairs.map(([user, role]) => ({
      userId: user.userId,
      role,
    }));
    const byUser = (left, right) => (left.userId < right.userId ? -1 : 1);
    const body = { prior: 0, add: members.sort(byUser), remove: [], founding };
    const text = await write(owner, label, { scope, type: 'members', body });
    return { scope, text, founding };
  };

  return {
    lib,
    entry,
    keys,
    ...logins,
    ok,
    isCode,
    store,
    user,
    publish,
    add,
    remove,
    randomId,
    foundingOf,
    found,
    signer,
    write,
    seal,
    keysFor,
    message,
    personalEntry,
    liveOf,
    signEvent,
    signWith,
    direct,
  };
};

module.exports = { ORIGIN, createKit };
