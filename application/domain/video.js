const ROOM = /^[0-9a-f]{64}$/;
const PEER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LEASE_MS = 45000;
const SWEEP_MS = 1000;
const MAX_GROUPS = 2048;
const MAX_MEMBERS = 12;
const MAX_SOURCES = 2;
const MAX_SHARES = 4;
const MAX_SERVED_SHARES = 32;
const MAX_GUESTS_FROM = 2;
const SIGNAL_WINDOW = 10000;
const MAX_SIGNALS = 120;
const RETRIES = 3;

const isRoom = (value) => typeof value === 'string' && ROOM.test(value);
const isPeer = (value) => typeof value === 'string' && PEER.test(value);
const isSmallString = (value, limit) =>
  typeof value === 'string' && value.length <= limit;

const isFailure = (value) => value instanceof DomainError;

const isServed = (client) => {
  const principal = domain.auth.states.get(client)?.principal ?? null;
  return domain.admission.serves(principal);
};

const roomsOf = (client) => {
  const userId = domain.auth.states.get(client)?.principal?.userId;
  const clients = domain.auth.sessions.get(userId) ?? [client];
  const found = new Set();
  for (const one of clients) {
    for (const room of domain.video.members.get(one)?.values() ?? []) {
      found.add(room);
    }
  }
  return found;
};

const sessionOf = (client) =>
  domain.auth.states.get(client)?.principal?.sessionId ?? null;

// The right to watch a file now: a link to it, or an entry of an open
// chat or feed that holds it
const rightOf = async (client, room, { token, chat, operation }) => {
  if (token !== undefined) {
    const binary = await domain.links.found(token, room);
    return binary ? { link: domain.links.hashOf(token) } : null;
  }
  const found = domain.chats.chatOf(chat);
  if (found === null || !domain.chats.isOpenChat(found)) return null;
  const lease = await domain.blobs.authorize(client, chat, 'read');
  if (isFailure(lease)) return null;
  const { scope } = lease;
  const binary = await domain.blobs.readable(scope, room, operation);
  return binary ? { link: null, scope, operation } : null;
};

const validSignal = (from, to, data) => {
  if (
    data?.protocol !== 'metacom:rtc' ||
    data.version !== 1 ||
    data.source !== from ||
    data.target !== to ||
    !isPeer(data.generation)
  ) {
    return false;
  }
  const { description, candidate } = data;
  if (description) {
    return (
      candidate === undefined &&
      ['offer', 'answer'].includes(description.type) &&
      typeof description.sdp === 'string' &&
      description.sdp.length <= 65536
    );
  }
  return (
    isSmallString(candidate?.candidate, 2048) &&
    (candidate.sdpMid === null || isSmallString(candidate.sdpMid, 64)) &&
    (candidate.sdpMLineIndex === null ||
      Number.isSafeInteger(candidate.sdpMLineIndex)) &&
    (candidate.usernameFragment === null ||
      candidate.usernameFragment === undefined ||
      isSmallString(candidate.usernameFragment, 256))
  );
};

