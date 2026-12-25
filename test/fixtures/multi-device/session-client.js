'use strict';

const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');
const build = require('./account-build.js');

const ADMIN = 'XXII_TEST_ADMIN';

let admin = null;

// An account rebuilt from its events: the server and the tests in it
// know the same administrator as the harness that started them
const userOf = async (lib, tag, texts) => {
  const state = await lib.list.replay(texts);
  const device = await build.deviceOf(lib, `${tag}-a`, `${tag} laptop`);
  return {
    tag,
    userId: state.userId,
    devices: { a: device },
    texts: () => texts.slice(),
    state: () => state,
  };
};

const adminOf = async () => {
  const lib = await build.load();
  const given = process.env[ADMIN];
  if (given) return userOf(lib, build.NODE_ADMIN, JSON.parse(given));
  const user = await build.createAdmin(lib);
  process.env[ADMIN] = JSON.stringify(user.texts());
  return user;
};

const nodeAdmin = () => {
  admin ??= adminOf();
  return admin;
};

const refused = () => {
  const error = new Error('No established session');
  error.code = 'EPROTECTION';
  return error;
};

const createSession = (options = {}) => {
  const { state = 'established' } = options;
  const secret = options.secret ?? randomBytes(32);
  const protection = { endpoint: { state } };
  const exportBinding = async (label, context = new Uint8Array(0)) => {
    if (protection.endpoint.state !== 'established') throw refused();
    const mac = createHmac('sha256', secret);
    mac.update(label).update('\0').update(context);
    return new Uint8Array(mac.digest());
  };
  return { protection, exportBinding };
};

// The signed descriptor a device presents when it signs in
const descriptorOf = async (device) => {
  const records = await import(`${build.STATIC}identity-records.js`);
  return records.signDescriptor(device.descriptor, device.keys.signPrivate);
};

const channelOf = async (auth, client, challenge) => {
  const { challengeId } = await auth.readChallenge(challenge);
  const context = auth.channelContext(challengeId);
  return client.exportBinding(auth.AUTH_CHANNEL, context);
};

// The session of the application that Metacom keeps for a client
const SESSION = {
  session: null,
  initializeSession(token, data = {}) {
    this.session = { token, state: data };
    return true;
  },
  finalizeSession() {
    const isHeld = this.session !== null;
    this.session = null;
    return isHeld;
  },
};

const createClient = (source) => {
  const events = [];
  const listeners = [];
  const on = (name, listener) => listeners.push(listener);
  const emit = (name, data) => events.push({ name, data });
  const close = () => {
    for (const listener of listeners) listener();
  };
  const client = { events, source, on, emit, close };
  return { ...client, ...SESSION, ...createSession() };
};

const createLogin = ({ domain, protocol, origin, network, isRefused }) => {
  const clients = [];
  let helpers = 0;
  let chief = null;
  const signIn = async (client, user, label) => {
    const { challenge } = await domain.auth.challenge(client, {
      protocol: 1,
      suite: 'xxii-md-v1',
      origin,
    });
    const device = user.devices[label];
    const given = await protocol.answerChallenge({
      challenge,
      channel: await channelOf(protocol, client, challenge),
      keys: { deviceId: device.deviceId, ...device.keys },
      descriptor: await descriptorOf(device),
      userId: user.userId,
      events: user.texts(),
    });
    const answer = { response: given.text };
    const principal = await domain.auth.authenticate(client, answer);
    const reason = `${principal?.code} ${principal?.cause ?? ''}`;
    assert.ok(!isRefused(principal), reason);
    return client;
  };
  const helper = (user, label) => {
    helpers++;
    return signIn(createClient(`${network}.0.${helpers}`), user, label);
  };
  const decide = async (user, action) => {
    chief ??= nodeAdmin().then((account) => helper(account, 'a'));
    const args = { userId: user.userId };
    const item = await domain.admission.decide(await chief, args, action);
    assert.ok(!isRefused(item), item?.code);
    return item;
  };
  const accept = async (user) => {
    await domain.admission.load();
    if (domain.admission.serves({ userId: user.userId })) return;
    const known = domain.admission.records.has(user.userId);
    if (!known) {
      const [label] = Object.keys(user.devices);
      const client = await helper(user, label);
      const view = await domain.admission.request(client, {});
      assert.ok(!isRefused(view), view?.code);
    }
    await decide(user, 'accept');
  };
  const login = async (user, label, options = {}) => {
    if (options.accept !== false) await accept(user);
    const client = createClient(`${network}.${clients.length + 1}`);
    clients.push(client);
    return signIn(client, user, label);
  };
  return { clients, login, accept, decide, nodeAdmin };
};

const patch = (target, values) => {
  const previous = {};
  for (const key in values) {
    previous[key] = target[key];
    target[key] = values[key];
  }
  return () => Object.assign(target, previous);
};

module.exports = {
  descriptorOf,
  SESSION,
  createSession,
  createClient,
  createLogin,
  channelOf,
  patch,
  nodeAdmin,
};
