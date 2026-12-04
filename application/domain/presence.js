const DEVICE = /^[0-9a-f]{64}$/;
const GENERATION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const MEDIA_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const PRIVATE_TTL = 30_000;
const RETIRED_TTL = 120_000;
const RATE_WINDOW = 10_000;
const MAX_RATE = 256;
const MAX_ROUTES = 256;
const MAX_ROUTES_PER_CLIENT = 16;
const MAX_RETIRED = 2048;
const MAX_FRAMES = 512;
const MAX_SDP_BYTES = 65_536;
const MAX_ICE_BYTES = 2_048;

const matches = (value, pattern) =>
  typeof value === 'string' && pattern.test(value);

const bounded = (value, limit) =>
  typeof value === 'string' &&
  value.length <= limit &&
  Buffer.byteLength(value, 'utf8') <= limit;

const provided = (value) => value !== null && value !== undefined;

const mediaFrame = (frame) =>
  Boolean(frame.media) ||
  /(?:^|\n)m=(?:audio|video)\s/i.test(frame.description?.sdp ?? '');

const privateFrame = (message, source) => {
  const { target, generation, protocol, version } = message ?? {};
  if (
    protocol !== 'metacom:rtc' ||
    version !== 1 ||
    message.source !== source ||
    !matches(target, DEVICE) ||
    target === source ||
    !matches(generation, GENERATION)
  ) {
    return null;
  }
  const { description, candidate, media } = message;
  const frame = { protocol, version, source, target, generation };
  if (description !== undefined) {
    const { type, sdp } = description ?? {};
    if (
      candidate !== undefined ||
      (type !== 'offer' && type !== 'answer') ||
      !bounded(sdp, MAX_SDP_BYTES) ||
      sdp.length === 0
    ) {
      return null;
    }
    frame.description = { type, sdp };
    if (media !== undefined) {
      if (type !== 'offer' || !media || typeof media !== 'object') return null;
      const entries = Object.entries(media);
      if (
        Array.isArray(media) ||
        entries.length === 0 ||
        entries.length > 8 ||
        !entries.every(
          ([mid, slot]) => matches(mid, MEDIA_ID) && matches(slot, MEDIA_ID),
        )
      ) {
        return null;
      }
      frame.media = Object.fromEntries(entries);
    }
    return frame;
  }
  if (media !== undefined) return null;
  const {
    candidate: line,
    sdpMid,
    sdpMLineIndex,
    usernameFragment,
  } = candidate ?? {};
  if (
    !bounded(line, MAX_ICE_BYTES) ||
    (provided(sdpMid) && !bounded(sdpMid, 64)) ||
    (provided(sdpMLineIndex) &&
      (!Number.isSafeInteger(sdpMLineIndex) ||
        sdpMLineIndex < 0 ||
        sdpMLineIndex > 65_535)) ||
    (provided(usernameFragment) && !bounded(usernameFragment, 256))
  ) {
    return null;
  }
  frame.candidate = {
    candidate: line,
    sdpMid,
    sdpMLineIndex,
    usernameFragment,
  };
  return frame;
};

const sameSession = (left, right) =>
  left?.deviceId === right.deviceId && left.sessionId === right.sessionId;

const endpointsOf = (route, source) =>
  route.source.principal.deviceId === source
    ? [route.source, route.target]
    : [route.target, route.source];

const directScope = (left, right) => {
  const [low, high] = left < right ? [left, right] : [right, left];
  return { class: 'direct', conversation: `${low}_${high}` };
};

