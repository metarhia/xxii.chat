const PUBLIC_CODES = new Set([
  'protocol/unsupported',
  'auth/required',
  'auth/denied',
  'auth/origin',
  'auth/size',
  'auth/busy',
  'auth/limit',
  'auth/too-many',
  'auth/session',
  'auth/challenge',
  'auth/expired',
  'auth/audience',
  'auth/binding',
  'auth/role',
  'auth/version',
  'auth/user',
  'auth/device',
  'auth/descriptor',
  'auth/signature',
  'auth/inactive',
  'auth/revoked',
  'auth/unknown-user',
  'auth/unknown-head',
  'auth/branch',
  'auth/position',
  'auth/proof',
  'auth/proof-size',
  'auth/proof-shape',
  'auth/response-shape',
  'auth/invalid',
]);

const MODULES = [
  ['auth', 'auth.js'],
  ['cache', 'membership-cache.js'],
  ['permissions', 'permissions.js'],
  ['protocol', 'protocol.js'],
  ['suite', 'suite.js'],
];

const { fail } = lib.shared;

const publicError = (error) => {
  if (error instanceof DomainError) return error;
  const code = error?.code;
  if (PUBLIC_CODES.has(code)) return fail(code, error.reason);
  const reason = typeof code === 'string' ? code : 'unknown';
  return fail('auth/invalid', reason);
};

const sourceOf = (client) => `${client?.source ?? ''}`;

const clientOf = (target) => target?.client ?? target;

const isEstablished = (client) =>
  client?.protection?.endpoint?.state === 'established';

const isLive = (client, state) =>
  domain.auth.states.get(client) === state && isEstablished(client);

