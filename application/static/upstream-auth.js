import { coded } from './canonical.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { SUITE } from './suite.js';
import { AUTH_CHANNEL, channelContext } from './auth.js';
import { originAudience, readChallenge } from './auth.js';
import { queueLock } from './queue-lock.js';

const DEADLINE_MS = 10000;
const RETRY_CODES = ['auth/unknown-user', 'auth/unknown-head'];
const PROOF_LIMITS = ['auth/proof-size', 'canonical/oversize'];

const idle = () => ({ state: 'idle', code: '' });

const withDeadline = (task, duration, signal) => {
  const { promise, reject } = Promise.withResolvers();
  const abort = () => reject(signal.reason);
  const timer = setTimeout(() => {
    const error = new Error('auth/timeout');
    error.code = 'auth/timeout';
    reject(error);
  }, duration);
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  return Promise.race([task, promise]).finally(() => {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  });
};

const createUpstreamAuth = (options) => {
  const { identity, origin, report = () => {} } = options;
  const { deadline = DEADLINE_MS } = options;
  let status = idle();
  let known = '';
  const queue = queueLock();
  let settled = Promise.resolve(status);
  let listening = null;
  let connection = new AbortController();

  const settle = (next) => {
    status = next;
    return status;
  };

  const disconnect = (
    code = status.state === 'closed' ? status.code : 'disconnected',
  ) => {
    connection.abort();
    connection = new AbortController();
    known = '';
    settle({ state: 'closed', code });
  };

  const respond = async (request, signal) => {
    try {
      return await identity.respond(request);
    } catch (error) {
      const { withProof } = request;
      if (!withProof || !PROOF_LIMITS.includes(error?.code)) throw error;
      signal.throwIfAborted();
      return identity.respond({ ...request, withProof: false });
    }
  };

  const bind = async (metacom, challengeId) => {
    const context = channelContext(challengeId);
    try {
      return await metacom.exportBinding(AUTH_CHANNEL, context);
    } catch {
      throw coded('auth/session');
    }
  };

  const listen = (api) => {
    if (listening === api) return;
    listening = api;
    api.on('closed', (data) => {
      if (listening === api) disconnect(data?.reason ?? 'closed');
    });
  };

  const attempt = async (metacom, audience, withProof, signal, judged) => {
    signal.throwIfAborted();
    const api = metacom.api.auth;
    const proposal = { protocol: PROTOCOL_VERSION, suite: SUITE, origin };
    const issued = await api.challenge(proposal);
    signal.throwIfAborted();
    const { challenge } = issued;
    const { challengeId } = await readChallenge(challenge);
    const channel = await bind(metacom, challengeId);
    signal.throwIfAborted();
    const expect = { role: 'server', audience };
    const request = { challenge, expect, channel, withProof, judged };
    const given = await respond(request, signal);
    signal.throwIfAborted();
    const principal = await api.authenticate({ response: given.text });
    return principal;
  };

  const login = async (metacom, signal, judged) => {
    await metacom.load('auth');
    signal.throwIfAborted();
    const api = metacom.api.auth;
    if (!api?.challenge) return { state: 'unsupported', code: '' };
    listen(api);
    const audience = await originAudience(origin);
    let isRetry = false;
    for (;;) {
      try {
        const withProof = isRetry || known === '';
        const principal = await attempt(
          metacom,
          audience,
          withProof,
          signal,
          judged,
        );
        const { sessionId, head, userId, deviceId } = principal;
        const node = await options.verifyNode?.(
          metacom,
          origin,
          principal,
          signal,
        );
        signal.throwIfAborted();
        const authenticated = {
          state: 'authenticated',
          code: '',
          sessionId,
          head,
          userId,
          deviceId,
        };
        if (node) authenticated.node = node;
        return authenticated;
      } catch (error) {
        signal.throwIfAborted();
        const canRetry = !isRetry && RETRY_CODES.includes(error?.code);
        if (!canRetry) throw error;
        isRetry = true;
      }
    }
  };

  const run = async (metacom, transport, judged) => {
    if (transport.aborted) return status;
    const request = new AbortController();
    const signal = AbortSignal.any([transport, request.signal]);
    try {
      const logging = login(metacom, signal, judged);
      const next = await withDeadline(logging, deadline, signal);
      if (transport.aborted) return status;
      known = next.head ?? '';
      return settle(next);
    } catch (error) {
      if (transport.aborted) return status;
      const code = error?.code ?? error?.message ?? 'auth/error';
      known = '';
      report(error);
      return settle({ state: 'failed', code });
    } finally {
      request.abort();
    }
  };

  const restore = (metacom, judged = null) => {
    const { signal } = connection;
    settle({ state: 'pending', code: '' });
    settled = queue(() => run(metacom, signal, judged));
    return settled;
  };

  return {
    restore,
    disconnect,
    settled: () => settled,
    state: () => ({ ...status }),
  };
};

export { DEADLINE_MS, createUpstreamAuth };
