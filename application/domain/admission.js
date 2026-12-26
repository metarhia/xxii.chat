const ENTITY = 'admission';
const SCOPE = 'local:admission';
const FOUNDING = 'account-founding';
const LOCAL = { sync: 'local' };
const USER = /^[0-9a-f]{64}$/;
const STATES = ['requested', 'accepted', 'refused', 'withdrawn'];
const SERVED = ['accepted', 'administrator'];
const VISIBLE = new Map([
  ['administrator', 'accepted'],
  ['ended', 'withdrawn'],
]);
const REACCEPT = ['requested', 'refused', 'withdrawn'];
const DECISIONS = new Map([
  ['accept', { state: 'accepted', from: REACCEPT }],
  ['refuse', { state: 'refused', from: ['requested'] }],
  ['withdraw', { state: 'withdrawn', from: ['accepted'] }],
]);

const isOpen = () => true;
const isSigned = (standing) => standing !== 'anonymous';
const isServed = (standing) => SERVED.includes(standing);
const isOwner = (standing) => isServed(standing) || standing === 'withdrawn';
const isAdministrator = (standing) => standing === 'administrator';
const isReader = (standing, isPublic) =>
  isServed(standing) || (isPublic && isSigned(standing));
const isLinked = (standing, isPublic) => isServed(standing) || isPublic;
const isFollower = (standing, isPublic) =>
  isOwner(standing) || isReader(standing, isPublic);

const isPublicChat = (chat) =>
  typeof chat === 'string' && chat.startsWith('chat:open:');
const chatRule = (args) => (isPublicChat(args?.chat) ? 'reader' : 'owner');
const TRANSFER = new Map([
  ['release', () => 'open'],
  ['read', chatRule],
  ['write', () => 'served'],
]);
const transferRule = (args) => TRANSFER.get(args?.mode)?.(args) ?? 'served';
const CHOICES = new Map([
  ['chat', chatRule],
  ['transfer', transferRule],
]);

const RULES = new Map([
  ['open', isOpen],
  ['token', isOpen],
  ['signed', isSigned],
  ['reader', isReader],
  ['owner', isOwner],
  ['served', isServed],
  ['admin', isAdministrator],
  ['linked', isLinked],
  ['follower', isFollower],
]);

const GUESTS = ['reader', 'linked', 'follower'];

const DIRECT = new Set([
  'chats/append',
  'chats/keys',
  'signal/send',
  'call/start',
  'presence/list',
]);