({
  lib: null,
  cache: null,
  table: null,
  states: new WeakMap(),
  sessions: new Map(),
  total: 0,
  verifying: 0,
  inflight: new Map(),

  library() {
    domain.auth.lib ??= Object.fromEntries(
      MODULES.map(([name, file]) => [name, lib.shared.load(file)]),
    );
    return domain.auth.lib;
  },

  shared() {
    const { auth } = domain;
    if (auth.cache !== null) return auth;
    const lib = auth.library();
    const isPinned = (userId) => domain.auth.sessions.has(userId);
    auth.cache = lib.cache.createMembershipCache({
      max: config.auth.users,
      isPinned,
    });
    auth.table = lib.auth.createChallengeTable({
      perOwner: () => config.auth.perConnection,
      total: () => config.auth.challenges,
    });
    return auth;
  },

  stateOf(client) {
    const { states } = domain.auth;
    let state = states.get(client);
    if (state !== undefined) return state;
    state = { failures: 0, issued: 0, principal: null, usedAt: 0 };
    states.set(client, state);
    client.on('close', () => domain.auth.release(client));
    return state;
  },

  async challenge(client, args) {
    try {
      const { protocol, suite, origin } = args ?? {};
      const lib = domain.auth.library();
      const isCurrent = protocol === lib.protocol.PROTOCOL_VERSION;
      if (!isCurrent || suite !== lib.suite.SUITE) {
        return fail('protocol/unsupported');
      }
      const origins = config.auth.origins;
      if (origins.length > 0 && !origins.includes(origin)) {
        return fail('auth/origin');
      }
      if (!isEstablished(client)) return fail('auth/session');
      const state = domain.auth.stateOf(client);
      const isSpent = state.issued >= config.auth.attempts;
      if (isSpent || state.failures >= config.auth.failures) {
        return fail('auth/limit');
      }
      const { table } = domain.auth.shared();
      const audience = await lib.auth.originAudience(origin);
      const ttl = config.auth.ttl;
      const made = await lib.auth.serverChallenge(audience, ttl);
      if (!isLive(client, state)) return fail('auth/session');
      const issued = table.issue(client, made);
      state.issued++;
      return {
        protocols: [lib.protocol.PROTOCOL_VERSION],
        suite: lib.suite.SUITE,
        challenge: issued.text,
        ttl,
      };
    } catch (error) {
      return publicError(error);
    }
  },

  async authenticate(client, args) {
    const source = sourceOf(client);
    let userId;
    try {
      const text = args?.response;
      const isText = typeof text === 'string';
      if (!isText || text.length > config.auth.response) {
        return fail('auth/size');
      }
      const lib = domain.auth.library();
      const { table, cache } = domain.auth.shared();
      const state = domain.auth.stateOf(client);
      if (state.failures >= config.auth.failures) return fail('auth/limit');
      const crowd = domain.auth.inflight.get(source) ?? 0;
      const isCrowded = crowd >= config.auth.inflight;
      const isBusy = domain.auth.verifying >= config.auth.verifying;
      if (isCrowded || isBusy) return fail('auth/busy');
      const { record } = await lib.auth.readResponse(text);
      userId = record.userId;
      const issued = table.take(client, record.challenge);
      domain.auth.inflight.set(source, crowd + 1);
      domain.auth.verifying++;
      const { audience } = issued.challenge;
      try {
        const channel = await domain.auth.channel(client, record.challenge);
        const expect = lib.auth.serverExpect(audience, channel);
        const done = await lib.auth.verifyResponse({
          text,
          issued,
          cache,
          expect,
        });
        done.principal.audience = audience;
        if (!isLive(client, state)) throw fail('auth/session');
        return domain.auth.attach(client, state, done.principal);
      } finally {
        domain.auth.verifying--;
        const left = (domain.auth.inflight.get(source) ?? 1) - 1;
        if (left > 0) domain.auth.inflight.set(source, left);
        else domain.auth.inflight.delete(source);
        if (domain.auth.sessions.has(userId)) {
          await domain.auth.revalidate(userId);
        }
      }
    } catch (error) {
      const state = domain.auth.states.get(client);
      if (state) state.failures++;
      return publicError(error);
    }
  },

  async channel(client, challengeId) {
    const { auth } = domain.auth.library();
    const context = auth.channelContext(challengeId);
    try {
      return await client.exportBinding(auth.AUTH_CHANNEL, context);
    } catch {
      throw fail('auth/session');
    }
  },

  attach(client, state, principal) {
    const { auth } = domain;
    const isNew = state.principal === null;
    if (isNew && auth.total >= config.auth.sessions) return fail('auth/busy');
    if (!isNew) {
      const previous = state.principal;
      auth.detach(client, state);
      if (
        previous.userId !== principal.userId ||
        previous.deviceId !== principal.deviceId
      ) {
        domain.presence.leave(client);
        domain.call.drop(client).catch(() => {});
      }
    }
    domain['node-peer']?.retire(client);
    state.principal = { ...principal };
    state.usedAt = Date.now();
    const members = auth.sessions.get(principal.userId) ?? new Set();
    members.add(client);
    auth.sessions.set(principal.userId, members);
    auth.total++;
    state.failures = 0;
    return auth.describe(state.principal);
  },

  detach(client, state) {
    const { principal } = state;
    if (principal === null) return;
    state.principal = null;
    domain.auth.retirePermissions(state);
    const members = domain.auth.sessions.get(principal.userId);
    if (members) {
      members.delete(client);
      if (members.size === 0) domain.auth.sessions.delete(principal.userId);
    }
    domain.auth.total--;
  },

  describe(principal) {
    return { ...principal, perms: principal.perms.slice() };
  },

  principal(target) {
    const client = clientOf(target);
    const state = domain.auth.states.get(client);
    if (!state || state.principal === null) return null;
    const now = Date.now();
    if (now - state.usedAt > config.auth.idle) {
      domain.auth.close(client, 'expired');
      return null;
    }
    state.usedAt = now;
    return domain.auth.describe(state.principal);
  },

  isSignedIn(client, principal) {
    const state = domain.auth.states.get(client);
    const sessionId = state?.principal?.sessionId;
    return sessionId === principal.sessionId && isLive(client, state);
  },

  permissionSignal(client, sessionId, head) {
    const auth = domain.auth;
    const state = auth.states.get(client);
    const principal = state?.principal;
    if (
      !principal ||
      principal.sessionId !== sessionId ||
      principal.currentHead !== head
    ) {
      return AbortSignal.abort();
    }
    if (state.permissions) return state.permissions.signal;
    const permissions = new AbortController();
    state.permissions = permissions;
    const expire = () => {
      const remaining = config.auth.idle - (Date.now() - state.usedAt);
      if (remaining < 0) {
        auth.close(client, 'expired');
      } else {
        state.permissionTimer = setTimeout(expire, remaining + 1);
        state.permissionTimer.unref?.();
      }
    };
    expire();
    return permissions.signal;
  },

  retirePermissions(state) {
    state.permissions?.abort();
    state.permissions = null;
    clearTimeout(state.permissionTimer);
  },

  async require(target, capability, scope) {
    const principal = domain.auth.principal(target);
    if (principal === null) return fail('auth/required');
    try {
      const { permissions } = domain.auth.library();
      const { cache } = domain.auth.shared();
      const store = await cache.get(principal.userId);
      const status = store === null ? null : await store.status();
      const { deviceId } = principal;
      if (status === null || !status.state.devices.has(deviceId)) {
        domain.auth.close(clientOf(target), 'revoked');
        return fail('auth/revoked');
      }
      const { state } = status;
      if (!permissions.can(state, deviceId, capability, scope)) {
        return fail('auth/denied');
      }
      return principal;
    } catch (error) {
      return publicError(error);
    }
  },

  session(client) {
    const principal = domain.auth.principal(client);
    if (principal === null) return { authenticated: false };
    return { authenticated: true, ...principal };
  },

  async revalidate(userId) {
    const members = domain.auth.sessions.get(userId);
    if (!members) return;
    const { cache } = domain.auth.shared();
    const store = await cache.get(userId);
    const status = store === null ? null : await store.status();
    for (const client of [...members]) {
      const state = domain.auth.states.get(client);
      if (!state || state.principal === null) continue;
      const { principal } = state;
      const entry = status?.state.devices.get(principal.deviceId);
      if (entry === undefined) {
        domain.auth.close(client, 'revoked');
        continue;
      }
      const canCall = principal.perms.includes('receive-call');
      const couldAnnounce = principal.perms.includes('send-message');
      if (principal.currentHead !== status.head) {
        domain.auth.retirePermissions(state);
      }
      principal.perms = entry.perms.slice();
      if (couldAnnounce && !principal.perms.includes('send-message')) {
        domain.presence.leave(client);
      }
      if (canCall && !principal.perms.includes('receive-call')) {
        domain.call?.drop?.(client)?.catch(() => {});
      }
      principal.currentHead = status.head;
      principal.stale = principal.head !== status.head;
      principal.admin = status.state.admin === principal.deviceId;
    }
  },

  close(client, reason) {
    const state = domain.auth.states.get(client);
    if (!state || state.principal === null) return;
    domain.auth.detach(client, state);
    domain.presence.leave(client);
    domain.call?.drop?.(client)?.catch(() => {});
    try {
      client.emit('auth/closed', { reason });
    } catch {
      return undefined;
    }
  },

  release(client) {
    const state = domain.auth.states.get(client);
    if (domain.auth.table) domain.auth.table.drop(client);
    if (!state) return;
    domain.auth.detach(client, state);
    domain.auth.states.delete(client);
  },
});
