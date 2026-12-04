const MAX_EVENTS = 64;
const MAX_BYTES = 8192;

const fail = (code, cause) => {
  if (typeof cause === 'string' && cause !== '') {
    return new DomainError(code, { cause });
  }
  return new DomainError(code);
};

const isPosition = (value) => Number.isSafeInteger(value) && value >= 0;

const messages = new Map([
  ['store/missing-predecessor', 'chain/unknown'],
  ['store/chain-limit', 'chain/size'],
  ['store/full', 'chain/quota'],
]);

({
  states: new WeakMap(),
  subscribers: new Map(),

  lib() {
    return domain.protected.library();
  },

  async open(client) {
    const principal = domain.auth.principal(client);
    if (principal === null) return fail('auth/required');
    const { cache } = domain.auth.shared();
    const store = await cache.get(principal.userId);
    const status = store === null ? null : await store.status();
    if (status === null || !status.state.devices.has(principal.deviceId)) {
      return fail('auth/revoked');
    }
    return { principal, store, status };
  },

  touch(client, count) {
    const { states } = domain.chain;
    const { window, rate } = config.protected;
    const now = domain.protected.now();
    let state = states.get(client);
    if (state === undefined || now - state.start >= window) {
      state = { start: now, count: 0 };
      states.set(client, state);
    }
    state.count += count;
    if (state.count > rate) throw fail('protected/rate');
  },

  async history(client, args) {
    try {
      const found = await domain.chain.open(client);
      if (found instanceof DomainError) return found;
      const { after = 0, limit = MAX_EVENTS, user } = args ?? {};
      if (!isPosition(after) || !isPosition(limit)) {
        return fail('protected/invalid');
      }
      domain.chain.touch(client, 1);
      let { store, status } = found;
      if (user !== undefined && user !== found.principal.userId) {
        const peer = await domain.chain.peer(found.principal, user);
        if (peer instanceof DomainError) return peer;
        store = peer;
        status = await store.status();
      }
      const all = await store.historyTo(status.head);
      const count = Math.min(limit, MAX_EVENTS);
      const events = all.slice(after, after + count);
      const reply = { head: status.head, total: all.length, events };
      if (store === found.store) return reply;
      return { ...reply, genesis: domain.conversation.genesisOf(user) };
    } catch (error) {
      return error instanceof DomainError ? error : fail('protected/invalid');
    }
  },

  async peer(principal, user) {
    const talks = domain.conversation;
    await talks.load();
    if (!talks.shares(principal.userId, user)) return fail('chain/forbidden');
    const store = await talks.membership(user);
    return store === null ? fail('chain/unknown') : store;
  },

  async announce(client, args) {
    try {
      const found = await domain.chain.open(client);
      if (found instanceof DomainError) return found;
      const { events } = args ?? {};
      const isList = Array.isArray(events) && events.length <= MAX_EVENTS;
      const isText = (item) =>
        typeof item === 'string' && item.length <= MAX_BYTES;
      if (!isList || !events.every(isText)) return fail('chain/size');
      domain.chain.touch(client, 1 + events.length);
      const { principal, store } = found;
      let result = null;
      try {
        result = await store.submitChain(events);
      } catch (error) {
        const code = messages.get(error?.code);
        return code ? fail(code) : fail('chain/invalid', error?.code);
      }
      const learned = result.results.filter((i) => i.status !== 'duplicate');
      if (learned.length > 0) {
        await domain.auth.revalidate(principal.userId);
        domain.chain.notify(client, principal.userId, result.head);
      }
      return {
        head: result.head,
        learned: learned.length,
        conflict: result.conflict !== null,
      };
    } catch (error) {
      return error instanceof DomainError ? error : fail('protected/invalid');
    }
  },

  async subscribe(client) {
    const found = await domain.chain.open(client);
    if (found instanceof DomainError) return found;
    const { userId } = found.principal;
    const { subscribers } = domain.chain;
    const set = subscribers.get(userId) ?? new Set();
    if (!set.has(client)) {
      if (set.size >= config.protected.subscribers) {
        return fail('protected/quota');
      }
      set.add(client);
      subscribers.set(userId, set);
      client.on('close', () => set.delete(client));
    }
    return { head: found.status.head };
  },

  notify(source, userId, head) {
    const peers = domain.conversation.peersOf(userId);
    const targets = [userId, ...peers];
    for (const target of targets) {
      const set = domain.chain.subscribers.get(target);
      if (set === undefined) continue;
      const data = target === userId ? { head } : { head, user: userId };
      for (const client of [...set]) {
        if (client === source) continue;
        try {
          client.emit('protected/membership', data);
        } catch {
          set.delete(client);
        }
      }
    }
  },
});
