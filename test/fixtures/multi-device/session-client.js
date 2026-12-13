'use strict';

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

module.exports = { createSession, channelOf };
