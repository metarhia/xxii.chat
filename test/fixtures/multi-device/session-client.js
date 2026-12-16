'use strict';

const assert = require('node:assert/strict');
const { createHmac, randomBytes } = require('node:crypto');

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

const channelOf = async (auth, client, challenge) => {
  const { challengeId } = await auth.readChallenge(challenge);
  const context = auth.channelContext(challengeId);
  return client.exportBinding(auth.AUTH_CHANNEL, context);
};

const createClient = (source) => {
  const events = [];
  const listeners = [];
  const on = (name, listener) => listeners.push(listener);
  const emit = (name, data) => events.push({ name, data });
  const close = () => {
    for (const listener of listeners) listener();
  };
  return { events, source, on, emit, close, ...createSession() };
};

const createLogin = ({ domain, protocol, origin, network, isRefused }) => {
  const clients = [];
  const login = async (user, label) => {
    const client = createClient(`${network}.${clients.length + 1}`);
    clients.push(client);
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
      descriptor: device.record,
      genesis: user.genesis.text,
      store: user.store,
    });
    const answer = { response: given.text };
    const principal = await domain.auth.authenticate(client, answer);
    assert.ok(!isRefused(principal));
    return client;
  };
  return { clients, login };
};

const patch = (target, values) => {
  const previous = {};
  for (const key in values) {
    previous[key] = target[key];
    target[key] = values[key];
  }
  return () => Object.assign(target, previous);
};

module.exports = { createSession, createClient, createLogin, channelOf, patch };
