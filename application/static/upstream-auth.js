import { PROTOCOL_VERSION } from './protocol.js';
import { SUITE } from './suite.js';
import { originAudience } from './auth.js';

const DEADLINE_MS = 10000;
const RETRY_CODES = ['auth/unknown-user', 'auth/unknown-head'];

const idle = () => ({ state: 'idle', code: '' });

const withDeadline = (task, duration) => {
  let timer = null;
  const deadline = new Promise((resolve, reject) => {
    const error = new Error('auth/timeout');
    error.code = 'auth/timeout';
    timer = setTimeout(() => reject(error), duration);
  });
  return Promise.race([task, deadline]).finally(() => clearTimeout(timer));
};

const createUpstreamAuth = (options) => {
  const { identity, origin, report = () => {} } = options;
  const { deadline = DEADLINE_MS } = options;
  let status = idle();
  let known = '';
  let queue = Promise.resolve();
  let listening = null;

  const settle = (next) => {
    status = next;
    return status;
  };

  const listen = (api) => {
    if (listening === api) return;
    listening = api;
    api.on('closed', (data) => {
      known = '';
      settle({ state: 'closed', code: data?.reason ?? 'closed' });
    });
  };

  const attempt = async (api, audience, withProof) => {
    const proposal = { protocol: PROTOCOL_VERSION, suite: SUITE, origin };
    const issued = await api.challenge(proposal);
    const expect = { role: 'server', audience };
    const given = await identity.respond(issued.challenge, expect, withProof);
    const principal = await api.authenticate({ response: given.text });
    return principal;
  };

  const login = async (metacom) => {
    await metacom.load('auth');
    const api = metacom.api.auth;
    if (!api?.challenge) return settle({ state: 'unsupported', code: '' });
    listen(api);
    const audience = await originAudience(origin);
    let isRetry = false;
    for (;;) {
      try {
        const principal = await attempt(api, audience, isRetry || known === '');
        known = principal.head;
        const { sessionId, head, userId, deviceId } = principal;
        return settle({
          state: 'authenticated',
          code: '',
          sessionId,
          head,
          userId,
          deviceId,
        });
      } catch (error) {
        const canRetry = !isRetry && RETRY_CODES.includes(error?.code);
        if (!canRetry) throw error;
        isRetry = true;
        known = '';
      }
    }
  };

  const run = async (metacom) => {
    try {
      return await withDeadline(login(metacom), deadline);
    } catch (error) {
      const code = error?.code ?? error?.message ?? 'auth/error';
      known = '';
      report(error);
      return settle({ state: 'failed', code });
    }
  };

  const restore = (metacom) => {
    settle({ state: 'pending', code: '' });
    const next = queue.then(() => run(metacom));
    queue = next.catch(() => {});
    return next;
  };

  return { restore, state: () => ({ ...status }) };
};

export { DEADLINE_MS, createUpstreamAuth };
