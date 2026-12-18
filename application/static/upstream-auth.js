import { coded } from './canonical.js';
import { PROTOCOL_VERSION } from './protocol.js';
import { SUITE } from './suite.js';
import { AUTH_CHANNEL, channelContext } from './auth.js';
import { originAudience, readChallenge } from './auth.js';
import { queueLock } from './queue-lock.js';

const DEADLINE_MS = 10000;
const RETRY_CODE = 'auth/unknown-user';

const idle = () => ({ state: 'idle', code: '' });

const withDeadline = (task, duration, signal) => {
  const { promise, reject } = Promise.withResolvers();
  const abort = () => reject(signal.reason);
  const timer = setTimeout(() => reject(coded('auth/timeout')), duration);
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
    settle({ state: 'closed', code });
  };

  const bind = async (metacom, challengeId) => {
    const context = channelContext(challengeId);
    try {
      return await metacom.exportBinding(AUTH_CHANNEL, context);
    } catch {
      throw coded('auth/session');
    }
  };

  const listen = (metacom) => {
    const api = metacom.api.auth;
    if (listening === api) return;
    listening = api;
    api.on('closed', (data) => {
      if (listening !== api) return;
      const reason = data?.reason ?? 'closed';
      disconnect(reason);
      options.onClosed?.(metacom, reason);
    });
  };

  const attempt = async (metacom, audience, withEvents, signal, judged) => {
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
    const request = { challenge, expect, channel, withEvents, judged };
    const given = await identity.respond(request);
    signal.throwIfAborted();
    const principal = await api.authenticate({ response: given.text });
    return principal;
  };

  const login = async (metacom, signal, judged) => {
    await metacom.load('auth');
    signal.throwIfAborted();
    const api = metacom.api.auth;
    if (!api?.challenge) return { state: 'unsupported', code: '' };
    listen(metacom);
    const audience = await originAudience(origin);
    let isRetry = false;
    for (;;) {
      try {
        const principal = await attempt(
          metacom,
          audience,
          isRetry,
          signal,
          judged,
        );
        const { sessionId, userId, deviceId } = principal;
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
          userId,
          deviceId,
        };
        if (node) authenticated.node = node;
        return authenticated;
      } catch (error) {
        signal.throwIfAborted();
        const canRetry = !isRetry && error?.code === RETRY_CODE;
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
      return settle(next);
    } catch (error) {
      if (transport.aborted) return status;
      const code = error?.code ?? error?.message ?? 'auth/error';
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

export { createUpstreamAuth };
