import { fail } from './canonical.js';
import { createChallenge, readChallenge, verifyResponse } from './auth.js';
import { CHALLENGE_MAX_BYTES, RESPONSE_MAX_BYTES } from './auth.js';

const TIMEOUT_MS = 10000;
const MAX_ATTEMPTS = 3;

const isText = (value, limit) =>
  typeof value === 'string' && value.length > 0 && value.length <= limit;

const sameBinding = (a, b) => a.local === b.local && a.remote === b.remote;

const checkExpected = (principal, expected) => {
  const { deviceId, userId } = expected;
  if (deviceId !== undefined && principal.deviceId !== deviceId) {
    fail('peer/device');
  }
  if (userId !== undefined && principal.userId !== userId) fail('peer/user');
};

const withDeadline = (task, duration) => {
  let timer = null;
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error('peer/timeout');
      error.code = 'peer/timeout';
      reject(error);
    }, duration);
  });
  return Promise.race([task(), deadline]).finally(() => clearTimeout(timer));
};

const createPeerAuth = (options) => {
  const { deviceId, authenticate, fingerprints, cache } = options;
  const { expected = () => ({}), now = Date.now } = options;
  const { timeout = TIMEOUT_MS, attempts = MAX_ATTEMPTS } = options;
  let state = 'idle';
  let principal = null;
  let issued = null;
  let audience = '';
  let count = 0;
  let timer = null;
  let epoch = 0;

  const stop = () => {
    clearTimeout(timer);
    timer = null;
    issued = null;
  };

  const settle = (next, found = null) => {
    stop();
    state = next;
    principal = found;
  };

  const bindingOf = () => {
    const found = fingerprints();
    if (found === null) fail('peer/fingerprint');
    return found;
  };

  const begin = () => {
    if (state !== 'idle') fail('peer/state');
    if (++count > attempts) fail('peer/attempts');
  };

  const alive = (current) => {
    if (current !== epoch) fail('peer/closed');
  };

  const guard = async (task) => {
    const current = epoch;
    try {
      return await task(current);
    } catch (error) {
      if (current === epoch) {
        settle('failed');
        epoch++;
      }
      throw error;
    }
  };

  const mine = (fp) =>
    createChallenge({
      role: 'peer',
      audience: deviceId,
      binding: { local: fp.local, remote: fp.remote },
      ttl: timeout,
    });

  const verify = async (text, binding) => {
    const expect = { role: 'peer', audience: deviceId, binding };
    const verified = await verifyResponse({
      text,
      issued,
      cache,
      now: now(),
      expect,
      anchors: true,
    });
    checkExpected(verified.principal, await expected());
    return verified.principal;
  };

  const answer = async (text, remoteAudience, fp) => {
    const binding = { local: fp.remote, remote: fp.local };
    const expect = { binding };
    if (remoteAudience !== undefined) expect.audience = remoteAudience;
    const given = await authenticate({ challenge: text, expect });
    if (!isText(given?.response, RESPONSE_MAX_BYTES)) fail('peer/response');
    return given.response;
  };

  const exchange = async (args) => {
    begin();
    state = 'running';
    return guard(async (current) => {
      const fp = bindingOf();
      const { challenge } = args ?? {};
      if (!isText(challenge, CHALLENGE_MAX_BYTES)) fail('peer/challenge');
      const read = await readChallenge(challenge);
      if (read.challenge.role !== 'peer') fail('auth/role');
      if (read.challenge.audience === deviceId) fail('peer/self');
      const response = await answer(read.text, undefined, fp);
      const made = await mine(fp);
      alive(current);
      issued = { challenge: made.challenge, issuedAt: now() };
      audience = read.challenge.audience;
      state = 'challenged';
      timer = setTimeout(() => {
        settle('failed');
        epoch++;
      }, timeout);
      return { response, challenge: made.text };
    });
  };

  const finish = async (args) => {
    if (state !== 'challenged') fail('peer/state');
    return guard(async (current) => {
      const fp = bindingOf();
      const { response } = args ?? {};
      if (!isText(response, RESPONSE_MAX_BYTES)) fail('peer/response');
      const binding = { local: fp.local, remote: fp.remote };
      const found = await verify(response, binding);
      alive(current);
      if (found.deviceId !== audience) fail('auth/audience');
      settle('authenticated', found);
      return { ok: true };
    });
  };

  const run = async (remote) => {
    begin();
    state = 'running';
    return guard((current) =>
      withDeadline(async () => {
        const fp = bindingOf();
        const made = await mine(fp);
        alive(current);
        issued = { challenge: made.challenge, issuedAt: now() };
        const reply = await remote.exchange({ challenge: made.text });
        const isShaped = isText(reply?.response, RESPONSE_MAX_BYTES);
        if (!isShaped || !isText(reply.challenge, CHALLENGE_MAX_BYTES)) {
          fail('peer/reply');
        }
        const binding = { local: fp.local, remote: fp.remote };
        const found = await verify(reply.response, binding);
        const text = await answer(reply.challenge, found.deviceId, fp);
        const again = bindingOf();
        if (!sameBinding(again, fp)) fail('peer/fingerprint');
        await remote.finish({ response: text });
        alive(current);
        settle('authenticated', found);
        return found;
      }, timeout),
    );
  };

  const reset = () => {
    epoch++;
    settle('idle');
    count = 0;
  };

  return {
    exchange,
    finish,
    run,
    reset,
    get state() {
      return state;
    },
    get principal() {
      return principal;
    },
  };
};

export { TIMEOUT_MS, MAX_ATTEMPTS, createPeerAuth };
