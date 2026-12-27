const ERRORS = {
  'protocol/unsupported': 'Protocol is not supported',
  'auth/required': 'Authentication is required',
  'auth/denied': 'Permission denied',
  'auth/origin': 'Origin is not accepted',
  'auth/size': 'Response is too large',
  'auth/busy': 'Authentication is busy',
  'auth/limit': 'Too many authentication attempts',
  'auth/too-many': 'Too many outstanding challenges',
  'auth/session': 'A protected session is required to sign in',
  'auth/challenge': 'Unknown or used challenge',
  'auth/expired': 'Challenge expired',
  'auth/audience': 'Wrong audience',
  'auth/binding': 'Response is bound to another session',
  'auth/role': 'Wrong role',
  'auth/version': 'Unsupported version',
  'auth/user': 'User does not match',
  'auth/device': 'Device does not match',
  'auth/descriptor': 'Device descriptor does not match the account',
  'auth/signature': 'Invalid signature',
  'auth/revoked': 'Device is revoked',
  'auth/unknown-user': 'Account or device is unknown',
  'auth/response-shape': 'Invalid response',
  'auth/invalid': 'Invalid authentication data',
};

const MODULES = [
  ['auth', 'auth.js'],
  ['protocol', 'protocol.js'],
  ['suite', 'suite.js'],
  ['home', 'node-home.js'],
];

const { fail, isFailure, sourceOf } = lib.shared;

const publicError = (error) => {
  if (isFailure(error)) return error;
  const code = error?.code;
  if (Object.hasOwn(ERRORS, code)) return fail(code, error.reason);
  const reason = typeof code === 'string' ? code : 'unknown';
  return fail('auth/invalid', reason);
};

const clientOf = (target) => target?.client ?? target;

const isEstablished = (client) =>
  client?.protection?.endpoint?.state === 'established';

const isLive = (client, state) =>
  domain.auth.states.get(client) === state && isEstablished(client);

const unavailable = () => fail('guest/unavailable');

const vacate = (client) => {
  domain.presence.leave(client);
  domain.call?.drop?.(client)?.catch(() => {});
  domain.video.drop(client);
  domain.pairing.revoke(client);
  domain.accounts.release(client);
};

const RELEASES = [
  ['presence', 'release'],
  ['call', 'drop'],
  ['video', 'drop'],
  ['pairing', 'release'],
  ['accounts', 'release'],
  ['chats', 'release'],
  ['periods', 'release'],
  ['admission', 'release'],
];

