const POLICIES = ['open', 'link', 'approval'];
const FLAGS = [
  'mic',
  'camera',
  'screen',
  'windowShare',
  'recording',
  'optOut',
  'live',
];
const REQUESTS = ['mute', 'unmute', 'stopCamera', 'stopScreen'];
const LEADERS = ['owner', 'admin'];
const SPEAKING = ['mic', 'camera', 'screen', 'windowShare'];
const EMPTY = Object.freeze([]);
const SIGNAL_BURST = 200;
const UPDATE_BURST = 10;
const MESSAGE_LIMIT = 65536;
const NICK_LIMIT = 32;
const TITLE_LIMIT = 64;
const LABEL_LIMIT = 48;
const SWEEP_MS = 5000;
const HANDOFF_MS = 30000;
const MAX_KNOCKS = 2;
const RECHECKS = 3;

const ADMISSION = {
  open: { admin: 'join', token: 'join', other: 'join' },
  link: { admin: 'join', token: 'join', other: 'lobby' },
  approval: { admin: 'join', token: 'lobby', other: 'lobby' },
};

const fail = (code, cause) => {
  if (typeof cause === 'string') return new DomainError(code, { cause });
  return new DomainError(code);
};

const clip = (value, limit) => {
  if (typeof value !== 'string') return '';
  return value.slice(0, limit);
};

const tokenOf = () => node.crypto.randomBytes(16).toString('base64url');

const CALLED = ['direct', 'chat'];
const NO_RIGHTS = Object.freeze({
  read: false,
  write: false,
  lead: false,
  role: '',
});

// A call belongs to a chat by its scope: a direct chat or a chat
const isChat = (scope) =>
  CALLED.includes(domain.chats.chatOf(scope)?.kind ?? '');
const isDirect = (scope) => scope.startsWith('direct:');
const pairOf = (scope) => scope.slice('direct:'.length);

const inPair = (chat, peer) =>
  lib.shared.load('pair.js').includes(pairOf(chat), peer);

const otherPeer = (chat, peer) =>
  lib.shared.load('pair.js').otherOf(pairOf(chat), peer);

const canCall = (principal) =>
  principal?.kind === 'full' && domain.admission.serves(principal);

const actorOf = (client) => {
  const principal = domain.auth.principal(client);
  return canCall(principal) ? principal.userId : '';
};

const owns = (client, endpoint) => {
  const principal = domain.auth.principal(client);
  if (typeof endpoint !== 'string') return false;
  if (!canCall(principal)) return false;
  return endpoint.startsWith(`${principal.deviceId}:`);
};

const unavailable = () => fail('guest/unavailable');

const guestOf = (client, method, args) => {
  if (!domain.auth.states.get(client)?.guest) return null;
  const { guests } = domain;
  const session = guests.sessions.get(client);
  if (!session) return unavailable();
  const { chat, sessionId } = session;
  const access = guests.access(client, method, chat, sessionId);
  if (!access || !guests.owns(client, session, method, args)) {
    return unavailable();
  }
  return access;
};

const available = (state) => {
  if (!state.guest) return true;
  const { client, sessionId } = state.guest;
  return !!domain.guests.access(client, 'call/ping', state.chat, sessionId);
};

const foreign = (chat) => domain.conversation.table.get(pairOf(chat))?.foreign;

const clientsOf = (user) =>
  Array.from(domain.auth.sessions.get(user) ?? []).filter(
    (client) => actorOf(client) === user,
  );

// The rights of the account in the chat: `read` sees and joins its
// calls, `write` starts one and speaks, `lead` runs it
const rightsIn = async (client, scope) => {
  const principal = domain.auth.principal(client);
  const chat = domain.chats.chatOf(scope);
  if (principal === null || chat === null) return NO_RIGHTS;
  return domain.chats.rights(principal, chat);
};

const hasConversation = async (client, chat) => {
  const principal = await domain.auth.require(client);
  if (principal instanceof Error || !inPair(chat, principal.userId)) {
    return false;
  }
  const rights = await rightsIn(client, chat);
  return rights.write;
};

// Members changed while a check awaited: the rights are read again
const regrouped = (epoch) => domain.call.regrouped !== epoch;

const entitled = async (client, chat) => {
  if (isDirect(chat)) return hasConversation(client, chat);
  return (await rightsIn(client, chat)).read;
};

const represented = (state, peer) =>
  state.participants.values().some((item) => item.peer === peer);

const admissionOf = (state, access) => {
  if (access.isAdmin) return 'join';
  if (state.locked) return 'denied';
  const rule = ADMISSION[state.policy];
  if (!rule) return 'denied';
  if (access.hasToken) return rule.token;
  return rule.other;
};

const takeToken = (bucket, rate, burst, now) => {
  const elapsed = (now - bucket.time) / 1000;
  const refilled = bucket.tokens + elapsed * rate;
  bucket.tokens = Math.min(burst, refilled);
  bucket.time = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
};

// Those with the rights of the chat's owner: the owner of a public chat,
// owners and admins of a group among the given accounts
const leadersOf = async (state, peers) => {
  const leaders = new Set();
  if (isDirect(state.chat)) return leaders;
  for (const peer of new Set(peers)) {
    const member = await domain.chats.memberOf(state.chat, peer);
    if (LEADERS.includes(member?.role)) leaders.add(peer);
  }
  return leaders;
};