({
  peers: new Map(),
  clients: new Map(),
  owners: new WeakMap(),
  watched: new WeakSet(),
  privateRates: new WeakMap(),
  privateRoutes: new Map(),
  privateMembers: new WeakMap(),
  privateRetired: new Map(),

  announce(client, { peer, nick, status }) {
    const { peers, clients, owners, watched } = domain.presence;
    const principal = domain.auth.principal(client);
    if (
      principal === null ||
      peer !== principal.deviceId ||
      !principal.perms.includes('send-message') ||
      typeof nick !== 'string'
    ) {
      return false;
    }
    const previous = owners.get(client);
    if (previous && previous !== peer) domain.presence.leave(client);
    owners.set(client, peer);
    clients.set(peer, client);
    const state = status === 'away' ? 'away' : 'online';
    peers.set(peer, {
      peer,
      userId: principal.userId,
      nick: nick.slice(0, 32),
      status: state,
      seen: Date.now(),
    });
    if (!watched.has(client)) {
      watched.add(client);
      client.on('close', () => domain.presence.leave(client));
    }
    return domain.presence.publish();
  },

  leave(client) {
    const { peers, clients, owners } = domain.presence;
    const peer = owners.get(client);
    if (!peer) return;
    owners.delete(client);
    if (clients.get(peer) !== client) return;
    clients.delete(peer);
    const entry = peers.get(peer);
    if (entry) {
      entry.status = 'offline';
      entry.seen = Date.now();
    }
    domain.presence.publish();
  },

  peerOf(client) {
    const peer = domain.presence.owners.get(client);
    return typeof peer === 'string' ? peer : '';
  },

  list() {
    return Array.from(domain.presence.peers.values());
  },

  publish() {
    const peers = domain.presence.list();
    const data = Object.freeze({ peers });
    for (const client of domain.presence.clients.values()) {
      client.emit('presence/update', data);
    }
    return peers;
  },

  signal(sender, message) {
    const source = domain.presence.peerOf(sender);
    const isRtc = message?.protocol === 'metacom:rtc';
    const principal = domain.auth.principal(sender);
    if (
      !isRtc ||
      !source ||
      message.source !== source ||
      principal?.deviceId !== source
    ) {
      return false;
    }
    const client = domain.presence.clients.get(message.target);
    if (!client) return false;
    client.emit('signal/message', message);
    return true;
  },

  privateRate(client, now) {
    const { privateRates } = domain.presence;
    const current = privateRates.get(client);
    if (!current || now - current.start >= RATE_WINDOW) {
      privateRates.set(client, { start: now, used: 1 });
      return true;
    }
    if (current.used >= MAX_RATE) return false;
    current.used++;
    return true;
  },

  retirePrivate(key, now) {
    const { privateRoutes, privateMembers, privateRetired } = domain.presence;
    const route = privateRoutes.get(key);
    if (!route) return;
    privateRoutes.delete(key);
    privateMembers.get(route.source.client)?.delete(key);
    privateMembers.get(route.target.client)?.delete(key);
    privateRetired.set(key, now + RETIRED_TTL);
    if (privateRetired.size <= MAX_RETIRED) return;
    privateRetired.delete(privateRetired.keys().next().value);
  },

  sweepPrivate(now) {
    const presence = domain.presence;
    for (const [key, route] of presence.privateRoutes) {
      if (route.expires <= now) presence.retirePrivate(key, now);
    }
    for (const [key, expires] of presence.privateRetired) {
      if (expires > now) break;
      presence.privateRetired.delete(key);
    }
  },

  async maySignal(source, target, media) {
    const { require } = domain.auth;
    const left = source.principal.userId;
    const right = target.principal.userId;
    let checks;
    if (left === right) {
      const scope = { class: 'personal', userId: left };
      checks = [
        require(source.client, 'read-personal', scope),
        require(target.client, 'read-personal', scope),
      ];
    } else {
      const scope = directScope(left, right);
      const conversations = domain.conversation;
      await conversations.load();
      if (
        !conversations.established(scope.conversation) ||
        !conversations.involves(scope.conversation, left) ||
        !conversations.involves(scope.conversation, right)
      ) {
        return false;
      }
      checks = [
        require(source.client, 'send-message', scope),
        require(target.client, 'read-direct', scope),
      ];
    }
    if (media) {
      checks.push(
        require(source.client, 'receive-call'),
        require(target.client, 'receive-call'),
      );
    }
    const allowed = await Promise.all(checks);
    return allowed.every((result) => !(result instanceof DomainError));
  },

  trackPrivate(client, key) {
    const { privateMembers } = domain.presence;
    let armed = privateMembers.get(client);
    if (!armed) {
      armed = new Set();
      privateMembers.set(client, armed);
      client.on('close', () => {
        const now = Date.now();
        for (const route of armed) domain.presence.retirePrivate(route, now);
      });
    }
    armed.add(key);
  },

  openPrivate(key, source, target, now) {
    const presence = domain.presence;
    const { privateRoutes, privateMembers, privateRetired } = presence;
    if (
      privateRetired.has(key) ||
      privateRoutes.size >= MAX_ROUTES ||
      privateMembers.get(source.client)?.size >= MAX_ROUTES_PER_CLIENT ||
      privateMembers.get(target.client)?.size >= MAX_ROUTES_PER_CLIENT
    ) {
      return null;
    }
    const route = {
      source,
      target,
      expires: now + PRIVATE_TTL,
      offer: '',
      answer: '',
      media: false,
      seen: new Set(),
    };
    privateRoutes.set(key, route);
    presence.trackPrivate(source.client, key);
    presence.trackPrivate(target.client, key);
    return route;
  },

  relayPrivate(route, target, frame) {
    const { source, description } = frame;
    const hash = node.crypto
      .createHash('sha256')
      .update(JSON.stringify(frame))
      .digest('hex');
    if (route.seen.has(hash)) return true;
    if (route.seen.size >= MAX_FRAMES) return false;
    if (description?.type === 'offer') {
      if (route.offer) return false;
      route.offer = source;
    }
    if (description?.type === 'answer') {
      if (!route.offer || route.offer === source || route.answer) return false;
      route.answer = source;
    }
    if (mediaFrame(frame)) route.media = true;
    target.client.emit('signal/privateMessage', frame);
    route.seen.add(hash);
    return true;
  },

  async private(sender, message) {
    const presence = domain.presence;
    const principal = domain.auth.principal(sender);
    if (!principal || !presence.privateRate(sender, Date.now())) return false;
    const frame = privateFrame(message, principal.deviceId);
    if (!frame) return false;
    const { source, target, generation } = frame;
    const [low, high] = source < target ? [source, target] : [target, source];
    const key = `${low}/${high}/${generation}`;
    const now = Date.now();
    presence.sweepPrivate(now);
    const known = presence.privateRoutes.get(key);
    const bound = known ? endpointsOf(known, source) : null;
    if (bound && !sameSession(principal, bound[0].principal)) return false;
    if (bound && bound[0].client !== sender) return false;
    if (
      !bound &&
      (frame.description?.type === 'answer' || presence.privateRetired.has(key))
    ) {
      return false;
    }
    const receiver = bound?.[1].client ?? presence.clients.get(target);
    if (!receiver || receiver === sender) return false;
    const destination = domain.auth.principal(receiver);
    if (destination?.deviceId !== target) return false;
    if (bound && !sameSession(destination, bound[1].principal)) return false;
    const from = { client: sender, principal };
    const to = { client: receiver, principal: destination };
    const media = known?.media || mediaFrame(frame);
    const permitted = await presence.maySignal(from, to, media);
    if (!permitted) return false;
    if (
      !sameSession(domain.auth.principal(sender), principal) ||
      !sameSession(domain.auth.principal(receiver), destination)
    ) {
      return false;
    }
    const current = presence.privateRoutes.get(key);
    if (current) {
      const [left, right] = endpointsOf(current, source);
      if (
        current.expires <= Date.now() ||
        (current.media && !media) ||
        left.client !== sender ||
        right.client !== receiver ||
        !sameSession(principal, left.principal) ||
        !sameSession(destination, right.principal)
      ) {
        return false;
      }
      return presence.relayPrivate(current, to, frame);
    }
    if (presence.clients.get(target) !== receiver) return false;
    const route = presence.openPrivate(key, from, to, Date.now());
    return route ? presence.relayPrivate(route, to, frame) : false;
  },
});