const METHODS = new Map([
  ['account/append', 'open'],
  ['account/challenge', 'open'],
  ['account/recover-read', 'open'],
  ['account/read', 'owner'],
  ['account/subscribe', 'owner'],
  ['admission/accept', 'admin'],
  ['admission/list', 'admin'],
  ['admission/refuse', 'admin'],
  ['admission/request', 'signed'],
  ['admission/state', 'signed'],
  ['admission/withdraw', 'admin'],
  ['auth/authenticate', 'open'],
  ['auth/challenge', 'open'],
  ['auth/evidence', 'open'],
  ['auth/session', 'open'],
  ['blob/copy', 'served'],
  ['blob/transfer', 'transfer'],
  ['call/active', 'served'],
  ['call/admit', 'served'],
  ['call/decline', 'served'],
  ['call/deny', 'served'],
  ['call/end', 'served'],
  ['call/handoff', 'served'],
  ['call/host', 'served'],
  ['call/join', 'served'],
  ['call/leave', 'served'],
  ['call/link', 'served'],
  ['call/ping', 'served'],
  ['call/signal', 'served'],
  ['call/start', 'served'],
  ['call/update', 'served'],
  ['chats/append', 'served'],
  ['chats/authors', 'chat'],
  ['chats/catalogue', 'reader'],
  ['chats/files', 'chat'],
  ['chats/find', 'chat'],
  ['chats/have', 'served'],
  ['chats/heads', 'follower'],
  ['chats/keys', 'chat'],
  ['chats/list', 'admin'],
  ['chats/mark', 'served'],
  ['chats/members', 'chat'],
  ['chats/pins', 'chat'],
  ['chats/read', 'chat'],
  ['chats/roster', 'chat'],
  ['chats/state', 'chat'],
  ['chats/subscribe', 'follower'],
  ['files/link', 'served'],
  ['files/linked', 'linked'],
  ['files/links', 'owner'],
  ['files/unlink', 'owner'],
  ['globalstorage/finish', 'token'],
  ['globalstorage/manifest', 'token'],
  ['globalstorage/prepare', 'token'],
  ['globalstorage/readRanges', 'token'],
  ['globalstorage/writeRanges', 'token'],
  ['ice/servers', 'served'],
  ['nodeinfo/describe', 'signed'],
  ['pairing/cancel', 'open'],
  ['pairing/confirm', 'served'],
  ['pairing/create', 'served'],
  ['pairing/exchange', 'open'],
  ['pairing/join', 'open'],
  ['pairing/status', 'open'],
  ['periods/check', 'admin'],
  ['periods/clock', 'admin'],
  ['periods/confirm', 'admin'],
  ['periods/confirmations', 'admin'],
  ['periods/endorse', 'admin'],
  ['periods/key', 'reader'],
  ['periods/notice', 'reader'],
  ['periods/path', 'reader'],
  ['periods/prove', 'chat'],
  ['periods/restart', 'admin'],
  ['periods/restarts', 'reader'],
  ['periods/state', 'reader'],
  ['periods/subscribe', 'reader'],
  ['personal/index', 'owner'],
  ['personal/read', 'owner'],
  ['presence/announce', 'served'],
  ['presence/list', 'served'],
  ['protected/accept', 'served'],
  ['protected/admit', 'served'],
  ['protected/conversations', 'owner'],
  ['protected/drop', 'served'],
  ['protected/introduce', 'open'],
  ['protected/invite', 'served'],
  ['protected/policy', 'served'],
  ['protected/request', 'served'],
  ['protected/withdraw', 'served'],
  ['signal/send', 'served'],
  ['stream/whip', 'served'],
  ['system/introspect', 'open'],
  ['video/announce', 'linked'],
  ['video/leave', 'linked'],
  ['video/signal', 'linked'],
]);

const { fail, isFailure, emit, sourceOf } = lib.shared;
const { isIntegerInRange } = metarhia.metautil;

const deny = (code) => fail(code).toError(domain.admission.errors);

const refusalOf = (principal) =>
  principal === null ? 'auth/required' : 'admission/required';

const isListed = (userId) => config.admission.administrators.includes(userId);

const isUserId = (value) => typeof value === 'string' && USER.test(value);

const isText = (value, limit) =>
  typeof value === 'string' && value.length <= limit;

// Founding events of a waiting account: bounded in number and bytes
const isFounding = (events) => {
  const { events: most, eventBytes } = config.accounts;
  const isList =
    Array.isArray(events) &&
    events.length > 0 &&
    events.length <= most &&
    events.every((text) => typeof text === 'string');
  if (!isList) return false;
  const bytes = events.reduce((sum, text) => sum + Buffer.byteLength(text), 0);
  return bytes <= eventBytes;
};

const isRecord = (data) =>
  STATES.includes(data?.state) &&
  Number.isSafeInteger(data.at) &&
  typeof data.by === 'string' &&
  typeof data.note === 'string' &&
  typeof data.reason === 'string' &&
  Array.isArray(data.history);

const changeOf = (previous, state, by, at, text) => {
  const entry = { state, by, at, text };
  const history = (previous?.history ?? []).concat([entry]);
  const isRequest = state === 'requested';
  const kept = previous?.note ?? '';
  const note = isRequest ? text : kept;
  const reason = isRequest ? '' : text;
  return { state, by, at, note, reason, history };
};

const itemOf = (userId, record) => {
  const { state, by, at, note, reason, history } = record;
  return { userId, state, by, at, note, reason, history };
};

const byPriority = (left, right) => {
  const first = Number(left.state !== 'requested');
  const second = Number(right.state !== 'requested');
  return first - second || right.at - left.at;
};