const peersOf = (state) =>
  Array.from(state.participants.values(), (item) => item.peer);

const cardOf = async (chat, id, peer) => {
  if (id.length > 128) return false;
  return domain.chats.card(chat, id, peer).catch(() => false);
};

const elsewhere = (endpoint, id) => {
  const located = domain.call.endpoints.get(endpoint);
  return located !== undefined && located.call !== id;
};

const knocksOf = (state, peer) => {
  let count = 0;
  for (const item of state.lobby.values()) {
    if (item.peer === peer) count += 1;
  }
  return count;
};

const isAdmin = (state, peer, leaders) => {
  if (peer === '') return false;
  if (peer === state.host) return true;
  if (state.cohosts.has(peer)) return true;
  return leaders.has(peer);
};

const adminsOf = (state, leaders) => {
  const admins = new Set([state.host, ...state.cohosts, ...leaders]);
  admins.delete('');
  return Array.from(admins);
};

const countOn = (state, flag) => {
  let count = 0;
  for (const item of state.participants.values()) {
    if (item[flag]) count += 1;
  }
  return count;
};

const blocked = (state, item, args) => {
  const camera = args.camera === true && !item.camera;
  if (camera && countOn(state, 'camera') >= config.call.maxCameras) {
    return true;
  }
  const screen = args.screen === true && !item.screen;
  return screen && countOn(state, 'screen') >= config.call.maxScreens;
};

const memberOf = (state, client, peer, endpoint, nick, now) => ({
  endpoint,
  peer,
  nick: clip(nick, NICK_LIMIT),
  client,
  joined: now,
  seen: now,
  mic: false,
  camera: false,
  screen: false,
  windowShare: false,
  hand: 0,
  recording: false,
  optOut: false,
  stage: !state.joinBackstage || peer === state.host || state.cohosts.has(peer),
  live: false,
  title: '',
  limits: {
    signal: { tokens: SIGNAL_BURST, time: now },
    update: { tokens: UPDATE_BURST, time: now },
  },
});

const peopleOf = (state, admins) =>
  Array.from(state.participants.values(), (item) => ({
    endpoint: item.endpoint,
    peer: item.peer,
    nick: item.nick,
    joined: item.joined,
    admin: admins.includes(item.peer),
    mic: item.mic,
    camera: item.camera,
    screen: item.screen,
    windowShare: item.screen && item.windowShare,
    hand: item.hand,
    recording: item.recording,
    optOut: item.optOut,
    stage: item.stage,
    live: item.live,
    title: item.title,
  }));

const lobbyOf = (state) =>
  Array.from(state.lobby.values(), (item) => ({
    endpoint: item.endpoint,
    peer: item.peer,
    nick: item.nick,
    knocked: item.knocked,
  }));

const isPresent = (state, client, peer) =>
  state.participants
    .values()
    .some((item) => item.client === client && item.peer === peer);

const viewOf = (state, admins, participants, lobby, version) => ({
  call: state.id,
  chat: state.chat,
  title: state.title,
  started: state.started,
  version,
  policy: state.policy,
  locked: state.locked,
  joinBackstage: state.joinBackstage,
  host: state.host,
  admins,
  spotlight: state.spotlight,
  participants,
  lobby,
});

const remember = (client, endpoint, id) => {
  domain.call.endpoints.set(endpoint, { call: id, client });
  let set = domain.call.clientEndpoints.get(client);
  if (!set) {
    set = new Set();
    domain.call.clientEndpoints.set(client, set);
  }
  set.add(endpoint);
  domain.auth.watch(client);
};

const forget = (client, endpoint) => {
  domain.call.endpoints.delete(endpoint);
  const set = domain.call.clientEndpoints.get(client);
  if (set) set.delete(endpoint);
};

const clearRing = (state) => {
  if (!state?.ringing) return false;
  clearTimeout(state.ringing.timer);
  state.ringing = null;
  return true;
};

const callerClients = (state) => {
  const clients = new Set();
  for (const client of clientsOf(state.host)) clients.add(client);
  for (const item of state.participants.values()) {
    if (item.peer === state.host) clients.add(item.client);
  }
  return clients;
};

const emitRinging = (clients, id, name) => {
  const data = Object.freeze({ call: id, state: name });
  for (const client of clients) client.emit('call/ringing', data);
};

const announce = (state, ended, involved = new Set()) => {
  if (!ended && domain.call.calls.get(state.id) !== state) return;
  const data = {
    call: state.id,
    chat: state.chat,
    count: state.participants.size,
    started: state.started,
  };
  if (ended) data.ended = true;
  const payload = Object.freeze(data);
  if (isDirect(state.chat)) {
    const other = otherPeer(state.chat, state.host);
    for (const client of [...clientsOf(state.host), ...clientsOf(other)]) {
      client.emit('call/active', payload);
    }
    return;
  }
  // Those in the call, and those who follow its chat here
  const chat = domain.chats.chatOf(state.chat);
  const present = new Set(involved);
  for (const item of state.participants.values()) present.add(item.client);
  const hears = (client) =>
    present.has(client) ||
    (actorOf(client) !== '' && domain.chats.mayHear(client, chat));
  const audience = new Set([...present, ...domain.chats.audience(chat)]);
  for (const client of audience) {
    if (hears(client)) client.emit('call/active', payload);
  }
};