({
  rooms: new Map(),
  groups: new Map(),
  open: new Map(),
  guests: new Map(),
  count: 0,
  swept: 0,
  members: new WeakMap(),
  links: new Map(),
  epoch: 0,

  publish(room, group) {
    const peers = [...group.keys()];
    for (const { client } of group.values()) {
      client.emit('video/peers', { room, peers });
    }
  },

  // A member by its right; a link knows the members it let in
  hold(room, peer, member, right) {
    const { links } = domain.video;
    const previous = member.right?.link;
    if (previous) links.get(previous)?.delete(`${room} ${peer}`);
    if (links.get(previous)?.size === 0) links.delete(previous);
    member.right = right;
    if (!right.link) return;
    const held = links.get(right.link) ?? new Map();
    held.set(`${room} ${peer}`, { room, peer });
    links.set(right.link, held);
  },

  // The fullest group of the file with a free place, so a group that
  // shrank fills before a new one opens
  placeOf(room, places) {
    const self = domain.video;
    let found = null;
    for (const group of self.open.get(room) ?? []) {
      if (group.size > (found?.size ?? -1)) found = group;
    }
    if (found !== null || places === MAX_MEMBERS) return found;
    for (const group of self.groups.get(room) ?? []) {
      if (group.size < places) return group;
    }
    return null;
  },

  create(room) {
    const self = domain.video;
    const group = new Map();
    const groups = self.groups.get(room) ?? new Set();
    self.groups.set(room, groups.add(group));
    self.count++;
    return group;
  },

  // Groups with a place for a viewer that is not a source
  fit(room, group) {
    const self = domain.video;
    const open = self.open.get(room) ?? new Set();
    const isOpen = group.size > 0 && group.size < MAX_MEMBERS;
    if (isOpen) open.add(group);
    else open.delete(group);
    if (open.size > 0) self.open.set(room, open);
    else self.open.delete(room);
  },

  guestsFrom(room, source) {
    return domain.video.guests.get(room)?.get(source) ?? 0;
  },

  countGuest(room, source, step) {
    const { guests } = domain.video;
    const counts = guests.get(room) ?? new Map();
    const count = (counts.get(source) ?? 0) + step;
    if (count > 0) counts.set(source, count);
    else counts.delete(source);
    if (counts.size > 0) guests.set(room, counts);
    else guests.delete(room);
  },

  leave(client, { room, peer }) {
    const self = domain.video;
    const peers = self.rooms.get(room);
    const member = peers?.get(peer);
    if (member?.client !== client) return false;
    self.hold(room, peer, member, { link: null });
    const { group } = member;
    group.delete(peer);
    peers.delete(peer);
    self.members.get(client)?.delete(peer);
    if (member.guest) self.countGuest(room, member.source, -1);
    self.fit(room, group);
    if (group.size > 0) {
      self.publish(room, group);
    } else {
      self.groups.get(room)?.delete(group);
      self.count--;
    }
    if (peers.size === 0) {
      self.rooms.delete(room);
      self.groups.delete(room);
      self.open.delete(room);
    }
    return true;
  },

  // A right ended: the member leaves at once and learns it
  expel(room, peer) {
    const client = domain.video.rooms.get(room)?.get(peer)?.client;
    if (!client) return;
    domain.video.leave(client, { room, peer });
    client.emit('video/peers', { room, peers: [] });
  },

  unlinked(hash) {
    const self = domain.video;
    self.epoch++;
    const held = self.links.get(hash);
    for (const { room, peer } of held?.values() ?? []) self.expel(room, peer);
  },

  ended(scope, operation) {
    const self = domain.video;
    self.epoch++;
    for (const [room, group] of self.rooms) {
      for (const [peer, { right }] of group) {
        const isEnded = right.scope === scope && right.operation === operation;
        if (isEnded) self.expel(room, peer);
      }
    }
  },

  drop(client) {
    const joined = domain.video.members.get(client);
    if (!joined) return;
    for (const [peer, room] of [...joined]) {
      domain.video.leave(client, { room, peer });
    }
  },

  // At most once a second: a sweep walks every member
  sweep() {
    const self = domain.video;
    const now = Date.now();
    if (now - self.swept < SWEEP_MS) return;
    self.swept = now;
    const cutoff = now - LEASE_MS;
    for (const [room, group] of self.rooms) {
      for (const [peer, { last, client }] of group) {
        if (last < cutoff) domain.video.leave(client, { room, peer });
      }
    }
  },

  // Checked at joining and at every renewal of the lease; a link withdrawn
  // or an entry erased meanwhile asks again
  async permit(client, room, args) {
    const self = domain.video;
    const session = sessionOf(client);
    for (let attempt = 0; attempt < RETRIES; attempt++) {
      const { epoch } = self;
      const right = await rightOf(client, room, args);
      if (sessionOf(client) !== session) return null;
      if (self.epoch === epoch) return right;
    }
    return null;
  },

  async announce(client, args) {
    const { room, peer, host, source } = args ?? {};
    if (!isRoom(room) || !isPeer(peer)) return null;
    if (domain.links.limit(client)) return null;
    const self = domain.video;
    const right = await self.permit(client, room, args);
    const { rooms, members } = self;
    self.sweep();
    const now = Date.now();
    const peers = rooms.get(room) ?? new Map();
    const existing = peers.get(peer);
    if (existing && existing.client !== client) return null;
    if (existing && right === null) {
      self.leave(client, { room, peer });
      return null;
    }
    if (right === null) return null;
    if (existing) {
      existing.last = now;
      self.hold(room, peer, existing, right);
      return { peers: [...existing.group.keys()] };
    }
    const places = source === true ? MAX_MEMBERS + MAX_SOURCES : MAX_MEMBERS;
    const free = self.placeOf(room, places);
    if (free === null && self.count >= MAX_GROUPS) return null;
    const joined = members.get(client) ?? new Map();
    const guest = !isServed(client);
    const { source: address = '' } = client;
    if (guest) {
      const isTwice = [...joined.values()].includes(room);
      const isCrowded = self.guestsFrom(room, address) >= MAX_GUESTS_FROM;
      if (isTwice || isCrowded || joined.size >= MAX_SHARES) return null;
    } else {
      const opened = roomsOf(client);
      if (!opened.has(room) && opened.size >= MAX_SERVED_SHARES) return null;
    }
    if (!members.has(client)) {
      members.set(client, joined);
      domain.auth.watch(client);
    }
    const group = free ?? self.create(room);
    rooms.set(room, peers);
    joined.set(peer, room);
    const member = {
      client,
      group,
      guest,
      source: address,
      right: null,
      last: now,
      window: now,
      signals: 0,
    };
    self.hold(room, peer, member, right);
    group.set(peer, member);
    peers.set(peer, member);
    self.fit(room, group);
    if (guest) self.countGuest(room, address, 1);
    self.publish(room, group);
    return {
      peers: [...group.keys()],
      iceServers: domain.ice.servers(peer, host),
    };
  },

  // Signals stay inside a group
  signal(client, { room, from, to, message }) {
    const peers = domain.video.rooms.get(room);
    const source = peers?.get(from);
    const target = peers?.get(to);
    if (
      source?.client !== client ||
      target?.group !== source.group ||
      from === to ||
      !validSignal(from, to, message)
    ) {
      return false;
    }
    const now = Date.now();
    if (now - source.window >= SIGNAL_WINDOW) {
      source.window = now;
      source.signals = 0;
    }
    if (++source.signals > MAX_SIGNALS) return false;
    const { protocol, version, generation, description, candidate } = message;
    const data = { protocol, version, source: from, target: to, generation };
    if (description) {
      data.description = { type: description.type, sdp: description.sdp };
    } else {
      const {
        candidate: line,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      } = candidate;
      data.candidate = {
        candidate: line,
        sdpMid,
        sdpMLineIndex,
        usernameFragment,
      };
    }
    target.client.emit('video/signal', { room, message: data });
    return true;
  },
});