({
  errors: {
    'auth/required': 'Authentication is required',
    'admission/required': 'This node does not serve this account',
    'admission/forbidden': 'Only an administrator of the node may do this',
    'admission/invalid': 'Invalid request',
    'admission/events': 'Sign in with the founding events of the account',
    'admission/state': 'The account is not in a state for this decision',
    'admission/administrator': 'Service of an administrator stays',
    'admission/busy': 'Too many requests wait for a decision; try again later',
    'admission/rate':
      'This address reached its limit of requests; try again at the given time',
    'admission/crowded': 'Too many guests from this address',
    'admission/unknown': 'This method has no admission decision',
  },

  methods: METHODS,
  records: new Map(),
  loading: null,
  tail: Promise.resolve(),
  sources: new Map(),
  asked: new Map(),
  visitors: new Map(),
  guests: new WeakSet(),

  async start() {
    application.setGuard((context, target, args) =>
      domain.admission.check(context, target, args),
    );
    const { access, administrators } = config.admission;
    const isAlone = access === 'private' && administrators.length === 0;
    if (isAlone && application.worker.owner) {
      console.warn('Private node without administrators: set XXII_NODE_ADMINS');
    }
  },

  load() {
    const self = domain.admission;
    self.loading ??= self.read().catch((error) => {
      self.loading = null;
      self.records.clear();
      throw error;
    });
    return self.loading;
  },

  async read() {
    const { records } = domain.admission;
    const { products } = db.globalstorage;
    for await (const record of products.scan(ENTITY, SCOPE)) {
      if (!isUserId(record?.id) || !isRecord(record.data)) continue;
      records.set(record.id, record.data);
    }
  },

  serial(task) {
    const self = domain.admission;
    const next = self.tail.then(task);
    self.tail = next.catch(() => {});
    return next;
  },

  standingOf(principal) {
    if (principal === null) return 'anonymous';
    if (principal.administrator === true) return 'administrator';
    if (isListed(principal.userId)) return 'accepted';
    const record = domain.admission.records.get(principal.userId);
    if (record === undefined) return 'unknown';
    const isWithdrawn = record.state === 'withdrawn';
    const isOver = Date.now() - record.at >= config.admission.keep;
    if (isWithdrawn && isOver) return 'ended';
    return record.state;
  },

  serves(principal) {
    return isServed(domain.admission.standingOf(principal));
  },

  reads(principal) {
    const isPublic = config.admission.access === 'public';
    return isReader(domain.admission.standingOf(principal), isPublic);
  },

  listed(userId) {
    return isListed(userId);
  },

  // A withdrawn account still reads what it has here
  permits(principal, right) {
    const standing = domain.admission.standingOf(principal);
    if (isServed(standing)) return true;
    return standing === 'withdrawn' && right === 'read';
  },

  administers(principal) {
    return principal.admin === true && isListed(principal.userId);
  },

  async check(context, { unit, method }, args) {
    const self = domain.admission;
    const path = `${unit}/${method}`;
    const { client } = context;
    if (domain.auth.states.get(client)?.guest) {
      return domain.guests.check(client, path, args);
    }
    const listed = METHODS.get(path);
    const name = CHOICES.get(listed)?.(args) ?? listed;
    const rule = RULES.get(name);
    if (rule === undefined) return deny('admission/unknown');
    domain.auth.touch(context.client);
    if (rule === isOpen) return null;
    await self.load();
    const scope =
      path === 'signal/send' || path === 'presence/list'
        ? args?.scope
        : args?.chat;
    const write = path === 'blob/transfer' && args?.mode === 'write';
    const direct =
      typeof scope === 'string' &&
      scope.startsWith('direct:') &&
      (DIRECT.has(path) || write);
    if (direct) await domain.conversation.load();
    const principal = domain.auth.principal(client);
    const standing = self.standingOf(principal);
    const isPublic = config.admission.access === 'public';
    if (!rule(standing, isPublic, args)) {
      return deny(refusalOf(principal));
    }
    if (direct) {
      const id = scope.slice('direct:'.length);
      if (
        domain.conversation.established(id) &&
        !domain.conversation.active(id)
      ) {
        return deny('admission/required');
      }
    }
    if (isOwner(standing) || !GUESTS.includes(name)) return null;
    return self.visit(client);
  },

  visit(client) {
    const { guests, visitors } = domain.admission;
    if (guests.has(client)) return null;
    const source = sourceOf(client);
    const known = visitors.get(source) ?? new Set();
    if (known.size >= config.admission.guests) {
      return deny('admission/crowded');
    }
    known.add(client);
    visitors.set(source, known);
    guests.add(client);
    domain.auth.watch(client);
    return null;
  },

  release(client) {
    const { guests, visitors } = domain.admission;
    if (!guests.has(client)) return;
    guests.delete(client);
    const source = sourceOf(client);
    const known = visitors.get(source);
    known?.delete(client);
    if (known?.size === 0) visitors.delete(source);
  },

  touch(client) {
    const { sources } = domain.admission;
    const { window, perSource: rate, sources: size } = config.admission;
    const source = sourceOf(client);
    const limits = { window, rate, size, code: 'admission/rate' };
    try {
      lib.limiter.touch(sources, source, { ...limits, now: Date.now() });
    } catch {
      const opens = new Date(sources.get(source).start + window);
      throw fail('admission/rate', opens.toISOString());
    }
  },

  // Waiting requests by address, kept in memory; decided ones leave
  waitingFrom(source) {
    const { asked, records } = domain.admission;
    for (const [key, users] of asked) {
      for (const userId of users) {
        if (records.get(userId)?.state !== 'requested') users.delete(userId);
      }
      if (users.size === 0) asked.delete(key);
    }
    return asked.get(source)?.size ?? 0;
  },

  waiting() {
    let count = 0;
    for (const record of domain.admission.records.values()) {
      if (record.state === 'requested') count++;
    }
    return count;
  },

  viewOf(principal) {
    const self = domain.admission;
    const standing = self.standingOf(principal);
    const record = self.records.get(principal.userId) ?? null;
    const isWithdrawn = standing === 'withdrawn';
    return {
      access: config.admission.access,
      state: VISIBLE.get(standing) ?? standing,
      administrator: standing === 'administrator',
      note: record?.note ?? '',
      reason: record?.reason ?? '',
      at: record?.at ?? 0,
      until: isWithdrawn ? record.at + config.admission.keep : 0,
    };
  },

  async state(client) {
    const principal = domain.auth.principal(client);
    if (principal === null) return fail('auth/required');
    await domain.admission.load();
    return domain.admission.viewOf(principal);
  },

  async request(client, args) {
    const self = domain.admission;
    const principal = domain.auth.principal(client);
    if (principal === null) return fail('auth/required');
    const note = args?.note ?? '';
    if (!isText(note, config.admission.note)) return fail('admission/invalid');
    await self.load();
    if (self.standingOf(principal) !== 'unknown') return self.viewOf(principal);
    const events = domain.auth.founding(client);
    if (!isFounding(events)) return fail('admission/events');
    const founded = await self.founds(principal, events);
    if (founded !== null) return founded;
    try {
      self.touch(client);
    } catch (error) {
      return error;
    }
    return self.serial(async () => {
      const current = domain.auth.principal(client);
      if (current?.sessionId !== principal.sessionId) {
        return fail('auth/required');
      }
      if (self.standingOf(current) !== 'unknown') return self.viewOf(current);
      const { waiting, share } = config.admission;
      const source = sourceOf(client);
      const isFull =
        self.waiting() >= waiting ||
        self.waitingFrom(source) >= waiting * share;
      if (isFull) return fail('admission/busy');
      const { userId } = principal;
      const text = note.trim();
      const record = changeOf(null, 'requested', userId, Date.now(), text);
      await self.keepFounding(userId, events);
      await self.save(userId, record);
      const asked = self.asked.get(source) ?? new Set();
      self.asked.set(source, asked.add(userId));
      const data = { userId, state: record.state };
      self.notify(userId, data);
      self.announce(data);
      return self.viewOf(current);
    });
  },

  async list(client, args) {
    const self = domain.admission;
    const principal = domain.auth.principal(client);
    if (principal?.administrator !== true) {
      return fail('admission/forbidden');
    }
    const { after = 0, state = '' } = args ?? {};
    const isFilter = state === '' || STATES.includes(state);
    if (!isFilter || !isIntegerInRange(after)) return fail('admission/invalid');
    await self.load();
    const all = [];
    for (const [userId, record] of self.records) {
      if (state === '' || record.state === state) {
        all.push(itemOf(userId, record));
      }
    }
    all.sort(byPriority);
    const items = all.slice(after, after + config.admission.page);
    return { items, total: all.length };
  },

  async decide(client, args, action) {
    const self = domain.admission;
    const decision = DECISIONS.get(action);
    const principal = domain.auth.principal(client);
    if (!decision || principal?.administrator !== true) {
      return fail('admission/forbidden');
    }
    const { userId, reason = '' } = args ?? {};
    const isReason = isText(reason, config.admission.reason);
    if (!isUserId(userId) || !isReason) return fail('admission/invalid');
    await self.load();
    const isRestriction = decision.state !== 'accepted';
    if (isRestriction && isListed(userId)) {
      return fail('admission/administrator');
    }
    return self.serial(async () => {
      const current = domain.auth.principal(client);
      const isSame = current?.sessionId === principal.sessionId;
      if (!isSame || current.administrator !== true) {
        return fail('admission/forbidden');
      }
      const previous = self.records.get(userId);
      if (!previous || !decision.from.includes(previous.state)) {
        return fail('admission/state');
      }
      const by = current.userId;
      const text = reason.trim();
      const at = Date.now();
      const record = changeOf(previous, decision.state, by, at, text);
      const isWithdrawal = decision.state === 'withdrawn';
      if (decision.state === 'accepted') await self.found(userId);
      if (isWithdrawal) await domain.ice.remember(await self.ended(userId));
      await self.save(userId, record);
      if (decision.state === 'refused') await self.dropFounding(userId);
      self.apply(userId, record);
      if (isWithdrawal) await domain.ice.revoke(await self.ended(userId));
      return itemOf(userId, record);
    });
  },

  // The founding events name the signed-in device as present
  async founds(principal, events) {
    const state = await domain.accounts.check(events);
    if (isFailure(state)) return state;
    const { userId, deviceId } = principal;
    const device = state.devices.find((item) => item.deviceId === deviceId);
    const isOwn = state.userId === userId && device?.removed === 0;
    return isOwn ? null : fail('admission/invalid');
  },

  async keepFounding(userId, events) {
    const { products } = db.globalstorage;
    await products.set(FOUNDING, SCOPE, userId, { events }, LOCAL);
  },

  async dropFounding(userId) {
    await db.globalstorage.products.drop(FOUNDING, SCOPE, userId);
  },

  // The list is founded at accept, from the events that waited with the
  // request; an account accepted without them founds it at its next
  // sign-in
  async found(userId) {
    const { products } = db.globalstorage;
    const found = await products.data(FOUNDING, SCOPE, userId);
    const events = found?.events ?? null;
    if (events === null) return;
    await domain.accounts.found(userId, events);
    await domain.admission.dropFounding(userId);
  },

  // Devices whose right to TURN ends with the account
  async ended(userId) {
    const account = await domain.accounts.recordOf(userId);
    const present = account?.devices.filter((device) => device.removed === 0);
    const devices = present?.map((device) => device.deviceId) ?? [];
    return domain.ice.endedOf(userId, devices);
  },

  async save(userId, record) {
    const { products } = db.globalstorage;
    await products.set(ENTITY, SCOPE, userId, record, { sync: 'local' });
    domain.admission.records.set(userId, record);
  },

  apply(userId, record) {
    domain.conversation.recheck?.();
    domain.guests.revalidate();
    const members = domain.auth.sessions.get(userId);
    const clients = members ? [...members] : [];
    for (const client of clients) domain.auth.close(client, 'admission');
    const data = { userId, state: record.state };
    for (const client of clients) emit(client, 'admission/changed', data);
    domain.admission.announce(data);
  },

  remind(client, principal) {
    const { state } = domain.admission.viewOf(principal);
    emit(client, 'admission/changed', { userId: principal.userId, state });
  },

  notify(userId, data) {
    const members = domain.auth.sessions.get(userId);
    if (!members) return;
    for (const client of [...members]) emit(client, 'admission/changed', data);
  },

  announce(data) {
    const { sessions, states } = domain.auth;
    for (const members of sessions.values()) {
      for (const client of members) {
        const isAdmin = states.get(client)?.principal?.administrator === true;
        if (isAdmin) emit(client, 'admission/changed', data);
      }
    }
  },
});