const viewsOf = (state, leaders) => {
  const version = state.version;
  const admins = state.guest ? EMPTY : Object.freeze(adminsOf(state, leaders));
  const people = Object.freeze(peopleOf(state, admins));
  const lobby = Object.freeze(lobbyOf(state));
  const member = Object.freeze(viewOf(state, admins, people, EMPTY, version));
  const admin = Object.freeze(viewOf(state, admins, people, lobby, version));
  return (peer) => (isAdmin(state, peer, leaders) ? admin : member);
};

const publish = async (state) => {
  const leaders = await leadersOf(state, peersOf(state));
  if (!available(state) || domain.call.calls.get(state.id) !== state) {
    return viewsOf(state, leaders);
  }
  state.version += 1;
  const viewFor = viewsOf(state, leaders);
  for (const item of state.participants.values()) {
    if (state.guest && !available(state)) break;
    item.client.emit('call/state', viewFor(item.peer));
  }
  return viewFor;
};

const callOfChat = (chat) => {
  for (const state of domain.call.calls.values()) {
    if (state.chat === chat) return state;
  }
  return null;
};

const hosted = (peer) => {
  let count = 0;
  for (const state of domain.call.calls.values()) {
    if (state.host === peer) count += 1;
  }
  return count;
};

const createCall = (fields) => {
  const given = fields.token;
  const hasToken = typeof given === 'string' && given !== '';
  const token = hasToken ? given : tokenOf();
  const state = {
    id: fields.id,
    chat: fields.chat,
    title: fields.title,
    started: fields.started,
    version: 0,
    policy: fields.policy,
    token,
    locked: false,
    joinBackstage: false,
    spotlight: '',
    host: fields.host,
    cohosts: new Set(),
    participants: new Map(),
    lobby: new Map(),
    ringing: null,
    handoffs: new Map(),
    listeners: new Set(),
  };
  domain.call.calls.set(state.id, state);
  return state;
};

const enter = async (
  state,
  client,
  peer,
  endpoint,
  nick,
  isHandoff = false,
) => {
  const full = state.participants.size >= config.call.maxParticipants;
  if (full) return fail('call/full');
  const now = Date.now();
  const member = memberOf(state, client, peer, endpoint, nick, now);
  state.participants.set(endpoint, member);
  state.lobby.delete(endpoint);
  remember(client, endpoint, state.id);
  const ringing = state.ringing;
  if (!isHandoff && clearRing(state)) {
    const others = clientsOf(ringing.peer).filter((one) => one !== client);
    if (state.guest && available(state)) others.push(state.guest.client);
    emitRinging(others, state.id, 'accepted');
  }
  const viewFor = await publish(state);
  if (state.guest && (!available(state) || !state.participants.has(endpoint))) {
    return client === state.guest.client
      ? unavailable()
      : fail('call/not-found');
  }
  announce(state, false);
  return { status: 'joined', state: viewFor(peer) };
};

const wait = async (state, client, peer, endpoint, args) => {
  const sitting = state.lobby.has(endpoint);
  const full = state.lobby.size >= config.call.maxLobby;
  const crowded = knocksOf(state, peer) >= MAX_KNOCKS;
  if ((full || crowded) && !sitting) return fail('call/full');
  const entry = {
    endpoint,
    peer,
    nick: clip(args.nick, NICK_LIMIT),
    knocked: Date.now(),
    client,
  };
  state.lobby.set(endpoint, entry);
  remember(client, endpoint, state.id);
  await publish(state);
  return { status: 'lobby' };
};

const finish = async (state, by, actor) => {
  clearRing(state);
  const clients = new Set();
  for (const items of [state.participants, state.lobby]) {
    for (const item of items.values()) {
      clients.add(item.client);
      forget(item.client, item.endpoint);
    }
  }
  if (actor) clients.add(actor);
  state.participants.clear();
  state.lobby.clear();
  domain.call.calls.delete(state.id);
  const data = Object.freeze({ call: state.id, by });
  for (const client of clients) {
    if (client !== state.guest?.client || available(state)) {
      client.emit('call/ended', data);
    }
  }
  announce(state, true, clients);
};

const finishGuest = async (client, call, by) => {
  const state = domain.call.calls.get(call);
  await finish(state, by, client);
  return available(state) ? true : unavailable();
};

const dropItem = (state, { endpoint, client }) => {
  state.participants.delete(endpoint);
  state.handoffs.delete(endpoint);
  forget(client, endpoint);
};

const settle = async (state, client) => {
  if (state.participants.size === 0) {
    await finish(state, '', client);
    return;
  }
  await publish(state);
  announce(state, false);
};

const depart = (state, item) => {
  if (state.guest) return finish(state, '', item.client);
  dropItem(state, item);
  return settle(state, item.client);
};

const unknock = async (state, entry) => {
  state.lobby.delete(entry.endpoint);
  forget(entry.client, entry.endpoint);
  await publish(state);
};

const release = async (client, endpoint) => {
  const located = domain.call.endpoints.get(endpoint);
  if (located?.client !== client) return null;
  const state = domain.call.calls.get(located.call);
  const item = state?.participants.get(endpoint);
  if (item) return depart(state, item);
  const entry = state?.lobby.get(endpoint);
  if (entry) return unknock(state, entry);
  return forget(client, endpoint);
};

