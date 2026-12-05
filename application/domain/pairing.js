const METHODS = ['qr', 'link', 'code', 'fingerprint'];
const CODE_METHODS = ['code', 'fingerprint'];
const ID = /^[A-Za-z0-9_-]{21}[AQgw]$/;
const CODE = /^\d{8}$/;
const CODE_RANGE = 100000000;
const CODE_TRIES = 16;

const { fail } = lib.shared;

const sourceOf = (client) => `${client?.source ?? ''}`;

const isId = (value) => typeof value === 'string' && ID.test(value);

const roleOf = (session, client) => {
  if (session.creator === client) return 'creator';
  if (session.joiner === client) return 'joiner';
  return null;
};

({
  errors: {
    'auth/required': 'Authentication is required',
    'pairing/invalid': 'Invalid pairing request',
    'pairing/ttl': 'Invalid lifetime',
    'pairing/limit': 'Too many pairing requests',
    'pairing/exists': 'Pairing already exists',
    'pairing/busy': 'Pairing is busy',
    'pairing/unavailable': 'Pairing is not available',
    'pairing/size': 'Message is too large',
    'pairing/sequence': 'Message is out of sequence',
    'pairing/no-peer': 'Other device has not joined',
    'pairing/forbidden': 'Only the inviting device may do this',
  },

  sessions: new Map(),
  codes: new Map(),
  sources: new Map(),
  states: new WeakMap(),

  stateOf(client) {
    const { states } = domain.pairing;
    let state = states.get(client);
    if (state !== undefined) return state;
    state = { failures: 0, ids: new Set() };
    states.set(client, state);
    client.on('close', () => domain.pairing.release(client));
    return state;
  },

  now() {
    return Date.now();
  },

  sweep() {
    const now = domain.pairing.now();
    for (const session of [...domain.pairing.sessions.values()]) {
      if (session.expires <= now) domain.pairing.close(session, 'expired');
    }
    const { sources } = domain.pairing;
    if (sources.size < config.pairing.sources) return;
    for (const [source, entry] of sources) {
      if (now - entry.start >= config.pairing.window) sources.delete(source);
    }
  },

  close(session, reason, initiator = null) {
    const { sessions, codes } = domain.pairing;
    if (sessions.get(session.id) !== session) return;
    sessions.delete(session.id);
    if (session.code !== null) codes.delete(session.code);
    for (const client of [session.creator, session.joiner]) {
      if (client === null) continue;
      domain.pairing.states.get(client)?.ids.delete(session.id);
      if (client === initiator) continue;
      try {
        client.emit('pairing/closed', { id: session.id, reason });
      } catch {
        continue;
      }
    }
  },

  release(client) {
    const state = domain.pairing.states.get(client);
    if (!state) return;
    for (const id of [...state.ids]) {
      const session = domain.pairing.sessions.get(id);
      if (session) domain.pairing.close(session, 'disconnected', client);
    }
    domain.pairing.states.delete(client);
  },

  touch(client) {
    const { sources } = domain.pairing;
    const source = sourceOf(client);
    const now = domain.pairing.now();
    let entry = sources.get(source);
    if (!entry || now - entry.start >= config.pairing.window) {
      entry = { start: now, count: 0 };
      sources.set(source, entry);
    }
    entry.count++;
    if (entry.count > config.pairing.perSource) throw fail('pairing/limit');
  },

  miss(client) {
    const state = domain.pairing.stateOf(client);
    state.failures++;
    return fail('pairing/unavailable');
  },

  lookup(id) {
    const session = domain.pairing.sessions.get(id);
    if (!session) return null;
    if (session.expires <= domain.pairing.now()) {
      domain.pairing.close(session, 'expired');
      return null;
    }
    return session;
  },

  codeFor() {
    const { codes } = domain.pairing;
    for (let i = 0; i < CODE_TRIES; i++) {
      const code = `${node.crypto.randomInt(CODE_RANGE)}`.padStart(8, '0');
      if (!codes.has(code)) return code;
    }
    throw fail('pairing/busy');
  },

  create(client, args) {
    try {
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      const {
        id,
        method,
        ttl = config.pairing.ttl,
        withCode = false,
      } = args ?? {};
      const { minTtl, maxTtl } = config.pairing;
      const isTtl = Number.isSafeInteger(ttl) && ttl >= minTtl;
      if (!isId(id) || !METHODS.includes(method)) {
        return fail('pairing/invalid');
      }
      if (typeof withCode !== 'boolean' || (withCode && method !== 'link')) {
        return fail('pairing/invalid');
      }
      if (!isTtl || ttl > maxTtl) return fail('pairing/ttl');
      domain.pairing.sweep();
      const { sessions } = domain.pairing;
      const state = domain.pairing.stateOf(client);
      const mine = state.ids.size;
      let owned = 0;
      for (const session of sessions.values()) {
        if (session.owner.userId === principal.userId) owned++;
      }
      const isFull = sessions.size >= config.pairing.sessions;
      const isCrowded = owned >= config.pairing.perUser;
      if (isFull || isCrowded || mine >= config.pairing.perConnection) {
        return fail('pairing/limit');
      }
      if (sessions.has(id)) return fail('pairing/exists');
      const isCode = withCode || CODE_METHODS.includes(method);
      const code = isCode ? domain.pairing.codeFor() : null;
      const now = domain.pairing.now();
      const owner = { userId: principal.userId, deviceId: principal.deviceId };
      const session = {
        id,
        method,
        owner,
        code,
        withCode,
        creator: client,
        joiner: null,
        created: now,
        expires: now + ttl,
        attempts: 0,
        sent: { creator: 0, joiner: 0 },
        bytes: 0,
        messages: 0,
        committed: false,
      };
      sessions.set(id, session);
      if (code !== null) domain.pairing.codes.set(code, id);
      state.ids.add(id);
      return { id, method, code, ttl };
    } catch (error) {
      return error instanceof DomainError ? error : fail('pairing/invalid');
    }
  },

  join(client, args) {
    try {
      const state = domain.pairing.stateOf(client);
      if (state.failures >= config.pairing.failures) {
        return fail('pairing/limit');
      }
      domain.pairing.touch(client);
      domain.pairing.sweep();
      const { id, code } = args ?? {};
      const hasId = id !== undefined;
      const hasCode = code !== undefined;
      if (hasId === hasCode) return domain.pairing.miss(client);
      let session = null;
      if (hasCode) {
        const isCode = typeof code === 'string' && CODE.test(code);
        const found = isCode ? domain.pairing.codes.get(code) : undefined;
        session = found === undefined ? null : domain.pairing.lookup(found);
      } else if (isId(id)) {
        session = domain.pairing.lookup(id);
      }
      if (session === null) return domain.pairing.miss(client);
      const isTaken = session.joiner !== null || session.creator === client;
      if (isTaken || session.committed || state.ids.size > 0) {
        session.attempts++;
        if (session.attempts >= config.pairing.joins) {
          domain.pairing.close(session, 'limit');
        }
        return domain.pairing.miss(client);
      }
      const method = session.withCode && hasCode ? 'code' : session.method;
      session.joiner = client;
      state.ids.add(session.id);
      session.creator.emit('pairing/joined', { id: session.id, method });
      const ttl = session.expires - domain.pairing.now();
      return { id: session.id, method, ttl };
    } catch (error) {
      return error instanceof DomainError ? error : fail('pairing/invalid');
    }
  },

  participant(client, id) {
    if (!isId(id)) return null;
    const session = domain.pairing.lookup(id);
    if (session === null) return null;
    const role = roleOf(session, client);
    return role === null ? null : { session, role };
  },

  exchange(client, args) {
    try {
      const { id, seq, text } = args ?? {};
      const found = domain.pairing.participant(client, id);
      if (found === null) return domain.pairing.miss(client);
      const { session, role } = found;
      if (role === 'creator' && domain.auth.principal(client) === null) {
        domain.pairing.close(session, 'revoked');
        return fail('auth/required');
      }
      const isText = typeof text === 'string' && text.length > 0;
      if (!isText || text.length > config.pairing.message) {
        return fail('pairing/size');
      }
      if (seq !== session.sent[role] + 1) return fail('pairing/sequence');
      const peer = role === 'creator' ? session.joiner : session.creator;
      if (peer === null) return fail('pairing/no-peer');
      const bytes = session.bytes + text.length;
      const count = session.messages + 1;
      if (bytes > config.pairing.bytes || count > config.pairing.messages) {
        domain.pairing.close(session, 'limit');
        return fail('pairing/limit');
      }
      session.bytes = bytes;
      session.messages = count;
      session.sent[role] = seq;
      peer.emit('pairing/message', { id, seq, text });
      return { seq };
    } catch (error) {
      return error instanceof DomainError ? error : fail('pairing/invalid');
    }
  },

  confirm(client, args) {
    try {
      const found = domain.pairing.participant(client, args?.id);
      if (found === null) return domain.pairing.miss(client);
      const { session, role } = found;
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      const { owner } = session;
      const isOwner =
        principal.userId === owner.userId &&
        principal.deviceId === owner.deviceId;
      if (role !== 'creator' || !isOwner) return fail('pairing/forbidden');
      session.committed = true;
      const until = domain.pairing.now() + config.pairing.grace;
      session.expires = Math.min(session.expires, until);
      if (session.code !== null) {
        domain.pairing.codes.delete(session.code);
        session.code = null;
      }
      return { id: session.id, ttl: session.expires - domain.pairing.now() };
    } catch (error) {
      return error instanceof DomainError ? error : fail('pairing/invalid');
    }
  },

  cancel(client, args) {
    try {
      const found = domain.pairing.participant(client, args?.id);
      if (found === null) return domain.pairing.miss(client);
      domain.pairing.close(found.session, 'cancelled', client);
      return { id: found.session.id };
    } catch (error) {
      return error instanceof DomainError ? error : fail('pairing/invalid');
    }
  },

  status(client, args) {
    try {
      const found = domain.pairing.participant(client, args?.id);
      if (found === null) return domain.pairing.miss(client);
      const { session, role } = found;
      let state = 'waiting';
      if (session.joiner !== null) state = 'joined';
      if (session.committed) state = 'committed';
      const ttl = session.expires - domain.pairing.now();
      return { id: session.id, role, state, ttl, messages: session.messages };
    } catch (error) {
      return error instanceof DomainError ? error : fail('pairing/invalid');
    }
  },
});
