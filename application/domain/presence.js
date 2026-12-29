const DEVICE = /^[0-9a-f]{64}$/;
const ACCOUNT = /^account:([0-9a-f]{64})$/;
const MESH_KINDS = ['knock', 'refuse'];
const MAX_CODE = 32;
const RATE_WINDOW = 10_000;
const MAX_RATE = 256;
const PAGE = 256;
const MEMBER_PAGES = 4;
const MAX_WATCHED = 256;
const CHANGED_MS = 1000;

const { fail } = lib.shared;
const { isIntegerInRange } = metarhia.metautil;

const matches = (value, pattern) =>
  typeof value === 'string' && pattern.test(value);

// A knock, or a refusal with its code
const meshFrame = (message) => {
  const { protocol, kind, code } = message ?? {};
  if (protocol !== 'xxii:mesh' || !MESH_KINDS.includes(kind)) return null;
  if (kind === 'knock') return { protocol, kind };
  const isCode = typeof code === 'string' && code.length <= MAX_CODE;
  return isCode ? { protocol, kind, code } : null;
};

const publicOf = ({ peer, userId, nick, status }) => ({
  peer,
  userId,
  nick,
  status,
});

const frameOf = (data, source, to) => {
  if (data?.protocol === 'xxii:mesh') return meshFrame(data);
  return matches(to, DEVICE) ? lib.signal.frameOf(data, source, to) : null;
};

const SHARED = ['direct', 'chat'];

const unavailable = () => fail('guest/unavailable');

const routes = new WeakMap();

const bind = (client, device, route) => {
  const own = routes.get(client) ?? new Map();
  routes.set(client, own);
  own.set(route.scope + device, route);
};

const unbind = (route) => {
  const { guest, local, scope, from, to } = route;
  routes.get(guest)?.delete(scope + to);
  routes.get(local)?.delete(scope + from);
};

const forget = (client) => {
  for (const route of routes.get(client)?.values() ?? []) unbind(route);
};

const announced = (client, peer, device) => {
  const principal = domain.auth.principal(client);
  if (
    principal?.kind !== 'full' ||
    principal.userId !== peer ||
    principal.deviceId !== device ||
    domain.presence.clients.get(device) !== client ||
    !domain.admission.serves(principal)
  ) {
    return null;
  }
  return principal;
};

const knock = (guest, access, scope, data) => {
  const { peer, deviceId: from, userId, sessionId } = access;
  const { clients, byUser } = domain.presence;
  let sent = 0;
  forget(guest);
  for (const to of byUser.get(peer) ?? []) {
    const local = clients.get(to);
    const owner = announced(local, peer, to);
    if (!owner || from === to) continue;
    const known = routes.get(local)?.get(scope + from);
    if (known) continue;
    if (!domain.guests.access(guest, 'signal/send', scope, sessionId)) {
      return unavailable();
    }
    const route = {
      guest,
      local,
      peer,
      scope,
      from,
      to,
      sessionId,
      owner: owner.sessionId,
      generation: '',
    };
    bind(guest, to, route);
    bind(local, from, route);
    local.emit('signal/message', { scope, from, userId, data });
    if (++sent === 2) break;
  }
  return sent ? true : fail('signal/offline');
};

const forward = (route, sender, from, userId, data) => {
  const { guest, local, peer, scope, sessionId } = route;
  const outgoing = sender === guest;
  const refused = () => (outgoing ? unavailable() : fail('signal/offline'));
  const owner = announced(local, peer, route.to);
  const access = domain.guests.access(guest, 'signal/send', scope, sessionId);
  if (
    !access ||
    !owner ||
    owner.sessionId !== route.owner ||
    access.deviceId !== route.from ||
    access.peer !== peer ||
    from !== (outgoing ? route.from : route.to)
  ) {
    unbind(route);
    return refused();
  }
  if (data.kind === 'refuse') {
    unbind(route);
  } else if (data.kind === 'knock') {
    if (outgoing || route.generation || from > route.from) return refused();
  } else {
    const type = data.description?.type;
    const expected = from > data.target ? 'offer' : 'answer';
    if (type && type !== expected) return refused();
    if (!route.generation) {
      if (type !== 'offer') return refused();
      route.generation = data.generation;
    }
    if (route.generation !== data.generation) return refused();
  }
  const receiver = outgoing ? local : guest;
  receiver.emit('signal/message', { scope, from, userId, data });
  return true;
};