const vacate = async (client, endpoint, id) => {
  const located = domain.call.endpoints.get(endpoint);
  if (located === undefined || located.call === id) return true;
  if (located.client !== client) return false;
  await release(client, endpoint);
  return !elsewhere(endpoint, id);
};

const removeClient = async (client) => {
  const set = domain.call.clientEndpoints.get(client);
  if (!set) return;
  const endpoints = Array.from(set);
  for (const endpoint of endpoints) await release(client, endpoint);
};

const ring = (state, peer, nick) => {
  const callee = otherPeer(state.chat, peer);
  const timer = setTimeout(() => {
    domain.call.miss(state.id);
  }, config.call.ringMs);
  state.ringing = { peer: callee, timer };
  const data = Object.freeze({
    call: state.id,
    chat: state.chat,
    from: { peer, nick },
  });
  for (const client of clientsOf(callee)) {
    if (!available(state)) break;
    client.emit('call/ring', data);
  }
};

const again = (state, peer, endpoint, leaders) => {
  const item = state.participants.get(endpoint);
  item.seen = Date.now();
  return { status: 'joined', state: viewsOf(state, leaders)(peer) };
};

// A reader only listens and runs nothing: a host or cohost loses both,
// and a call whose host goes keeps the admins it has
const silence = (state, peer) => {
  state.listeners.add(peer);
  state.cohosts.delete(peer);
  if (state.host === peer) state.host = '';
  for (const item of state.participants.values()) {
    if (item.peer !== peer) continue;
    for (const flag of SPEAKING) item[flag] = false;
  }
};

// Whoever reads the chat comes to its call; who may not write listens
const listens = async (client, state, peer) => {
  const rights = await rightsIn(client, state.chat);
  if (!rights.read) return false;
  if (rights.write) state.listeners.delete(peer);
  else silence(state, peer);
  return true;
};

const arrive = async (client, state, args, tries = 0) => {
  const epoch = domain.call.regrouped;
  const peer = actorOf(client);
  const endpoint = args.endpoint;
  const direct = isDirect(state.chat);
  if (direct) {
    const allowed = await hasConversation(client, state.chat);
    if (!allowed) return fail('call/forbidden');
  }
  if (!direct) {
    const isListener = await listens(client, state, peer);
    if (!isListener) return fail('call/not-found');
  }
  const leaders = await leadersOf(state, [...peersOf(state), peer]);
  if (regrouped(epoch)) {
    if (tries >= RECHECKS) return fail('call/forbidden');
    return arrive(client, state, args, tries + 1);
  }
  if (
    domain.call.calls.get(state.id) !== state ||
    !owns(client, endpoint) ||
    actorOf(client) !== peer ||
    elsewhere(endpoint, state.id) ||
    !available(state)
  ) {
    return fail('call/forbidden');
  }
  const known = state.participants.get(endpoint);
  if (known) {
    if (known.client !== client) return fail('call/forbidden');
    return again(state, peer, endpoint, leaders);
  }
  if (args.handoff !== undefined) {
    if (state.guest) return fail('call/forbidden');
    const offer = [...state.handoffs.values()].find(
      (item) => item.token === args.handoff,
    );
    const from = state.participants.get(offer?.from);
    const principal = domain.auth.principal(client);
    if (
      !offer ||
      offer.expires < Date.now() ||
      principal?.deviceId !== offer.target ||
      principal.userId !== peer ||
      from?.peer !== peer ||
      !owns(from.client, from.endpoint) ||
      domain.call.endpoints.has(endpoint)
    ) {
      return fail('call/forbidden');
    }
    dropItem(state, from);
    if (state.spotlight === from.endpoint) state.spotlight = endpoint;
    const result = await enter(state, client, peer, endpoint, args.nick, true);
    from.client.emit('call/transferred', {
      call: state.id,
      endpoint: from.endpoint,
    });
    return result;
  }
  if (direct && represented(state, peer)) return fail('call/already-joined');
  const admin = isAdmin(state, peer, leaders);
  if (!direct) {
    const decision = admissionOf(state, {
      isAdmin: admin,
      hasToken: args.token === state.token,
    });
    if (decision === 'denied') return fail('call/locked');
    if (decision === 'lobby') return wait(state, client, peer, endpoint, args);
  }
  return enter(state, client, peer, endpoint, args.nick);
};

const restore = async (client, args, tries = 0) => {
  const epoch = domain.call.regrouped;
  const { call: id, chat, host, started, endpoint } = args;
  const ready =
    typeof id === 'string' &&
    id !== '' &&
    typeof chat === 'string' &&
    chat !== '' &&
    typeof host === 'string' &&
    host !== '' &&
    typeof started === 'number';
  if (!ready) return fail('call/not-found');
  if (!isChat(chat)) return fail('call/not-found');
  const peer = actorOf(client);
  if (peer !== host) return fail('call/not-found');
  const direct = isDirect(chat);
  const rights = direct ? null : await rightsIn(client, chat);
  if (rights?.write === false) return fail('call/not-found');
  const allowed = direct
    ? await hasConversation(client, chat)
    : await cardOf(chat, id, peer);
  if (!allowed || !owns(client, endpoint) || actorOf(client) !== peer) {
    return fail('call/forbidden');
  }
  if (direct && foreign(chat)) return fail('call/forbidden');
  if (regrouped(epoch)) {
    if (tries >= RECHECKS) return fail('call/forbidden');
    return restore(client, args, tries + 1);
  }
  const current = domain.call.calls.get(id) ?? callOfChat(chat);
  if (current) return arrive(client, current, args);
  if (domain.call.endpoints.has(endpoint)) return fail('call/forbidden');
  if (hosted(peer) >= config.call.maxCallsPerPeer) {
    return fail('call/forbidden');
  }
  const state = createCall({
    id,
    chat,
    title: '',
    started,
    host,
    policy: config.call.defaultPolicy,
    token: args.token,
  });
  return enter(state, client, peer, endpoint, args.nick);
};