({
  errors: { ...ERRORS, 'guest/unavailable': 'Guest access is unavailable' },

  lib: null,
  table: null,
  states: new WeakMap(),
  sessions: new Map(),
  watched: new WeakSet(),
  total: 0,
  verifying: 0,
  inflight: new Map(),

  async start() {
    application.setLimitKey(({ client }) => {
      const principal =
        domain.auth.states.get(client)?.principal ??
        domain.guests.sessions.get(client);
      return principal ? `account:${principal.userId}` : undefined;
    });
  },

  // Metacom takes large messages only from a client with a session of the
  // application. The token stays in the node and opens nothing
  know(client) {
    client.initializeSession(node.crypto.randomUUID());
  },

  watch(client) {
    const { watched } = domain.auth;
    if (watched.has(client)) return;
    watched.add(client);
    client.on('close', () => domain.auth.closed(client));
  },

  closed(client) {
    for (const [unit, method] of RELEASES) {
      Promise.try(() => domain[unit][method](client)).catch((error) => {
        console.error(error);
      });
    }
    domain.auth.release(client);
  },

  library() {
    domain.auth.lib ??= Object.fromEntries(
      MODULES.map(([name, file]) => [name, lib.shared.load(file)]),
    );
    return domain.auth.lib;
  },

  shared() {
    const { auth } = domain;
    if (auth.table !== null) return auth;
    const lib = auth.library();
    auth.table = lib.auth.createChallengeTable({
      perOwner: () => config.auth.perConnection,
      perGroup: () => config.auth.perSource,
      total: () => config.auth.challenges,
      groupOf: sourceOf,
    });
    return auth;
  },

  stateOf(client) {
    const { states } = domain.auth;
    let state = states.get(client);
    if (state !== undefined) return state;
    state = {
      failures: 0,
      issued: 0,
      principal: null,
      usedAt: 0,
      founding: null,
      guest: '',
      ordinary: false,
      ended: false,
      pending: null,
      permissions: null,
      permissionTimer: null,
    };
    states.set(client, state);
    domain.auth.watch(client);
    return state;
  },

  async identity() {
    const { storage } = db.globalstorage;
    const { publicKey, privateKey } = await storage.keys.loadOrCreate(
      'xxii-node-identity',
      'sign',
    );
    const { exportKey, digest } = npm.globalstorage;
    const pem = await exportKey(publicKey, 'pem');
    const fingerprint = await digest('xxii:node:key:1', pem);
    return {
      publicKey: pem,
      privateKey,
      fingerprint,
      replica: storage.replica,
    };
  },

  async description(endpoint, nonce, sessionId) {
    const { publicKey, privateKey, fingerprint, replica } =
      await domain.auth.identity();
    const proof = { endpoint, replica, nonce, sessionId };
    const purpose = 'xxii:node:descriptor:1';
    const signature = await npm.globalstorage.sign(privateKey, purpose, proof);
    return { ...proof, publicKey, fingerprint, signature };
  },

  async nodeInfo(client, args) {
    const self = domain.auth;
    const principal = self.principal(client);
    if (!principal) return fail('auth/required');
    const { home, auth } = self.library();
    const { nonce } = args ?? {};
    let endpoint;
    try {
      endpoint = home.originOf(args?.endpoint);
    } catch {
      return fail('nodeinfo/unavailable');
    }
    if (nonce === undefined) return { endpoint };
    if (!home.isReplica(nonce) || endpoint !== args.endpoint) {
      return fail('nodeinfo/invalid');
    }
    const { sessionId, audience } = principal;
    const expected = await auth.originAudience(endpoint);
    if (expected !== audience) return fail('auth/origin');
    const info = await self.description(endpoint, nonce, sessionId);
    return self.isSignedIn(client, principal) ? info : fail('auth/required');
  },

  async challenge(client, args) {
    const self = domain.auth;
    const { protocol, suite, origin, nonce } = args ?? {};
    const guest = nonce !== undefined;
    const denied = (code) => (guest ? unavailable() : fail(code));
    try {
      const lib = self.library();
      if (
        protocol !== lib.protocol.PROTOCOL_VERSION ||
        suite !== lib.suite.SUITE
      ) {
        return denied('protocol/unsupported');
      }
      const origins = config.auth.origins;
      if (origins.length > 0 && !origins.includes(origin)) {
        return denied('auth/origin');
      }
      if (!isEstablished(client)) return denied('auth/session');
      const state = self.stateOf(client);
      if (guest) {
        if (
          !lib.home.isReplica(nonce) ||
          lib.home.originOf(origin) !== origin ||
          state.principal ||
          state.ordinary ||
          state.ended ||
          (state.guest && state.guest !== origin) ||
          domain.guests.sessions.has(client)
        ) {
          return unavailable();
        }
        state.guest = origin;
      } else {
        if (state.guest) return unavailable();
        state.ordinary = true;
      }
      if (
        state.issued >= config.auth.attempts ||
        state.failures >= config.auth.failures
      ) {
        return denied('auth/limit');
      }
      const { table } = self.shared();
      const audience = await lib.auth.originAudience(origin);
      const ttl = config.auth.ttl;
      const made = await lib.auth.serverChallenge(audience, ttl);
      const info = guest
        ? await self.description(origin, nonce, made.challenge.id)
        : null;
      if (
        !isLive(client, state) ||
        state.ended ||
        domain.guests.sessions.has(client)
      ) {
        return denied('auth/session');
      }
      if (state.issued >= config.auth.attempts) return denied('auth/limit');
      const issued = table.issue(client, made);
      state.issued++;
      const reply = {
        protocols: [lib.protocol.PROTOCOL_VERSION],
        suite: lib.suite.SUITE,
        challenge: issued.text,
        ttl,
      };
      if (guest) reply.node = info;
      return reply;
    } catch (error) {
      return guest ? unavailable() : publicError(error);
    }
  },

  async authenticate(client, args) {
    const self = domain.auth;
    const source = sourceOf(client);
    const state = self.stateOf(client);
    const guest = state.guest;
    const denied = (code) => (guest ? unavailable() : fail(code));
    const text = args?.response;
    if (
      typeof text !== 'string' ||
      Buffer.byteLength(text) > config.auth.response
    ) {
      return denied('auth/size');
    }
    if (state.failures >= config.auth.failures) return denied('auth/limit');
    const crowd = self.inflight.get(source) ?? 0;
    if (
      crowd >= config.auth.inflight ||
      self.verifying >= config.auth.verifying
    ) {
      return denied('auth/busy');
    }
    self.inflight.set(source, crowd + 1);
    self.verifying++;
    let guestProof = false;
    try {
      const lib = self.library();
      const { table } = self.shared();
      const { record } = await lib.auth.readResponse(text);
      guestProof = !!record.guest;
      const issued = table.take(client, record.challenge);
      if (!!guest !== guestProof) throw unavailable();
      const { challenge, issuedAt } = issued;
      if (Date.now() - issuedAt >= challenge.ttl) throw fail('auth/expired');
      const audience = guest
        ? await lib.auth.originAudience(guest)
        : challenge.audience;
      if (challenge.audience !== audience) throw fail('auth/audience');
      const channel = await self.channel(client, record.challenge);
      const expect = lib.auth.serverExpect(audience, channel);
      expect.guest = !!guest;
      await domain.admission.load();
      if (guest) await domain.conversation.load();
      const lookup = guest
        ? domain.guests.lookup
        : (id, events) => self.lookup(id, events);
      const { principal } = await lib.auth.verifyResponse({
        text,
        issued,
        lookup,
        expect,
      });
      if (!isLive(client, state)) throw fail('auth/session');
      if (guest) {
        return await domain.guests.attach(
          client,
          principal,
          record.guest,
          issued,
        );
      }
      principal.audience = audience;
      await self.welcome(state, record);
      if (!isLive(client, state)) throw fail('auth/session');
      return self.attach(client, state, principal);
    } catch (error) {
      state.failures++;
      return guest || guestProof ? unavailable() : publicError(error);
    } finally {
      self.verifying--;
      const left = self.inflight.get(source) - 1;
      if (left > 0) self.inflight.set(source, left);
      else self.inflight.delete(source);
    }
  },

  // The record of an admitted account, or the state of the founding
  // events an account brings while it waits for admission
  async lookup(userId, events) {
    const record = await domain.accounts.recordOf(userId);
    if (record !== null) return record;
    const isList =
      Array.isArray(events) &&
      events.length > 0 &&
      events.length <= config.accounts.events;
    if (!isList) return null;
    const state = await domain.accounts.check(events);
    const isOwn = !isFailure(state) && state.userId === userId;
    return isOwn ? state : null;
  },

  // The session of an account without a list keeps the founding events
  // for its request; an accepted account founds its list with them
  async welcome(state, response) {
    const { userId, events = null } = response;
    const known = await domain.accounts.recordOf(userId);
    state.founding = known === null ? events : null;
    if (state.founding === null) return;
    if (!domain.admission.serves({ userId })) return;
    await domain.accounts.found(userId, events);
    state.founding = null;
  },

  founding(client) {
    return domain.auth.states.get(clientOf(client))?.founding ?? null;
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
    if (
      isNew &&
      auth.total + domain.guests.sessions.size >= config.auth.sessions
    ) {
      return fail('auth/busy');
    }
    if (!isNew) {
      const previous = state.principal;
      auth.detach(client, state);
      if (
        previous.userId !== principal.userId ||
        previous.deviceId !== principal.deviceId
      ) {
        vacate(client);
      }
    }
    const administrator = domain.admission.administers(principal);
    state.principal = { ...principal, administrator };
    state.usedAt = Date.now();
    const members = auth.sessions.get(principal.userId) ?? new Set();
    members.add(client);
    auth.sessions.set(principal.userId, members);
    auth.total++;
    if (domain.admission.serves(state.principal)) auth.know(client);
    state.failures = 0;
    return auth.describe(state.principal);
  },

  detach(client, state) {
    const { principal } = state;
    if (principal === null) return;
    state.principal = null;
    client.finalizeSession();
    domain.auth.retirePermissions(state);
    const members = domain.auth.sessions.get(principal.userId);
    if (members) {
      members.delete(client);
      if (members.size === 0) domain.auth.sessions.delete(principal.userId);
    }
    domain.auth.total--;
  },

  describe(principal) {
    return { ...principal };
  },

  principal(target) {
    const client = clientOf(target);
    const state = domain.auth.states.get(client);
    if (!state || state.principal === null) return null;
    if (Date.now() - state.usedAt > config.auth.idle) {
      domain.auth.close(client, 'expired');
      return null;
    }
    return domain.auth.describe(state.principal);
  },

  touch(client) {
    if (domain.auth.principal(client) === null) return;
    domain.auth.states.get(client).usedAt = Date.now();
  },

  isEstablished,

  isSignedIn(client, principal) {
    const state = domain.auth.states.get(client);
    const sessionId = state?.principal?.sessionId;
    return sessionId === principal.sessionId && isLive(client, state);
  },

  // Aborts when the session ends: a removed device loses its session
  permissionSignal(client, sessionId) {
    const auth = domain.auth;
    const state = auth.states.get(client);
    const principal = state?.principal ?? domain.guests.sessions.get(client);
    if (!principal || principal.sessionId !== sessionId) {
      return AbortSignal.abort();
    }
    if (state.guest) return principal.signal;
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

  // The session's device in the account record: present, or the session
  // ends
  async current(target) {
    const client = clientOf(target);
    const principal = domain.auth.principal(client);
    if (domain.auth.states.get(client)?.guest) return unavailable();
    if (principal === null) return fail('auth/required');
    try {
      const record = await domain.accounts.recordOf(principal.userId);
      const now = domain.auth.principal(client);
      if (now?.sessionId !== principal.sessionId) return fail('auth/required');
      if (record === null) return fail('admission/required');
      const { deviceId } = principal;
      const device = record.devices.find((item) => item.deviceId === deviceId);
      if (device === undefined || device.removed !== 0) {
        domain.auth.close(client, 'revoked');
        return fail('auth/revoked');
      }
      return { principal: now, record, device };
    } catch (error) {
      return publicError(error);
    }
  },

  // A present device: `write` needs a full one of an account this node
  // serves, `read` takes a storage device and a withdrawn account too
  async require(target, right = 'write') {
    const found = await domain.auth.current(target);
    if (isFailure(found)) return found;
    const { principal, device } = found;
    if (!domain.admission.permits(principal, right)) {
      return fail('admission/required');
    }
    const isFull = device.kind === 'full';
    return right === 'read' || isFull ? principal : fail('auth/denied');
  },

  session(client) {
    const principal = domain.auth.principal(client);
    if (principal === null) return { authenticated: false };
    return { authenticated: true, ...principal };
  },

  // After an account event: removed devices end their sessions, and the
  // administrator device can change
  revalidate(record) {
    const members = domain.auth.sessions.get(record.userId);
    for (const client of members ? [...members] : []) {
      const principal = domain.auth.states.get(client)?.principal;
      if (!principal) continue;
      const { deviceId } = principal;
      const device = record.devices.find((item) => item.deviceId === deviceId);
      if (device === undefined || device.removed !== 0) {
        domain.auth.close(client, 'revoked');
        continue;
      }
      const wasAdministrator = principal.administrator;
      principal.admin = record.admin === deviceId;
      principal.administrator = domain.admission.administers(principal);
      if (wasAdministrator !== principal.administrator) {
        domain.admission.remind(client, principal);
      }
    }
  },

  close(client, reason) {
    const state = domain.auth.states.get(client);
    if (!state || state.principal === null) return;
    domain.auth.detach(client, state);
    vacate(client);
    try {
      client.emit('auth/closed', { reason });
    } catch {
      return undefined;
    }
  },

  release(client) {
    const state = domain.auth.states.get(client);
    if (state?.guest) domain.guests.end(client);
    if (domain.auth.table) domain.auth.table.drop(client);
    if (!state) return;
    domain.auth.detach(client, state);
    domain.auth.states.delete(client);
  },
});
