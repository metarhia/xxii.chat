'use strict';

const { Metacom } = require('metacom');
const { descriptorOf } = require('./session-client.js');

const PROTECTION = { session: 'required', verify: async () => true };

const connectAs = async (origin, account, label = 'a') => {
  const { createUpstreamAuth } =
    await import('../../../application/static/upstream-auth.js');
  const auth = await import('../../../application/static/auth.js');
  const url = origin.replace(/^http/, 'ws');
  const device = account.devices[label];
  const descriptor = await descriptorOf(device);
  const identity = {
    respond: ({ challenge, expect, channel }) =>
      auth.answerChallenge({
        challenge,
        expect,
        channel,
        keys: { deviceId: device.deviceId, ...device.keys },
        descriptor,
        userId: account.userId,
        events: account.texts(),
      }),
  };
  const upstream = createUpstreamAuth({ identity, origin });
  const client = await Metacom.connect(url, { protection: PROTECTION });
  try {
    const result = await upstream.restore(client);
    if (result.state !== 'authenticated') {
      throw new Error(`Sign-in refused: ${result.code}`);
    }
    await client.load('admission');
    return client;
  } catch (error) {
    client.close();
    throw error;
  }
};

const appendOn = async (client, chat, ops) => {
  const { results } = await client.api.chats.append({ chat, ops });
  const refused = results.find((result) => result.status !== 'stored');
  if (refused) throw new Error(`${chat}: ${refused.code}`);
  return results;
};

const foundOn = async (client, kit, owner, options, label = 'a') => {
  const made = await kit.found(owner, label, options);
  const [result] = await appendOn(client, made.scope, [made.text]);
  return { ...made, seq: result.seq };
};

// A connection without an account, as a page opened by a link
const connectGuest = (origin) => {
  const url = origin.replace(/^http/, 'ws');
  return Metacom.connect(url, { protection: PROTECTION });
};

module.exports = { PROTECTION, connectAs, connectGuest, appendOn, foundOn };