const start = async (client, args, peer, guest = null) => {
  const existing = callOfChat(args.chat);
  if (guest && existing) return fail('call/exists');
  if (existing) return fail('call/exists', existing.id);
  if (domain.call.endpoints.has(args.endpoint)) return fail('call/forbidden');
  if (hosted(peer) >= config.call.maxCallsPerPeer) {
    return fail('call/forbidden');
  }
  const picked = POLICIES.includes(args.policy);
  const policy = picked ? args.policy : config.call.defaultPolicy;
  const nick = clip(args.nick, NICK_LIMIT);
  const state = createCall({
    id: tokenOf(),
    chat: args.chat,
    title: clip(args.title, TITLE_LIMIT),
    started: Date.now(),
    host: peer,
    policy,
  });
  if (guest) state.guest = { client, sessionId: guest.sessionId };
  const joined = await enter(state, client, peer, args.endpoint, nick);
  if (joined instanceof DomainError) return joined;
  if (guest && (!available(state) || !state.participants.size)) {
    return unavailable();
  }
  if (isDirect(state.chat) && state.participants.size === 1) {
    ring(state, peer, nick);
  }
  if (guest) return { state: joined.state };
  return { state: joined.state, token: state.token };
};

const openCall = async (client, args, tries = 0) => {
  const epoch = domain.call.regrouped;
  if (!owns(client, args.endpoint)) return fail('call/forbidden');
  if (typeof args.chat !== 'string' || !isChat(args.chat)) {
    return fail('call/forbidden');
  }
  const peer = actorOf(client);
  const direct = isDirect(args.chat);
  const may = direct
    ? await hasConversation(client, args.chat)
    : (await rightsIn(client, args.chat)).write;
  if (!may || !owns(client, args.endpoint) || actorOf(client) !== peer) {
    return fail('call/forbidden');
  }
  if (direct && foreign(args.chat)) return fail('call/forbidden');
  if (regrouped(epoch)) {
    if (tries >= RECHECKS) return fail('call/forbidden');
    return openCall(client, args, tries + 1);
  }
  return start(client, args, peer);
};

const bytesOf = (message) => {
  try {
    return JSON.stringify(message).length;
  } catch {
    return -1;
  }
};

const envelopeOk = (from, to, message) => {
  if (!message || typeof message !== 'object') return false;
  if (message.source !== from || message.target !== to) return false;
  const size = bytesOf(message);
  return size >= 0 && size <= MESSAGE_LIMIT;
};

const applyUpdate = (item, args) => {
  let changed = false;
  for (const name of FLAGS) {
    if (typeof args[name] !== 'boolean') continue;
    item[name] = args[name];
    changed = true;
  }
  if (typeof args.hand === 'boolean') {
    const raised = item.hand > 0;
    if (!args.hand) item.hand = 0;
    else if (!raised) item.hand = Date.now();
    changed = true;
  }
  if (typeof args.title === 'string') {
    item.title = args.title.slice(0, LABEL_LIMIT);
    changed = true;
  }
  return changed;
};

const request = (state, by, endpoint, action) => {
  const target = state.participants.get(endpoint);
  if (!target) return true;
  const data = Object.freeze({
    call: state.id,
    endpoint: target.endpoint,
    action,
    by,
  });
  target.client.emit('call/request', data);
  return true;
};

const removeTarget = async (state, by, endpoint) => {
  const target = state.participants.get(endpoint);
  if (!target) return true;
  const data = Object.freeze({ call: state.id, endpoint, by });
  target.client.emit('call/removed', data);
  await depart(state, target);
  return true;
};

const edit =
  (change) =>
  async ({ state }, args) => {
    const refused = change(state, args);
    if (refused) return refused;
    await publish(state);
    return true;
  };

const editTarget = (change) => async (access, args) => {
  const target = access.state.participants.get(args.target);
  if (!target) return true;
  return edit((state) => change(target, state, args))(access, args);
};

const promote = editTarget((target, state) => {
  state.cohosts.add(target.peer);
});

const demote = editTarget((target, state) => {
  if (target.peer === state.host) return fail('call/bad-action');
  state.cohosts.delete(target.peer);
  return null;
});

const placeTarget = editTarget((target, state, { value }) => {
  target.stage = value;
});

const setStage = (access, args) => {
  if (typeof args.value !== 'boolean') return fail('call/bad-action');
  return placeTarget(access, args);
};

const setJoinBackstage = edit((state, { value }) => {
  if (typeof value !== 'boolean') return fail('call/bad-action');
  state.joinBackstage = value;
  return null;
});