// Online devices of a scope that both accounts share (S1): the own
// account, an established direct chat, a chat with a roster of both
({
  errors: {
    'guest/unavailable': 'Guest access is unavailable',
    'auth/required': 'Authentication is required',
    'presence/scope': 'Not a scope of this account',
    'presence/invalid': 'Invalid request',
    'signal/scope': 'The devices share no such scope',
    'signal/offline': 'The device is not online',
    'signal/invalid': 'Invalid signal',
    'signal/rate': 'Too many signals',
  },

  devices: new Map(),
  clients: new Map(),
  owners: new WeakMap(),
  byUser: new Map(),
  watchers: new Map(),
  watching: new WeakMap(),
  rates: new WeakMap(),
  pending: new Set(),
  timer: null,

  announce(client, { peer, nick, status }) {
    const presence = domain.presence;
    const principal = domain.auth.principal(client);
    const isOwn =
      principal !== null &&
      peer === principal.deviceId &&
      principal.kind === 'full' &&
      typeof nick === 'string';
    if (!isOwn) return false;
    const previous = presence.owners.get(client);
    if (previous && previous !== peer) presence.leave(client);
    const entry = {
      peer,
      userId: principal.userId,
      nick: nick.slice(0, 32),
      status: status === 'away' ? 'away' : 'online',
    };
    const known = presence.devices.get(peer);
    const isSame =
      presence.clients.get(peer) === client &&
      known?.nick === entry.nick &&
      known.status === entry.status;
    if (isSame) return true;
    const other = presence.clients.get(peer);
    if (other !== undefined && other !== client) presence.leave(other);
    presence.owners.set(client, peer);
    presence.clients.set(peer, client);
    presence.devices.set(peer, entry);
    const own = presence.byUser.get(principal.userId) ?? new Set();
    presence.byUser.set(principal.userId, own.add(peer));
    domain.auth.watch(client);
    presence.touch(principal.userId);
    return true;
  },

  leave(client) {
    forget(client);
    const presence = domain.presence;
    const peer = presence.owners.get(client);
    if (!peer) return;
    presence.owners.delete(client);
    if (presence.clients.get(peer) !== client) return;
    presence.clients.delete(peer);
    const { userId } = presence.devices.get(peer);
    presence.devices.delete(peer);
    const own = presence.byUser.get(userId);
    own?.delete(peer);
    if (own?.size === 0) presence.byUser.delete(userId);
    presence.touch(userId);
  },

  release(client) {
    const presence = domain.presence;
    presence.leave(client);
    for (const scope of presence.watching.get(client) ?? []) {
      presence.unwatch(client, scope);
    }
    presence.watching.delete(client);
  },

  peerOf(client) {
    const peer = domain.presence.owners.get(client);
    return typeof peer === 'string' ? peer : '';
  },

  // Scopes

  async shares(principal, scope) {
    if (principal === null || typeof scope !== 'string') return false;
    const account = ACCOUNT.exec(scope);
    if (account !== null) {
      const reads = domain.admission.permits(principal, 'read');
      return reads && account[1] === principal.userId;
    }
    const chat = domain.chats.chatOf(scope);
    const isRoster = SHARED.includes(chat?.kind) && chat.mode !== 'open';
    if (!isRoster) return false;
    const { read } = await domain.chats.rights(principal, chat);
    return read;
  },

  // Accounts of a scope from `after`, a page of member records at a time
  async accountsOf(scope, after) {
    const account = ACCOUNT.exec(scope);
    if (account !== null) return { users: [account[1]], next: null };
    const chat = domain.chats.chatOf(scope);
    if (chat.kind === 'direct') {
      const { low, high } = domain.chats.library().ids.peersOf(chat.id);
      return { users: [low, high], next: null };
    }
    const page = await domain.chats.membersPage(scope, after, PAGE);
    const users = page.map(({ userId }) => userId);
    return { users, next: users.length < PAGE ? null : users.at(-1) };
  },

  async list(client, args) {
    const presence = domain.presence;
    try {
      const { scope, after = '', limit = PAGE } = args ?? {};
      const isLimit = isIntegerInRange(limit, 1, PAGE);
      const isAfter = after === '' || matches(after, DEVICE);
      if (!isLimit || !isAfter || typeof scope !== 'string') {
        return fail('presence/invalid');
      }
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      const may = await presence.shares(principal, scope);
      if (!may) return fail('presence/scope');
      const devices = [];
      let from = after;
      for (let round = 0; round < MEMBER_PAGES; round++) {
        const { users, next } = await presence.accountsOf(scope, from);
        for (const userId of users) {
          if (userId <= after) continue;
          const own = presence.byUser.get(userId) ?? [];
          const found = [...own].map((peer) => presence.devices.get(peer));
          if (devices.length > 0 && devices.length + found.length > limit) {
            return { devices, next: from };
          }
          devices.push(...found.map(publicOf));
          from = userId;
        }
        if (next === null) {
          presence.watch(client, scope);
          return { devices, next: null };
        }
      }
      return { devices, next: from };
    } catch (error) {
      return lib.shared.recover(error, 'presence/invalid');
    }
  },

  // `presence/changed` goes to the devices that listed a scope

  watch(client, scope) {
    const presence = domain.presence;
    const mine = presence.watching.get(client) ?? new Set();
    presence.watching.set(client, mine);
    if (!mine.has(scope) && mine.size >= MAX_WATCHED) {
      presence.unwatch(client, mine.values().next().value);
    }
    mine.add(scope);
    const clients = presence.watchers.get(scope) ?? new Set();
    presence.watchers.set(scope, clients.add(client));
    domain.auth.watch(client);
  },

  unwatch(client, scope) {
    const presence = domain.presence;
    presence.watching.get(client)?.delete(scope);
    const clients = presence.watchers.get(scope);
    clients?.delete(client);
    if (clients?.size === 0) presence.watchers.delete(scope);
  },

  touch(userId) {
    const presence = domain.presence;
    presence.pending.add(userId);
    if (presence.timer !== null) return;
    presence.timer = setTimeout(() => {
      presence.timer = null;
      presence.flush().catch((error) => console.error(error));
    }, CHANGED_MS);
    presence.timer.unref?.();
  },

  // The watched scopes of the accounts whose devices came or went
  async flush() {
    const presence = domain.presence;
    const users = [...presence.pending];
    presence.pending.clear();
    const scopes = new Set();
    for (const userId of users) {
      for (const scope of await presence.scopesOf(userId)) scopes.add(scope);
    }
    const data = new Map();
    for (const scope of scopes) {
      const clients = presence.watchers.get(scope) ?? new Set();
      for (const client of [...clients]) {
        const principal = domain.auth.principal(client);
        const may = await presence.shares(principal, scope);
        if (!may) {
          presence.unwatch(client, scope);
          continue;
        }
        if (!data.has(scope)) data.set(scope, Object.freeze({ scope }));
        client.emit('presence/changed', data.get(scope));
      }
    }
  },

  // The own account and every chat with a member record of the account
  async scopesOf(userId) {
    const { watchers } = domain.presence;
    const found = [];
    const own = `account:${userId}`;
    if (watchers.has(own)) found.push(own);
    const start = userId.length + 1;
    let after = '';
    for (;;) {
      const places = await domain.chats.placesPage(userId, after, PAGE);
      for (const { data } of places) {
        after = data.account.slice(start);
        if (watchers.has(after)) found.push(after);
      }
      if (places.length < PAGE) return found;
    }
  },

  // Signals

  async signal(sender, args) {
    const presence = domain.presence;
    try {
      const { scope, to, data } = args ?? {};
      if (domain.auth.states.get(sender)?.guest) {
        const access = domain.guests.access(sender, 'signal/send', scope);
        if (!access) return unavailable();
        const { deviceId, userId, peer } = access;
        const frame = frameOf(data, deviceId, to);
        if (!frame) return fail('signal/invalid');
        if (frame.kind === 'knock') {
          return to === peer
            ? knock(sender, access, scope, frame)
            : unavailable();
        }
        const route = routes.get(sender)?.get(scope + to);
        if (!route) return unavailable();
        return forward(route, sender, deviceId, userId, frame);
      }
      const principal = domain.auth.principal(sender);
      if (principal === null) return fail('auth/required');
      const source = presence.peerOf(sender);
      if (source !== principal.deviceId) return fail('signal/offline');
      const frame = frameOf(data, source, to);
      const isScope = typeof scope === 'string';
      if (!isScope || !matches(to, DEVICE) || frame === null) {
        return fail('signal/invalid');
      }
      lib.limiter.touch(presence.rates, sender, {
        now: Date.now(),
        window: RATE_WINDOW,
        rate: MAX_RATE,
        code: 'signal/rate',
      });
      const route = routes.get(sender)?.get(scope + to);
      if (route) return forward(route, sender, source, principal.userId, frame);
      // The sender's scope first; a target outside it reads as offline
      const { serves } = domain.admission;
      const isOwn = await presence.shares(principal, scope);
      if (!serves(principal) || !isOwn) return fail('signal/scope');
      const receiver = presence.clients.get(to);
      const target = receiver ? domain.auth.principal(receiver) : null;
      const isOnline = target?.deviceId === to && serves(target);
      const isThere = isOnline ? await presence.shares(target, scope) : false;
      if (!isThere) return fail('signal/offline');
      const isSame =
        domain.auth.principal(sender)?.sessionId === principal.sessionId &&
        presence.clients.get(to) === receiver;
      if (!isSame) return fail('signal/offline');
      const { userId } = principal;
      const message = { scope, from: source, userId, data: frame };
      receiver.emit('signal/message', message);
      return true;
    } catch (error) {
      return lib.shared.recover(error, 'signal/invalid');
    }
  },
});
