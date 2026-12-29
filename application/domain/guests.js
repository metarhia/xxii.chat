const BEFORE = new Set([
  'auth/challenge',
  'auth/evidence',
  'protected/introduce',
  'auth/authenticate',
]);
const UPLOAD = new Set([
  'globalstorage/prepare',
  'globalstorage/writeRanges',
  'globalstorage/finish',
]);
const METHODS = new Set([
  'signal/send',
  'chats/append',
  'chats/have',
  'chats/mark',
  'blob/transfer',
  ...UPLOAD,
  'call/start',
  'call/join',
  'call/signal',
  'call/update',
  'call/ping',
  'call/leave',
  'call/end',
]);
const RATES = new Map([
  ['signal/send', ['signals', 'signal/rate']],
  ['chats/append', ['append', 'chats/rate']],
  ['chats/have', ['have', 'chats/rate']],
  ['chats/mark', ['mark', 'chats/rate']],
  ['call/start', ['rings', 'call/rate']],
]);

const { fail } = lib.shared;
const { isIntegerInRange } = metarhia.metautil;
const unavailable = () => fail('guest/unavailable');
const deny = (error = unavailable()) => error.toError(domain.guests.errors);

const bounded = (events) => {
  if (!Array.isArray(events) || !events.length || events.length > 16) {
    return false;
  }
  const { EVENT_MAX_BYTES } = domain.accounts.library();
  let size = 0;
  for (const text of events) {
    if (typeof text !== 'string') return false;
    const bytes = Buffer.byteLength(text);
    if (bytes > EVENT_MAX_BYTES) return false;
    size += bytes;
  }
  return size <= config.accounts.eventBytes;
};

const charge = (key, rate, code, count = 1, window = config.guests.window) => {
  const { sources: size } = config.admission;
  const { window: keep } = config.guests;
  const limits = { window, rate, count, code, size, keep };
  const options = { ...limits, now: Date.now() };
  lib.limiter.touch(domain.guests.rates, key, options);
};