const lowerOne = editTarget((target) => {
  target.hand = 0;
});

const muteAll = (state, by, leaders) => {
  for (const item of state.participants.values()) {
    if (!isAdmin(state, item.peer, leaders)) {
      request(state, by, item.endpoint, 'mute');
    }
  }
  return true;
};

const lowerAll = edit((state) => {
  for (const item of state.participants.values()) item.hand = 0;
});

const setLock = (locked) =>
  edit((state) => {
    state.locked = locked;
  });

const setPolicy = edit((state, { value }) => {
  if (!POLICIES.includes(value)) return fail('call/bad-action');
  state.policy = value;
  return null;
});

const setSpotlight = edit((state, { value }) => {
  const clear = value === '';
  const joined = typeof value === 'string' && state.participants.has(value);
  if (!clear && !joined) return fail('call/bad-action');
  state.spotlight = value;
  return null;
});

const HOST = {
  remove: (access, args) =>
    removeTarget(access.state, access.peer, args.target),
  promote,
  demote,
  stage: setStage,
  joinBackstage: setJoinBackstage,
  lowerHand: lowerOne,
  muteAll: (access) => muteAll(access.state, access.peer, access.leaders),
  lowerHands: lowerAll,
  lock: setLock(true),
  unlock: setLock(false),
  policy: setPolicy,
  spotlight: setSpotlight,
};

const accessOf = async (client, id, tries = 0) => {
  const epoch = domain.call.regrouped;
  const none = new Set();
  const lost = { error: fail('call/not-found'), state: null, peer: '' };
  const state = domain.call.calls.get(id) ?? null;
  if (!state) return { ...lost, leaders: none };
  const peer = actorOf(client);
  const direct = isDirect(state.chat);
  const rights = direct ? null : await rightsIn(client, state.chat);
  if (rights?.read === false) return { ...lost, leaders: none };
  const leaders = await leadersOf(state, [...peersOf(state), peer]);
  if (domain.call.calls.get(id) !== state) return { ...lost, leaders: none };
  if (regrouped(epoch)) {
    if (tries >= RECHECKS) return { ...lost, leaders: none };
    return accessOf(client, id, tries + 1);
  }
  const own = isPresent(state, client, peer);
  const may = rights?.write !== false && isAdmin(state, peer, leaders);
  if (!may || (direct && !own)) {
    return { error: fail('call/admin-only'), state: null, peer, leaders };
  }
  return { error: null, state, peer, leaders };
};

const joinedOf = (client, id, endpoint) => {
  if (!owns(client, endpoint)) return { error: fail('call/forbidden') };
  const state = domain.call.calls.get(id);
  const item = state?.participants.get(endpoint);
  if (!item) return { error: fail('call/not-joined') };
  if (item.client !== client || item.peer !== actorOf(client)) {
    return { error: fail('call/forbidden') };
  }
  if (!available(state)) return { error: fail('call/not-found') };
  return { error: null, state, item };
};

const participant = (client, method, args) => {
  const guest = guestOf(client, method, args);
  if (guest instanceof DomainError) return { error: guest };
  const endpoint = method === 'call/signal' ? args.from : args.endpoint;
  if (!guest) return joinedOf(client, args.call, endpoint);
  const state = domain.call.calls.get(args.call);
  return { state, item: state.participants.get(endpoint), guest };
};

const arm = () => {
  if (domain.call.timer) return;
  const timer = setInterval(() => {
    domain.call.sweep();
  }, SWEEP_MS);
  if (typeof timer.unref === 'function') timer.unref();
  domain.call.timer = timer;
};

// A removed member leaves the call of the group at once
const expel = (state, peer) => {
  for (const item of Array.from(state.participants.values())) {
    if (item.peer !== peer) continue;
    const { endpoint } = item;
    const data = Object.freeze({ call: state.id, endpoint, by: '' });
    item.client.emit('call/removed', data);
    dropItem(state, item);
  }
  for (const entry of Array.from(state.lobby.values())) {
    if (entry.peer !== peer) continue;
    const data = Object.freeze({ call: state.id, endpoint: entry.endpoint });
    entry.client.emit('call/denied', data);
    state.lobby.delete(entry.endpoint);
    forget(entry.client, entry.endpoint);
  }
  state.cohosts.delete(peer);
  state.listeners.delete(peer);
  if (state.host === peer) state.host = '';
};

const hangUp = async (state, actor, name) => {
  const callers = callerClients(state);
  if (state.guest && available(state)) emitRinging(callers, state.id, name);
  await finish(state, '', actor);
  if (!state.guest) emitRinging(callers, state.id, name);
};

// A participant who lost the right to the chat loses the place
const rightful = async (client, method, args) => {
  const joined = participant(client, method, args);
  if (joined.error || joined.guest) return joined;
  const { state, item } = joined;
  if (await entitled(client, state.chat)) {
    return participant(client, method, args);
  }
  if (state.participants.get(item.endpoint) === item) {
    if (state.guest) {
      await finish(state, '', client);
    } else {
      expel(state, item.peer);
      await settle(state, client);
    }
  }
  return { error: fail('call/not-joined') };
};