({
  errors: {
    'guest/unavailable': 'Guest access is unavailable',
    'signal/rate': 'Too many signals',
    'chats/rate': 'Too many requests',
    'call/rate': 'Too many calls',
  },

  sessions: new Map(),
  rates: new Map(),

  pending(client, peer) {
    const state = domain.auth.states.get(client);
    if (
      !state?.guest ||
      !state.issued ||
      state.ended ||
      !domain.auth.isEstablished(client) ||
      domain.guests.sessions.has(client)
    ) {
      throw unavailable();
    }
    if (peer !== undefined && !domain.admission.serves({ userId: peer })) {
      throw unavailable();
    }
    return state.guest;
  },

  async receive(client, task) {
    const { guests, conversation } = domain;
    try {
      guests.pending(client);
      charge(
        `address:${lib.shared.sourceOf(client)}`,
        config.guests.introductions,
        'guest/unavailable',
      );
      const state = domain.auth.states.get(client);
      state.pending ??= new AbortController();
      const { signal } = state.pending;
      await domain.admission.load();
      await conversation.load();
      return await conversation.serial(() =>
        task(guests.pending(client), signal),
      );
    } catch {
      return unavailable();
    }
  },

  async evidence(client, args) {
    const { guests, conversation: talks, accounts } = domain;
    return guests.receive(client, async (origin, signal) => {
      const { userId, after, events, conversation, token, request } =
        args ?? {};
      if (!bounded(events) || !isIntegerInRange(after)) {
        throw unavailable();
      }
      const { ids } = talks.lib();
      const { low, high } = ids.peersOf(conversation);
      if (userId !== low && userId !== high) throw unavailable();
      const peer = userId === low ? high : low;
      const entry = talks.table.get(conversation);
      if ((token === undefined) === (request === undefined)) {
        throw unavailable();
      }
      const check = () => {
        guests.pending(client, peer);
        if (entry?.blocked || domain.admission.serves({ userId })) {
          throw unavailable();
        }
        if (token !== undefined) return talks.invitation(token, peer, entry);
        const pair =
          entry?.previous?.digest === request ? entry.previous : entry;
        if (
          !pair ||
          pair.removed ||
          pair.foreign !== userId ||
          pair.digest !== request ||
          talks.table.get(conversation) !== entry
        ) {
          throw unavailable();
        }
        const here = pair.from === peer ? pair.ask.home : pair.ask.peerHome;
        if (here.endpoint !== origin || !talks.here(here)) throw unavailable();
        return null;
      };
      const hash = check();
      return accounts.extend(userId, after, events, hash, { check, signal });
    });
  },

  lookup(userId) {
    const list = domain.accounts.foreign.get(userId);
    return list && !list.fork ? list.state : null;
  },

  async attach(client, principal, guest, issued) {
    const { guests, conversation: talks } = domain;
    const { userId, deviceId, sessionId } = principal;
    const { peer, conversation, replica, seq, head } = guest;
    const origin = guests.pending(client, peer);
    const entry = talks.current(conversation);
    if (entry?.foreign !== userId || !entry.accept) throw unavailable();
    await talks.verifyPair(entry, entry.accept, true);
    const local = entry.from === peer;
    const home = local ? entry.ask.home : entry.ask.peerHome;
    if (
      !talks.here(home) ||
      home.endpoint !== origin ||
      home.replica !== replica ||
      (local && !entry.local) ||
      !talks.active(conversation)
    ) {
      throw unavailable();
    }
    guests.pending(client, peer);
    const record = guests.lookup(userId);
    if (
      record?.seq !== seq ||
      record.head !== head ||
      talks.current(conversation) !== entry ||
      Date.now() - issued.issuedAt >= issued.challenge.ttl
    ) {
      throw unavailable();
    }
    const controller = new AbortController();
    const chat = `direct:${conversation}`;
    const session = {
      userId,
      deviceId,
      peer,
      chat,
      conversation,
      sessionId,
      request: entry.digest,
      controller,
      signal: controller.signal,
      timer: null,
      usedAt: Date.now(),
    };
    if (!guests.valid(client, session) || guests.full(userId, peer)) {
      throw unavailable();
    }
    const state = domain.auth.states.get(client);
    state.pending?.abort();
    domain.auth.table.drop(client);
    guests.sessions.set(client, session);
    domain.auth.know(client);
    const expire = () => {
      const left = config.auth.idle - (Date.now() - session.usedAt);
      if (left <= 0) {
        guests.end(client);
        return;
      }
      session.timer = setTimeout(expire, left);
      session.timer.unref?.();
    };
    expire();
    return { sessionId };
  },

  full(userId, peer) {
    const { sessions } = domain.guests;
    const limits = config.guests;
    if (
      sessions.size >= limits.total ||
      domain.auth.total + sessions.size >= config.auth.sessions
    ) {
      return true;
    }
    let from = 0;
    let to = 0;
    for (const session of sessions.values()) {
      if (session.userId === userId) from++;
      if (session.peer === peer) to++;
    }
    return from >= limits.account || to >= limits.destination;
  },

  valid(client, session) {
    const { userId, deviceId, peer, conversation, request, usedAt } = session;
    if (
      !domain.auth.isEstablished(client) ||
      Date.now() - usedAt >= config.auth.idle
    ) {
      return false;
    }
    const talks = domain.conversation;
    if (!talks.active(conversation)) return false;
    const entry = talks.current(conversation);
    if (
      entry.foreign !== userId ||
      (entry.from !== peer && entry.to !== peer) ||
      entry.digest !== request
    ) {
      return false;
    }
    const record = domain.guests.lookup(userId);
    return (
      record && domain.accounts.library().isFullAt(record, deviceId, Infinity)
    );
  },

  access(client, method, chat, sessionId) {
    const self = domain.guests;
    const session = self.sessions.get(client);
    if (
      !session ||
      !METHODS.has(method) ||
      chat !== session.chat ||
      (sessionId !== undefined && sessionId !== session.sessionId)
    ) {
      return null;
    }
    if (!self.valid(client, session)) {
      self.end(client);
      return null;
    }
    const { userId, deviceId, peer, signal } = session;
    const record = self.lookup(userId);
    return {
      userId,
      deviceId,
      peer,
      sessionId: session.sessionId,
      signal,
      record,
    };
  },

  revalidate() {
    const self = domain.guests;
    for (const [client, session] of self.sessions) {
      if (!self.valid(client, session)) self.end(client);
    }
  },

  end(client) {
    const state = domain.auth.states.get(client);
    if (state) {
      state.ended = true;
      state.pending?.abort();
    }
    const { sessions } = domain.guests;
    const session = sessions.get(client);
    if (!session) return;
    sessions.delete(client);
    client.finalizeSession();
    clearTimeout(session.timer);
    session.controller.abort();
    db.globalstorage.permissions.revokeClient(client);
    domain.presence.release(client);
    domain.call.drop(client).catch((error) => console.error(error));
  },

  owns(client, session, method, args) {
    const { deviceId, userId, chat } = session;
    if (args.chat !== undefined && args.chat !== chat) return false;
    if (args.handoff !== undefined || args.resume === true) return false;
    const call = domain.call.calls.get(args.call);
    if (call?.guest && call.guest.sessionId !== session.sessionId) return false;
    if (method === 'call/end') {
      if (call?.chat !== chat || call.host !== userId) return false;
      return call.participants
        .values()
        .some(
          (item) =>
            item.client === client &&
            item.peer === userId &&
            (args.endpoint === undefined || args.endpoint === item.endpoint),
        );
    }
    const endpoint = method === 'call/signal' ? args.from : args.endpoint;
    if (
      typeof endpoint !== 'string' ||
      !endpoint.startsWith(`${deviceId}:`) ||
      endpoint.length === deviceId.length + 1
    ) {
      return false;
    }
    if (method === 'call/start') return args.chat === chat;
    if (call?.chat !== chat) return false;
    const member = call.participants.get(endpoint);
    return member?.client === client && member.peer === userId;
  },

  async check(client, method, args = {}) {
    const self = domain.guests;
    const session = self.sessions.get(client);
    if (!session) {
      const state = domain.auth.states.get(client);
      const isBefore = !state?.ended && domain.auth.isEstablished(client);
      return isBefore && BEFORE.has(method) ? null : deny();
    }
    const { chat, userId, peer, sessionId } = session;
    if (!self.access(client, method, chat, sessionId)) return deny();
    if (!args || (args.chat !== undefined && args.chat !== chat)) return deny();
    if (args.userId !== undefined && args.userId !== userId) return deny();
    if (method.startsWith('chats/') && args.chat !== chat) return deny();
    if (method === 'signal/send') {
      if (args.scope !== chat) return deny();
      if (args.data?.kind === 'knock' && args.to !== peer) return deny();
    }
    if (
      method.startsWith('call/') &&
      !self.owns(client, session, method, args)
    ) {
      return deny();
    }
    if (method === 'blob/transfer') {
      if (
        args.mode === 'write' ? args.chat !== chat : args.mode !== 'release'
      ) {
        return deny();
      }
    }
    if (
      UPLOAD.has(method) ||
      (method === 'blob/transfer' && args.mode === 'release')
    ) {
      if (!domain.blobs.tokens.has(args.token)) return deny();
      try {
        const grant = db.globalstorage.permissions.use(args.token, { client });
        if (!grant.uploads) return deny();
        if (UPLOAD.has(method)) await grant.binary('write', args.reference);
        if (
          !self.access(client, method, chat, sessionId) ||
          grant.signal.aborted
        ) {
          return deny();
        }
      } catch {
        return deny();
      }
    }
    const limits = RATES.get(method);
    if (limits) {
      const [kind, code] = limits;
      const rates = config.guests;
      const window = kind === 'signals' ? rates.signalWindow : rates.window;
      const count =
        kind === 'append' && Array.isArray(args.ops)
          ? Math.max(1, args.ops.length)
          : 1;
      try {
        charge(`${kind}:from:${userId}`, rates[kind], code, count, window);
        charge(
          `${kind}:to:${peer}`,
          rates[kind] * rates.multiplier,
          code,
          count,
          window,
        );
      } catch (error) {
        return deny(error);
      }
    }
    session.usedAt = Date.now();
    return null;
  },
});