({
  errors: {
    'guest/unavailable': 'Guest access is unavailable',
    'call/not-found': 'Call not found',
    'call/admin-only': 'Admin only',
    'call/full': 'Call is full',
    'call/forbidden': 'Forbidden',
    'call/no-device': 'This device is not available',
    'call/bad-action': 'Unknown action',
    'call/locked': 'Call is locked',
    'call/already-joined': 'This account joined on another device',
    'call/not-joined': 'Not in the call',
    'call/rate': 'Too many requests',
    'call/exists': 'Call already exists',
    'call/limit': 'Media limit reached',
  },

  calls: new Map(),
  endpoints: new Map(),
  clientEndpoints: new WeakMap(),
  pending: new WeakMap(),
  regrouped: 0,
  timer: null,
  stopping: false,

  async start() {
    arm();
    return true;
  },

  async open(client, args) {
    const guest = guestOf(client, 'call/start', args);
    if (guest instanceof DomainError) return guest;
    if (guest) return start(client, args, guest.userId, guest);
    const free = await vacate(client, args.endpoint, null);
    return free ? openCall(client, args) : fail('call/forbidden');
  },

  async stop() {
    domain.call.stopping = true;
    if (!domain.call.timer) return;
    clearInterval(domain.call.timer);
    domain.call.timer = null;
  },

  async drop(client) {
    if (domain.call.stopping) return null;
    const current = domain.call.pending.get(client);
    if (current) return current;
    const task = removeClient(client);
    domain.call.pending.set(client, task);
    try {
      return await task;
    } finally {
      domain.call.pending.delete(client);
    }
  },

  async join(client, args) {
    const joined = guestOf(client, 'call/join', args);
    if (joined instanceof DomainError) return joined;
    if (joined) {
      const state = domain.call.calls.get(args.call);
      return again(state, joined.userId, args.endpoint, new Set());
    }
    if (!owns(client, args.endpoint)) return fail('call/forbidden');
    const free = await vacate(client, args.endpoint, args.call);
    if (!free) return fail('call/forbidden');
    const state = domain.call.calls.get(args.call);
    if (!state) {
      if (args.resume === true && args.handoff === undefined) {
        return restore(client, args);
      }
      return fail('call/not-found');
    }
    return arrive(client, state, args);
  },

  handoff(client, args) {
    const joined = joinedOf(client, args.call, args.endpoint);
    if (joined.error) return joined.error;
    const { state, item } = joined;
    if (state.guest) return fail('call/forbidden');
    const from = domain.auth.principal(client);
    if (from === null) return fail('call/forbidden');
    const available = new Map();
    for (const remote of clientsOf(item.peer)) {
      const found = domain.auth.principal(remote);
      if (found === null || found.deviceId === from.deviceId) continue;
      const active = state.participants
        .values()
        .some((member) => member.endpoint.startsWith(`${found.deviceId}:`));
      if (active) continue;
      const { deviceId, name } = found;
      available.set(deviceId, { remote, deviceId, name });
    }
    const target = args.target;
    if (target === undefined) {
      return [...available.values()].map(({ deviceId, name }) => ({
        deviceId,
        name,
      }));
    }
    const device = available.get(target);
    if (!device) return fail('call/no-device');
    const token = tokenOf();
    const expires = Date.now() + HANDOFF_MS;
    const offer = { token, expires, from: item.endpoint, target };
    state.handoffs.set(item.endpoint, offer);
    device.remote.emit('call/handoff', {
      call: state.id,
      chat: state.chat,
      host: state.host,
      token,
      expires,
    });
    return true;
  },

  async leave(client, args) {
    const guest = guestOf(client, 'call/leave', args);
    if (guest instanceof DomainError) return guest;
    if (guest) return finishGuest(client, args.call, '');
    if (!owns(client, args.endpoint)) return fail('call/forbidden');
    await release(client, args.endpoint);
    return true;
  },

  async ping(client, args) {
    const joined = await rightful(client, 'call/ping', args);
    if (joined.error) return joined.error;
    joined.item.seen = Date.now();
    return true;
  },

  member(client, args) {
    return joinedOf(client, args?.call, args?.endpoint).error === null;
  },

  async update(client, args) {
    const joined = await rightful(client, 'call/update', args);
    if (joined.error) return joined.error;
    const { state, item } = joined;
    const rate = config.call.updateRate;
    if (!takeToken(item.limits.update, rate, UPDATE_BURST, Date.now())) {
      return fail('call/rate');
    }
    if (blocked(state, item, args)) return fail('call/limit');
    const speaks = SPEAKING.some((flag) => args[flag] === true);
    if (speaks && state.listeners.has(item.peer)) {
      return fail('call/forbidden');
    }
    const changed = applyUpdate(item, args);
    if (changed) await publish(state);
    if (joined.guest && !available(state)) return unavailable();
    return true;
  },

  async signal(client, args) {
    const from = args.from;
    const to = args.to;
    const joined = await rightful(client, 'call/signal', args);
    if (joined.error) return joined.error;
    const state = joined.state;
    const target = state.participants.get(to);
    if (joined.guest && target?.peer !== joined.guest.peer) {
      return unavailable();
    }
    if (!target) return fail('call/not-joined');
    if (!envelopeOk(from, to, args.message)) return fail('call/forbidden');
    const rate = config.call.signalRate;
    const limit = joined.item.limits.signal;
    if (!takeToken(limit, rate, SIGNAL_BURST, Date.now())) {
      return fail('call/rate');
    }
    if (state.guest && (target === joined.item || !available(state))) {
      return joined.guest ? unavailable() : fail('call/forbidden');
    }
    if (
      target.client !== state.guest?.client &&
      actorOf(target.client) !== target.peer
    ) {
      return fail('call/forbidden');
    }
    const data = Object.freeze({
      call: state.id,
      from,
      to,
      message: args.message,
    });
    target.client.emit('call/signal', data);
    return true;
  },

  async admit(client, args) {
    const access = await accessOf(client, args.call);
    if (access.error) return access.error;
    const entry = access.state.lobby.get(args.endpoint);
    if (!entry) return true;
    const joined = await enter(
      access.state,
      entry.client,
      entry.peer,
      entry.endpoint,
      entry.nick,
    );
    if (joined instanceof Error) return joined;
    const data = Object.freeze({
      call: access.state.id,
      endpoint: entry.endpoint,
      state: joined.state,
    });
    entry.client.emit('call/admitted', data);
    return true;
  },

  async deny(client, args) {
    const access = await accessOf(client, args.call);
    if (access.error) return access.error;
    const entry = access.state.lobby.get(args.endpoint);
    if (!entry) return true;
    const data = Object.freeze({
      call: access.state.id,
      endpoint: args.endpoint,
    });
    entry.client.emit('call/denied', data);
    await unknock(access.state, entry);
    return true;
  },

  async host(client, args) {
    const access = await accessOf(client, args.call);
    if (access.error) return access.error;
    if (REQUESTS.includes(args.action)) {
      return request(access.state, access.peer, args.target, args.action);
    }
    const handler = HOST[args.action];
    if (!handler) return fail('call/bad-action');
    return handler(access, args);
  },

  async link(client, args) {
    const access = await accessOf(client, args.call);
    if (access.error) return access.error;
    if (args.rotate === true) access.state.token = tokenOf();
    return { token: access.state.token };
  },

  async decline(client, args) {
    const state = domain.call.calls.get(args.call);
    const peer = actorOf(client);
    if (!state?.ringing || peer !== state.ringing.peer) return true;
    await hangUp(state, client, 'declined');
    return true;
  },

  async end(client, args) {
    const guest = guestOf(client, 'call/end', args);
    if (guest instanceof DomainError) return guest;
    if (guest) return finishGuest(client, args.call, guest.userId);
    const access = await accessOf(client, args.call);
    if (access.error) return access.error;
    await finish(access.state, access.peer, client);
    return true;
  },

  async active(client, args) {
    const list = [];
    const peer = actorOf(client);
    if (!peer) return list;
    const wanted = typeof args?.call === 'string' ? args.call : '';
    for (const state of Array.from(domain.call.calls.values())) {
      if (wanted && wanted !== state.id) continue;
      const direct = isDirect(state.chat);
      if (direct && !inPair(state.chat, peer)) continue;
      if (!direct && !(await rightsIn(client, state.chat)).read) continue;
      const leaders = await leadersOf(state, [peer]);
      if (!available(state) || domain.call.calls.get(state.id) !== state) {
        continue;
      }
      if (actorOf(client) !== peer) return [];
      const count = state.participants.size;
      const full = count >= config.call.maxParticipants;
      const canAdminister =
        !isDirect(state.chat) || isPresent(state, client, peer);
      list.push({
        call: state.id,
        chat: state.chat,
        count,
        started: state.started,
        policy: state.policy,
        locked: state.locked,
        full,
        admin: canAdminister && isAdmin(state, peer, leaders),
      });
    }
    return list;
  },

  async sweep() {
    const now = Date.now();
    const limit = config.call.timeoutMs;
    for (const state of Array.from(domain.call.calls.values())) {
      if (!domain.call.calls.has(state.id)) continue;
      let last = null;
      for (const item of state.participants.values()) {
        if (now - item.seen <= limit) continue;
        if (state.guest) {
          await finish(state, '', null);
          break;
        }
        dropItem(state, item);
        last = item;
      }
      if (last) await settle(state, last.client);
    }
  },

  // Roles after a `members` entry of a group, '' for a removed account
  // Members whose roles changed keep, lose or change their part
  async regroup(scope, changed) {
    domain.call.regrouped++;
    const state = callOfChat(scope);
    if (state === null) return;
    const clients = new Map();
    for (const { peer, client } of state.participants.values()) {
      clients.set(peer, client);
    }
    for (const { peer, client } of state.lobby.values()) {
      clients.set(peer, client);
    }
    let touched = false;
    for (const peer of changed) {
      const isHost = state.host === peer || state.cohosts.has(peer);
      if (!clients.has(peer) && !isHost) continue;
      touched = true;
      const sessions = domain.auth.sessions.get(peer) ?? [];
      const client = clients.get(peer) ?? [...sessions][0];
      const rights = client ? await rightsIn(client, scope) : NO_RIGHTS;
      if (!rights.read) expel(state, peer);
      else if (rights.write) state.listeners.delete(peer);
      else silence(state, peer);
    }
    if (touched) await settle(state, null);
  },

  async miss(id) {
    const state = domain.call.calls.get(id);
    if (!clearRing(state)) return;
    await hangUp(state, null, 'missed');
  },
});
