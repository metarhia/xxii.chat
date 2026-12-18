const ENTRY = 'chat-entry';
const FILES = 'chat-files';
const AUTHOR = 'chat-author';
const NO_PROFILE = { opId: '', seq: 0 };
const LOCAL = { sync: 'local' };
const SIDE_BY_SIDE = 64;
const HOUR_MS = 3600000;
const RESTORE_MS = 60000;
const PAGE = 50;
const REPLAY_PAGE = 256;
const SWEEP_PAGE = 64;
const SWEEP_ROUNDS = 256;
const DISK_MS = 10000;
const RATE_KEYS = 4096;
const MEMBERS_PAGE = 256;
const ROSTER_PAGE = 64;
const KEYS_PAGE = 256;
const COMMIT = /^[\w-]{43}$/;
const FILED = ['message', 'about', 'profile'];
const AUTHORED = ['chat', 'comments', 'direct'];
const LEADERS = ['owner', 'admin'];
const ACTIONS = new Map([
  ['delete', 'erase'],
  ['restore', 'restore'],
]);
const MODULES = [
  ['entry', 'chat-entry.js'],
  ['states', 'chat-states.js'],
  ['ids', 'ids.js'],
  ['keys', 'list-keys.js'],
];

const { fail } = lib.shared;

const isFailure = (value) => value instanceof DomainError;
const isPosition = (value) => Number.isSafeInteger(value) && value >= 0;
const isSeq = (value) => Number.isSafeInteger(value) && value > 0;
const isLimit = (value) => isSeq(value) && value <= config.chats.page;
const isListed = (chat) => chat.scope.startsWith('chat:');
const hasRoster = (chat) => chat.kind === 'chat';
const parentOf = (chat) => `chat:${chat.mode}:${chat.id}`;
const NONE = { read: false, write: false, lead: false, role: '' };
const isCommit = (value) => typeof value === 'string' && COMMIT.test(value);
const byOrder = (left, right) => left - right;
const bytesOf = (value) => Buffer.byteLength(JSON.stringify(value));
const whole = (entry) => entry !== undefined && 'content' in entry;

const publicKey = ({ commit, seq, author, stale }) => ({
  commit,
  seq,
  author,
  stale,
});

const numbersOf = (records) => records.map((item) => item.number).join();
const marked = (id) => domain.accounts.markers.has(id);
const memberKey = ({ userId, number, public: key, head }) => [
  userId,
  number,
  key,
  head,
];

const erased = (entry) => entry.erased || !!entry.content?.deleted;

const visible = (entry) =>
  entry.content?.deleted
    ? { ...entry, erased: true, salt: '', content: null }
    : entry;

const sortedOf = (found) =>
  [...found.values()].sort((left, right) => left.seq - right.seq).map(visible);

const trimmed = (entries, forward, budget) => {
  const list = forward ? entries : entries.toReversed();
  const kept = [];
  let bytes = 0;
  for (const entry of list) {
    bytes += bytesOf(entry) + 1;
    if (kept.length > 0 && bytes > budget) break;
    kept.push(entry);
  }
  return forward ? kept : kept.reverse();
};

const codeOf = (error, fallback) => {
  const code = error?.code;
  if (typeof code !== 'string') throw error;
  const isShared = code.startsWith('entry/') || code.startsWith('keys/');
  return isShared ? code : fallback;
};

const resultOf = (item) => {
  const source = item.same ?? item;
  const { code } = source;
  if (code !== '') return { status: 'refused', seq: 0, code };
  const status = item.same ? 'duplicate' : source.status || 'stored';
  return { status, seq: source.seq, code: '' };
};

const emit = (client, name, data) => {
  try {
    client.emit(name, data);
  } catch {
    return false;
  }
  return true;
};

({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'admission/required': 'This node does not serve this account',
    'chats/forbidden': 'Not a chat of this account',
    'chats/unknown': 'No such chat',
    'chats/invalid': 'Invalid request',
    'chats/size': 'Too many texts or ids',
    'chats/rate': 'Too many requests',
    'chats/disk': 'The node is short of disk space',
    'guest/unavailable': 'Guest access is unavailable',
    'entry/target': 'Unknown operation',
  },

  modules: null,
  tails: new Map(),
  rates: new Map(),
  subscribers: new WeakSet(),
  followers: new Map(),
  follows: new WeakMap(),
  joined: new WeakMap(),
  disk: { at: 0, free: Infinity },
  timer: null,
  sweeping: false,

  library() {
    domain.chats.modules ??= Object.fromEntries(
      MODULES.map(([name, file]) => [name, lib.shared.load(file)]),
    );
    return domain.chats.modules;
  },

  chatOf(text) {
    const personal = domain.personal.chatOf(text);
    if (personal !== null) return personal;
    const { isChat, chatOf } = domain.chats.library().entry;
    const chat = isChat(text) ? chatOf(text) : null;
    const isKnown = chat?.kind === 'direct' || chat?.scope.startsWith('chat:');
    return isKnown ? chat : null;
  },

  // The personal list has entries of its own format
  readStored(chat, entry) {
    if (chat.kind === 'personal') return domain.personal.readStored(entry);
    return domain.chats.library().entry.readStored(visible(entry));
  },

  logOf(scope) {
    return db.globalstorage.storage.entryLog(ENTRY, scope);
  },

  filesOf(scope) {
    return db.globalstorage.storage.entryLog(FILES, scope);
  },

  begin() {
    const self = domain.chats;
    clearInterval(self.timer);
    self.timer = setInterval(() => self.sweep(), config.chats.sweep);
    self.timer.unref?.();
  },

  end() {
    clearInterval(domain.chats.timer);
    domain.chats.timer = null;
  },

  // Access: one place for history, files and calls

  async access(client, chat, right) {
    const found = await domain.auth.current(client);
    if (isFailure(found)) return found;
    const { principal, device } = found;
    const allowed = await domain.chats.allows(principal, device, chat, right);
    if (isFailure(allowed)) return allowed;
    const current = domain.auth.principal(client);
    if (current?.sessionId !== principal.sessionId) {
      return fail('auth/required');
    }
    return { principal, device };
  },

  // `found` is a write that founds a chat. A write takes a full device of
  // a served account; a read takes a storage device too
  async allows(principal, device, chat, right) {
    const write = right !== 'read';
    if (write && !domain.admission.serves(principal)) {
      return fail('admission/required');
    }
    if (write && device.kind !== 'full') return fail('auth/denied');
    if (isListed(chat)) {
      return domain.chats.listedAllows(principal, chat, right);
    }
    if (!domain.admission.permits(principal, 'read')) {
      return fail('admission/required');
    }
    if (chat.kind === 'personal') {
      return chat.id === principal.userId ? true : fail('chats/forbidden');
    }
    if (chat.kind !== 'direct') return fail('chats/unknown');
    const talks = domain.conversation;
    await talks.load();
    if (
      !talks.established(chat.id) ||
      !talks.involves(chat.id, principal.userId)
    ) {
      return fail('chats/forbidden');
    }
    return !write || talks.active(chat.id) ? true : fail('admission/required');
  },

  // A chat founded by its first entry: anyone served founds it; a member
  // who may not write still leaves, the rules tell the types apart
  async listedAllows(principal, chat, right) {
    const self = domain.chats;
    const rights = await self.rights(principal, chat);
    if (right === 'read') {
      if (rights.read) return true;
      const { admission } = domain;
      const isOpen = chat.mode === 'open';
      const admitted = isOpen
        ? admission.reads(principal)
        : admission.permits(principal, 'read');
      return fail(admitted ? 'chats/forbidden' : 'admission/required');
    }
    const isMember = chat.kind === 'chat' && rights.role !== '';
    if (rights.write || isMember) return true;
    if (right !== 'found') return fail('chats/forbidden');
    const group = await self.groupOf(chat.scope);
    return group === null ? true : fail('chats/forbidden');
  },

  // The right of an account in a chat: `read`, `write` and `lead`; files,
  // calls, signals, presence and subscriptions ask this
  async rights(principal, chat) {
    const self = domain.chats;
    if (principal === null || chat === null) return NONE;
    const served = domain.admission.serves(principal);
    const reads = domain.admission.permits(principal, 'read');
    const { userId } = principal;
    if (chat.kind === 'personal') {
      const isOwn = chat.id === userId && reads;
      return { ...NONE, read: isOwn, write: isOwn && served };
    }
    if (chat.kind === 'direct') {
      const talks = domain.conversation;
      await talks.load();
      const isPair =
        reads && talks.established(chat.id) && talks.involves(chat.id, userId);
      const write = isPair && served && talks.active(chat.id);
      return { ...NONE, read: isPair, write };
    }
    if (chat.kind === 'comments' && isListed(chat)) {
      const parent = await self.rights(principal, self.chatOf(parentOf(chat)));
      return { ...parent, write: parent.read && served };
    }
    if (!hasRoster(chat)) return NONE;
    const group = await self.groupOf(chat.scope);
    if (group?.founding === undefined) return NONE;
    const role = (await self.memberOf(chat.scope, userId))?.role ?? '';
    const isOpen = chat.mode === 'open';
    const read = isOpen ? domain.admission.reads(principal) : role !== '';
    const lead = LEADERS.includes(role) && served;
    const writers = group.founding?.writers ?? 'all';
    const writes = self.writes(chat, writers, role);
    return {
      read: read && (isOpen || reads),
      write: writes && served,
      lead,
      role,
    };
  },

  // `all`: in an open chat every account the node serves, elsewhere every
  // member; `leaders`: owners and administrators
  writes(chat, writers, role) {
    if (writers === 'leaders') return LEADERS.includes(role);
    if (chat.mode === 'open') return true;
    return role !== '' && role !== 'reader';
  },

  async memberOf(scope, userId) {
    const { products } = db.globalstorage;
    const options = { entity: 'chat-member', scope };
    return (await products.read(userId, options))?.data ?? null;
  },

  async groupOf(scope) {
    const { products } = db.globalstorage;
    const options = { entity: 'chat-group', scope };
    return (await products.read(scope, options))?.data ?? null;
  },

  // A chat anyone the node serves may read
  isOpenChat(chat) {
    return isListed(chat) && chat.mode === 'open';
  },

  // Memory only: for events to many subscribers
  mayHear(client, chat) {
    const principal = domain.auth.principal(client);
    if (principal === null) return false;
    const isListening = domain.chats.listens(client, principal, chat);
    return isListening && domain.chats.reads(principal);
  },

  // A chat only for the session that joined it here, a direct chat for
  // its two accounts
  listens(client, principal, chat) {
    if (chat.kind === 'personal') return chat.id === principal.userId;
    if (isListed(chat)) {
      const known = domain.chats.joined.get(client);
      const isSession = known?.sessionId === principal.sessionId;
      return isSession && known.scopes.has(chat.scope);
    }
    const talks = domain.conversation;
    const { userId } = principal;
    return talks.established(chat.id) && talks.involves(chat.id, userId);
  },

  limit(userId, count) {
    const { rates } = domain.chats;
    const { rate, window } = config.chats;
    const now = Date.now();
    if (rates.size > RATE_KEYS) {
      for (const [key, entry] of rates) {
        if (now - entry.start >= window) rates.delete(key);
      }
    }
    const options = { now, window, rate, count, code: 'chats/rate' };
    try {
      lib.limiter.touch(rates, userId, options);
    } catch (error) {
      return error;
    }
    return null;
  },

  async reserve() {
    const { disk } = domain.chats;
    const now = Date.now();
    if (now - disk.at > DISK_MS) {
      const stats = await node.fs.promises.statfs(db.globalstorage.path);
      disk.free = stats.bavail * stats.bsize;
      disk.at = now;
    }
    return disk.free < config.chats.reserve ? fail('chats/disk') : null;
  },

  serial(scope, task) {
    const { tails } = domain.chats;
    const previous = tails.get(scope) ?? Promise.resolve();
    const current = previous.then(task);
    const tail = current.catch(() => {});
    tails.set(scope, tail);
    tail.then(() => {
      if (tails.get(scope) === tail) tails.delete(scope);
    });
    return current;
  },

  async opening(client, args, right) {
    const self = domain.chats;
    const chat = self.chatOf(args?.chat);
    if (chat === null) return fail('chats/unknown');
    const found = await self.access(client, chat, right);
    if (isFailure(found)) return found;
    const { principal } = found;
    const limited = self.limit(principal.userId, 1);
    if (limited) return limited;
    if (isListed(chat)) self.join(client, principal, chat.scope);
    return { chat, principal, log: self.logOf(chat.scope) };
  },

  async delivery(client, method, args, task) {
    const self = domain.chats;
    try {
      const scope = args?.chat;
      const guest = domain.guests.access(client, method, scope);
      if (!guest && domain.auth.states.get(client)?.guest) {
        return fail('guest/unavailable');
      }
      const chat = self.chatOf(scope);
      if (chat === null) return fail('chats/unknown');
      const append = method === 'chats/append';
      const { ops } = args;
      if (append || method === 'chats/have') {
        if (!Array.isArray(ops) || !ops.length) return fail('chats/invalid');
        if (ops.length > config.chats.batch) return fail('chats/size');
      }
      if (append) {
        const { ENTRY_MAX_BYTES } = self.library().entry;
        const large = (text) =>
          typeof text === 'string' && Buffer.byteLength(text) > ENTRY_MAX_BYTES;
        if (ops.some(large)) return fail('chats/size');
      }
      let principal = guest;
      if (!guest) {
        let right = append ? 'write' : 'read';
        if (append && self.founds(chat, ops)) right = 'found';
        const found = await self.access(client, chat, right);
        if (isFailure(found)) return found;
        principal = found.principal;
        const limited = self.limit(principal.userId, append ? ops.length : 1);
        if (limited) return limited;
        if (isListed(chat) && !append) self.join(client, principal, scope);
      }
      const { sessionId, userId } = principal;
      const check = () => {
        if (guest) {
          const current = domain.guests.access(
            client,
            method,
            scope,
            sessionId,
          );
          if (!current) throw fail('guest/unavailable');
          return current;
        }
        if (domain.auth.principal(client)?.sessionId !== sessionId) {
          throw fail('auth/required');
        }
        if (method === 'chats/mark') return null;
        if (
          !domain.admission.serves(principal) ||
          (chat.kind === 'direct' && !domain.conversation.active(chat.id))
        ) {
          throw fail('admission/required');
        }
        return null;
      };
      const signal = domain.auth.permissionSignal(client, sessionId);
      const log = self.logOf(scope);
      check();
      try {
        return await task({ chat, log, userId, guest, check, signal });
      } finally {
        check();
      }
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  append(client, args) {
    const self = domain.chats;
    return self.delivery(client, 'chats/append', args, async (access) => {
      const { chat, log, check, guest } = access;
      const short = await self.reserve();
      check();
      if (short) return short;
      const items = self.parse(chat, args.ops, guest);
      await self.stored(chat, log, items);
      check();
      const isRoster = (item) =>
        !item.same && !item.code && item.parsed.header.type === 'members';
      if (items.filter(isRoster).length > 1) return fail('chats/invalid');
      await Promise.all(items.map((item) => self.verify(access, item)));
      check();
      return self.serial(chat.scope, () => self.store(access, items));
    });
  },

  // A call whose first entry is `members` with no prior roster founds a
  // group; the entries after it follow the new roster
  founds(chat, ops) {
    if (!hasRoster(chat)) return false;
    try {
      const { header, body } = domain.chats.library().entry.readEntry(ops[0]);
      return header.type === 'members' && body?.prior === 0;
    } catch {
      return false;
    }
  },

  parse(chat, ops, guest) {
    const isPersonal = chat.kind === 'personal';
    const { readEntry } = isPersonal
      ? domain.personal
      : domain.chats.library().entry;
    return ops.map((text) => {
      const item = { text, parsed: null };
      Object.assign(item, { code: '', status: '', seq: 0, same: null });
      try {
        item.parsed = readEntry(text);
      } catch (error) {
        item.code = codeOf(error, 'entry/parse');
        return item;
      }
      const { header } = item.parsed;
      if (header.scope !== chat.scope) {
        item.parsed = null;
        item.code = 'entry/scope';
        return item;
      }
      if (guest && header.userId !== guest.userId) {
        throw fail('guest/unavailable');
      }
      return item;
    });
  },

  // An erased id stays spent: `duplicate` for the author its state names,
  // `entry/deleted` for a change of a deleted target, as a new one gets,
  // `chats/conflict` for anybody else, as the text is gone
  async erasedBy(chat, found) {
    if (!erased(found)) return '';
    const { products } = db.globalstorage;
    const options = { entity: 'chat-state', scope: chat.scope };
    const state = await products.read(found.operation, options);
    return state?.data.userId ?? '';
  },

  async isDeleted(log, target) {
    const entry = target === '' ? null : await log.find(target);
    return Boolean(entry) && erased(entry);
  },

  async stored(chat, log, items) {
    const self = domain.chats;
    const valid = items.filter((item) => item.parsed);
    const groups = Map.groupBy(valid, (item) => item.parsed.header.opId);
    const ids = [...groups.keys()];
    const entries = await Promise.all(ids.map((id) => log.find(id)));
    for (const [i, found] of entries.entries()) {
      const group = groups.get(ids[i]);
      const first = group[0];
      const author = found ? await self.erasedBy(chat, found) : '';
      for (const item of group) {
        if (found) {
          const { userId, target } = item.parsed.header;
          const same = erased(found)
            ? author === userId
            : found.content.op === item.text;
          const isGone = !same && erased(found);
          const isDeleted = isGone ? await self.isDeleted(log, target) : false;
          item.same = null;
          item.status = same ? 'duplicate' : '';
          item.code = same ? '' : 'chats/conflict';
          if (isDeleted) item.code = 'entry/deleted';
          item.seq = same ? found.seq : 0;
        } else if (item.text !== first.text) {
          item.code = 'chats/conflict';
        } else if (item !== first) {
          item.same = first;
        }
      }
    }
  },

  account(chat, userId) {
    if (chat.kind === 'direct') {
      const pair = domain.conversation.table.get(chat.id);
      if (pair?.foreign === userId) return domain.guests.lookup(userId);
    }
    return domain.accounts.recordOf(userId);
  },

  // Signatures run before the chat's queue: nothing waits on them
  async verify({ chat, check }, item) {
    const isDone = item.code !== '' || item.status !== '';
    if (isDone || item.same !== null) return;
    const { verifyListEntry } = domain.chats.library().entry;
    const isPersonal = chat.kind === 'personal';
    const verify = isPersonal ? domain.personal.verify : verifyListEntry;
    const { userId } = item.parsed.header;
    const guest = check();
    const account = guest
      ? guest.record
      : await domain.chats.account(chat, userId);
    check();
    if (
      !account ||
      (chat.kind !== 'direct' && !domain.admission.serves({ userId }))
    ) {
      item.code = 'entry/denied';
      return;
    }
    try {
      await verify(item.parsed, account);
    } catch (error) {
      item.code = codeOf(error, 'entry/signature');
    }
    check();
  },

  async store(access, items) {
    const self = domain.chats;
    const { chat, log, check, guest, signal } = access;
    check();
    await self.settle(chat, log, check);
    check();
    const newest = await log.read({ limit: 1 });
    check();
    const { head } = newest;
    const isFirstComment = chat.kind === 'comments' && head.seq === 0;
    const hasPost = isFirstComment ? await self.hasPost(chat) : true;
    if (!hasPost) return fail('chats/unknown');
    const ctx = self.context(chat, log);
    Object.assign(ctx, { check, signal });
    if (ctx.peers.length) {
      ctx.accounts = await self.pair(ctx);
      check();
      ctx.numbers = numbersOf(ctx.accounts);
      ctx.marked = ctx.peers.some(marked);
    }
    await self.stored(chat, log, items);
    check();
    const accepted = [];
    for (const item of items) {
      const isDone = item.code !== '' || item.status !== '';
      if (isDone || item.same !== null) continue;
      ctx.next = head.seq + accepted.length + 1;
      await self.check(ctx, item);
      check();
      if (item.code !== '' || item.status !== '') continue;
      item.seq = head.seq + accepted.length + 1;
      await self.effects(ctx, item.parsed, item.seq, null);
      check();
      accepted.push(item);
    }
    let shown = newest.entries[0]?.content?.shown ?? 0;
    let last = head;
    if (accepted.length > 0) {
      if (ctx.accounts && self.changed(ctx)) {
        return self.store(access, items);
      }
      ({ head: last, shown } = await self.add(ctx, accepted, shown));
      check();
      self.regroup(ctx);
    }
    const view = self.viewOf(chat, last, shown);
    if (accepted.length > 0) {
      check();
      self.announce(chat, view);
    }
    const results = items.map(resultOf);
    if (guest) {
      return { results: results.map(({ status, code }) => ({ status, code })) };
    }
    return { results, head: view };
  },

  changed(ctx) {
    if (ctx.marked !== ctx.peers.some(marked)) return true;
    return ctx.accounts.some(({ userId, head }) => {
      const current =
        ctx.foreign === userId
          ? domain.guests.lookup(userId)
          : domain.accounts.records.get(userId);
      return current?.head !== head;
    });
  },

  // A device removed while the entry waited is refused at once (E2)
  async check(ctx, item) {
    const self = domain.chats;
    const { header } = item.parsed;
    const guest = ctx.check();
    let account = guest?.record;
    if (!account) {
      account = ctx.accounts
        ? ctx.accounts.find((item) => item.userId === header.userId)
        : await self.account(ctx.chat, header.userId);
    }
    ctx.check();
    const { isFullAt } = domain.accounts.library();
    if (!account || !isFullAt(account, header.deviceId, Infinity)) {
      item.code = 'entry/denied';
      return;
    }
    item.code = await self.rules(ctx, item);
  },

  async add(ctx, accepted, base) {
    const self = domain.chats;
    const { isShown } = self.library().entry;
    const items = [];
    let shown = base;
    for (const { parsed, text, seq } of accepted) {
      const { type, opId, seen } = parsed.header;
      if (isShown(type)) shown++;
      const deleted = ctx.states.get(opId)?.data?.deleted;
      let content = { op: text, shown };
      if (deleted && deleted < seq) {
        const salt = node.crypto.randomBytes(32).toString('hex');
        const digest = node.crypto.hash('sha256', salt + text);
        content = { deleted, type, seen, shown, digest };
      }
      items.push({ operation: opId, content });
    }
    const before = accepted[0].seq - 1;
    ctx.check();
    const result = await ctx.log.append(items, { signal: ctx.signal });
    ctx.check();
    for (const { seq, period } of result.entries) ctx.periods.set(seq, period);
    const fits = result.entries.every(
      (entry, i) => entry.seq === accepted[i].seq,
    );
    accepted.forEach((item, i) => {
      item.seq = result.entries[i].seq;
    });
    if (fits) {
      await self.commit(ctx, result.head.seq);
    } else {
      await self.replay(ctx.chat, ctx.log, before, result.head.seq, ctx.check);
    }
    return { head: result.head, shown };
  },

  // The fields of a state devices apply, without the node's own
  publicState(state) {
    const { STATE_FIELDS } = domain.chats.library().states;
    const view = Object.fromEntries(
      STATE_FIELDS.map((name) => [name, state[name]]),
    );
    if (state.ends) view.ends = state.ends;
    return view;
  },

  viewOf(chat, head, shown) {
    const { seq, hash, period } = head;
    return { chat: chat.scope, seq, hash, period, shown };
  },

  // The card of a call has the call's id as its opId; its type and author
  // are in the header, also when a closed group seals the body
  async card(scope, id, userId) {
    const self = domain.chats;
    const chat = self.chatOf(scope);
    const entry = await self.logOf(scope).find(id);
    if (chat === null || entry === null) return false;
    const card = self.readStored(chat, entry).entry;
    const header = card?.header;
    const isCard = header?.type === 'call' && header.userId === userId;
    if (!isCard) return false;
    const { products } = db.globalstorage;
    const options = { entity: 'chat-state', scope };
    const state = (await products.read(id, options))?.data;
    return state === undefined || (state.deleted === 0 && state.end === 0);
  },

  async hasPost(chat) {
    const self = domain.chats;
    const scope = parentOf(chat);
    const isFeed = await self.isFeed(self.chatOf(scope));
    if (!isFeed) return false;
    const entry = await self.logOf(scope).find(chat.post);
    return entry !== null && self.infoOf(entry)?.type === 'message';
  },

  // A chat whose leaders alone write, so its messages take comments
  async isFeed(chat) {
    if (chat?.kind !== 'chat' || chat.mode === 'closed') return false;
    const group = await domain.chats.groupOf(chat.scope);
    return group?.founding?.writers === 'leaders';
  },

  // Rules of the types, in the order of their cost

  async rules(ctx, item) {
    const self = domain.chats;
    if (ctx.chat.kind === 'personal') return domain.personal.rule(ctx, item);
    const { header, body } = item.parsed;
    const { type, target } = header;
    if (type === 'restore' && ctx.foreign) return 'entry/type';
    if (isListed(ctx.chat)) {
      const code = await self.typeRule(ctx, item.parsed);
      if (code !== '') return code;
    }
    if (hasRoster(ctx.chat)) {
      const code = await self.groupRule(ctx, item.parsed);
      if (code !== '') return code;
    }
    if (header.blobs.length > 0) {
      if (!FILED.includes(type)) return 'entry/blobs';
      const staged = await domain.blobs.staged(ctx.chat.scope, header);
      ctx.check();
      if (!staged) return 'entry/blobs';
    }
    if (type === 'keys') return self.keyRule(ctx, item);
    const isSealed = body === null;
    if (type === 'call' && !isSealed && body.call !== header.opId) {
      return 'entry/call';
    }
    if (header.key !== '') {
      const key = await self.freshKey(ctx, header.key);
      ctx.check();
      if (key?.commit !== header.key) return 'entry/key';
    }
    if (target === '' || type === 'about') return '';
    const info = await self.targetOf(ctx, target);
    const { fitsTarget } = self.library().entry;
    if (info === null && ctx.foreign && type === 'delete') return '';
    if (info?.erased) return 'entry/deleted';
    if (!info || !fitsTarget(type, info.type, body)) {
      return 'entry/target';
    }
    const { data: state } = await self.stateFor(ctx, target, info);
    const { changeAllowed } = self.library().states;
    const allowed = changeAllowed(ctx.chat, state, header);
    if (type === 'restore') return self.restoreRule(ctx, state, allowed);
    if (state.deleted !== 0) return 'entry/deleted';
    if (allowed !== true) return 'entry/denied';
    if (type === 'end' && !ctx.peers.length) {
      return state.end === 0 ? '' : 'entry/ended';
    }
    if (type === 'delete' && info.userId !== header.userId) {
      const may = await self.moderates(ctx, item);
      return may ? '' : 'entry/denied';
    }
    if (type === 'react' || type === 'vote') {
      const authors = state[type];
      const isNew = !Object.hasOwn(authors, header.userId);
      const isFull = Object.keys(authors).length >= config.chats.authors;
      return isNew && isFull ? 'entry/authors' : '';
    }
    return '';
  },

  // The types a chat takes follow from how it is shown
  async typeRule(ctx, { header, body }) {
    const self = domain.chats;
    const { shownAs, typesOf } = self.library().entry;
    const group = (await self.groupFor(ctx)).data;
    const founding = group?.founding ?? body?.founding;
    const writers = founding?.writers ?? 'all';
    const shown = shownAs({ scope: ctx.chat.scope, writers });
    return typesOf(shown).includes(header.type) ? '' : 'entry/type';
  },

  // Who may not write only leaves; owners and admins name the chat
  async groupRule(ctx, parsed) {
    const self = domain.chats;
    const { header, body } = parsed;
    const { type, userId } = header;
    const group = (await self.groupFor(ctx)).data;
    if (type === 'members') {
      const code = await self.foundingRule(ctx, header, body);
      if (code !== '') return code;
      return self.rosterRule(ctx, header, body, group);
    }
    if (group === null) return 'chats/unknown';
    const role = (await self.memberFor(ctx, userId)).data?.role ?? '';
    const isLeader = LEADERS.includes(role);
    if (type === 'about') return self.aboutRule(header, group, isLeader);
    const writers = group.founding?.writers ?? 'all';
    return self.writes(ctx.chat, writers, role) ? '' : 'entry/denied';
  },

  // An `about` names in `target` the one it replaces, '' for the first:
  // a change made meanwhile by another leader is not overwritten
  aboutRule(header, group, isLeader) {
    if (!isLeader) return 'entry/denied';
    const current = group.about?.op ?? '';
    return header.target === current ? '' : 'entry/prior';
  },

  // The first entry of a `chat:` list founds it: mode, writers, founder
  // and salt give its id, nothing later changes them
  async foundingRule(ctx, header, body) {
    const { checkFounding } = domain.chats.library().entry;
    try {
      await checkFounding(ctx.chat.scope, header, body);
      return '';
    } catch (error) {
      return error?.code === 'entry/founding' ? 'entry/founding' : 'entry/body';
    }
  },

  async rosterRule(ctx, header, body, group) {
    const self = domain.chats;
    if (body.prior !== (group?.roster ?? 0)) return 'entry/prior';
    const named = [header.userId, ...body.remove];
    for (const { userId } of body.add) named.push(userId);
    const roles = new Map();
    for (const userId of named) {
      const { data } = await self.memberFor(ctx, userId);
      if (data !== null) roles.set(userId, data.role);
    }
    const owners = group === null ? 0 : await self.ownersOf(ctx);
    const { membersRule } = self.library().states;
    const { code } = membersRule({ roles, owners }, header.userId, body);
    if (code !== '') return code;
    const served = ({ userId }) => domain.admission.serves({ userId });
    if (!body.add.every(served)) return 'entry/admission';
    const isNew = body.add.some(({ userId }) => !roles.has(userId));
    const isSealed = ctx.chat.mode === 'closed';
    return isSealed && isNew ? self.sizeRule(ctx, body) : '';
  },

  // A sealed group has one envelope per account in a `keys` entry
  async sizeRule(ctx, body) {
    const members = new Set(await domain.chats.keyMembers(ctx));
    for (const userId of body.remove) members.delete(userId);
    for (const { userId } of body.add) members.add(userId);
    const { MAX_ACCOUNTS } = domain.chats.library().keys;
    return members.size > MAX_ACCOUNTS ? 'entry/accounts' : '';
  },

  // Owners in the records and in this batch: enough to tell one remains
  async ownersOf(ctx) {
    const { storage, productRecord } = db.globalstorage;
    const { scope } = ctx.chat;
    const where = { role: 'owner' };
    const limit = ctx.members.size + 1;
    const query = { entity: 'chat-member', scope, where, limit };
    const { items } = await storage.query(query);
    const owners = new Set(
      items.map((item) => productRecord(item).data.userId),
    );
    for (const [userId, slot] of ctx.members) {
      if (slot.data?.role === 'owner') owners.add(userId);
      else owners.delete(userId);
    }
    return owners.size;
  },

  async restoreRule(ctx, state, allowed) {
    if (allowed === null) return 'entry/target';
    if (!allowed) return 'entry/denied';
    if (ctx.actions.some((item) => item.mark === state.deleted)) return '';
    const may = await domain.chats.restorable(ctx.log, state.seq);
    return may ? '' : 'entry/late';
  },

  // A mark holds the content until the node erases it, an hour after the
  // deletion: a restore stops a minute earlier, so its entry and
  // `log.restore` come first
  async restorable(log, seq) {
    const until = await log.restoreUntil(seq);
    return until !== null && Date.now() < until - RESTORE_MS;
  },

  // Entries of others: owners and admins of open and ordinary chats, and
  // administrators of the node in open chats
  async moderates(ctx, item) {
    const { header } = item.parsed;
    const { chat } = ctx;
    if (!isListed(chat) || chat.mode === 'closed') return false;
    const self = domain.chats;
    const { userId } = header;
    const isComment = chat.kind === 'comments';
    const parent = isComment
      ? await self.memberOf(parentOf(chat), userId)
      : null;
    const own = isComment ? null : (await self.memberFor(ctx, userId)).data;
    const role = (parent ?? own)?.role;
    if (LEADERS.includes(role)) return true;
    return chat.mode === 'open' && self.administers(header);
  },

  // The current admin device of an administrator of the node
  async administers({ userId, deviceId }) {
    if (!domain.admission.listed(userId)) return false;
    const account = await domain.accounts.recordOf(userId);
    return account?.admin === deviceId;
  },

  pair(ctx) {
    const self = domain.chats;
    return Promise.all(ctx.peers.map((id) => self.account(ctx.chat, id)));
  },

  async keyRule(ctx, item) {
    const self = domain.chats;
    const { header, body } = item.parsed;
    const members = ctx.accounts ? ctx.peers : await self.keyMembers(ctx);
    const numbers = new Map();
    for (const [i, userId] of members.entries()) {
      const account = ctx.accounts
        ? ctx.accounts[i]
        : await domain.accounts.recordOf(userId);
      if (account === null) return 'keys/members';
      numbers.set(userId, account.number);
    }
    if (await self.isMarked(ctx)) return 'keys/members';
    ctx.check();
    try {
      self.library().keys.checkKeys(body, { members, numbers });
    } catch (error) {
      return codeOf(error, 'keys/shape');
    }
    const key = (await self.keyFor(ctx)).data;
    if (ctx.accounts) {
      const known = await self.commitOf(ctx, body.commit);
      if (known) return 'keys/fresh';
      if (!body.broken) return '';
      const broken = await self.freshKey(ctx, body.broken);
      if (!broken || broken.author === header.userId) return 'keys/fresh';
      const last = key?.reports[header.userId] ?? 0;
      return Date.now() - last < HOUR_MS ? 'keys/fresh' : '';
    }
    if (key === null || key.stale) return '';
    const isBroken = body.broken === key.commit && key.author !== header.userId;
    if (!isBroken) return 'keys/fresh';
    const member = (await self.memberFor(ctx, header.userId)).data;
    const isRecent = Date.now() - (member?.broken ?? 0) < HOUR_MS;
    return isRecent ? 'keys/fresh' : '';
  },

  // Accounts that get envelopes: the member records, with the changes of
  // this call
  async keyMembers(ctx) {
    const { storage, productRecord } = db.globalstorage;
    const { scope } = ctx.chat;
    const most = domain.chats.library().keys.MAX_ACCOUNTS + 1;
    const found = new Set();
    let after = '';
    while (found.size < most) {
      const where = { userId: { gt: after } };
      const limit = MEMBERS_PAGE;
      const query = { entity: 'chat-member', scope, where, sort: 'userId' };
      const { items } = await storage.query({ ...query, limit });
      for (const item of items) found.add(productRecord(item).data.userId);
      if (items.length < limit) break;
      after = productRecord(items.at(-1)).data.userId;
    }
    for (const [userId, slot] of ctx.members) {
      if (slot.data === null) found.delete(userId);
      else found.add(userId);
    }
    return [...found];
  },

  async commitOf(ctx, commit) {
    if (ctx.commits.has(commit)) return ctx.commits.get(commit);
    const options = { entity: 'chat-commit', scope: ctx.chat.scope };
    const record = await db.globalstorage.products.read(commit, options);
    ctx.check?.();
    return record?.data ?? null;
  },

  async freshKey(ctx, commit) {
    const self = domain.chats;
    if (ctx.accounts) {
      if (ctx.peers.some(marked)) return null;
      const key = await self.commitOf(ctx, commit);
      return key?.numbers === ctx.numbers && !key.broken ? key : null;
    }
    const key = (await self.keyFor(ctx)).data;
    if (key === null || key.stale) return null;
    const isMarked = await self.isMarked(ctx);
    return isMarked ? null : key;
  },

  // A member with a marker: its number changes, the walk is not done
  async isMarked(ctx) {
    if (ctx.peers.length) return ctx.peers.some(marked);
    for (const userId of domain.accounts.markers.keys()) {
      const member = await domain.chats.memberFor(ctx, userId);
      if (member.data !== null) return true;
    }
    return false;
  },

  // Effects: idempotent, replayed from `applied` after a crash

  context(chat, log) {
    const isDirect = chat.kind === 'direct';
    const peers = isDirect ? domain.chats.library().ids.peersOf(chat.id) : {};
    return {
      chat,
      log,
      peers: isDirect ? [peers.low, peers.high] : [],
      foreign: isDirect && domain.conversation.table.get(chat.id)?.foreign,
      states: new Map(),
      key: null,
      commits: new Map(),
      targets: new Map(),
      periods: new Map(),
      actions: [],
      filed: [],
      members: new Map(),
      authors: new Map(),
      group: null,
      joined: new Set(),
      left: new Set(),
      next: 0,
      personal: null,
    };
  },

  infoOf(entry) {
    const { readStored } = domain.chats.library().entry;
    const stored = readStored(visible(entry));
    if (stored.entry === null) return null;
    const { header } = stored.entry;
    const { type, userId, blobs } = header;
    return { seq: entry.seq, period: entry.period, type, userId, blobs };
  },

  async targetOf(ctx, opId) {
    if (ctx.targets.has(opId)) return ctx.targets.get(opId);
    const entry = await ctx.log.find(opId);
    ctx.check?.();
    const info =
      entry && (erased(entry) ? { erased: true } : domain.chats.infoOf(entry));
    ctx.targets.set(opId, info);
    return info;
  },

  async stateFor(ctx, target, info) {
    let slot = ctx.states.get(target);
    if (slot === undefined) {
      const { products } = db.globalstorage;
      const scope = ctx.chat.scope;
      const record = await products.read(target, {
        entity: 'chat-state',
        scope,
      });
      ctx.check?.();
      const data = record?.data ?? null;
      slot = { data, changed: false, deletion: false };
      ctx.states.set(target, slot);
    }
    if (info) {
      slot.data ??= domain.chats.library().states.blankState(target, info);
    }
    return slot;
  },

  // The newest key of the chat: `{ commit, author, seq, at, stale }`
  async keyFor(ctx) {
    if (ctx.key === null) {
      const data = await domain.chats.keyOf(ctx.chat.scope);
      ctx.check?.();
      ctx.key = { data, changed: false };
    }
    return ctx.key;
  },

  async keyOf(scope) {
    const { products } = db.globalstorage;
    const record = await products.read(scope, { entity: 'chat-key', scope });
    return record?.data ?? null;
  },

  async memberFor(ctx, userId) {
    let slot = ctx.members.get(userId);
    if (slot === undefined) {
      const data = await domain.chats.memberOf(ctx.chat.scope, userId);
      slot = { data, changed: false };
      ctx.members.set(userId, slot);
    }
    return slot;
  },

  async authorFor(ctx, userId) {
    let slot = ctx.authors.get(userId);
    if (slot === undefined) {
      const data = await domain.chats.authorOf(ctx.chat.scope, userId);
      ctx.check?.();
      slot = { data, changed: false };
      ctx.authors.set(userId, slot);
    }
    return slot;
  },

  async authorOf(scope, userId) {
    const { products } = db.globalstorage;
    const options = { entity: AUTHOR, scope };
    return (await products.read(userId, options))?.data ?? null;
  },

  async groupFor(ctx) {
    if (ctx.group === null) {
      const data = await domain.chats.groupOf(ctx.chat.scope);
      ctx.group = { data, changed: false };
    }
    return ctx.group;
  },

  async effects(ctx, parsed, seq, period, deleted = 0) {
    const self = domain.chats;
    if (ctx.chat.kind === 'personal') {
      await domain.personal.effect(ctx, parsed, seq);
      return;
    }
    const { header, body } = parsed;
    const { type, target, opId, userId, blobs } = header;
    ctx.targets.set(opId, { seq, period, type, userId, blobs });
    await self.authorEffect(ctx, userId);
    ctx.check?.();
    if (type === 'profile') {
      await self.profileEffect(ctx, header, seq);
      ctx.check?.();
    }
    if (
      deleted ||
      (ctx.foreign && self.library().entry.fitsTarget('delete', type))
    ) {
      await self.waiting(ctx, opId, deleted);
      ctx.check?.();
    }
    if (blobs.length > 0) {
      ctx.filed.push({ operation: opId, blobs, seq, userId });
    }
    if (type === 'keys') await self.keyEffect(ctx, header, body, seq);
    else if (type === 'members') await self.rosterEffect(ctx, body, seq);
    else if (type === 'about') await self.aboutEffect(ctx, opId, seq);
    else if (target !== '') await self.targetEffect(ctx, header, seq);
  },

  async waiting(ctx, target, deleted) {
    const self = domain.chats;
    const slot = await self.stateFor(ctx, target, null);
    const pending = slot.data?.waiting;
    if (!pending && !deleted) return;
    const info = ctx.targets.get(target);
    const seq = deleted || pending[info.userId];
    slot.data = self.library().states.blankState(target, info);
    slot.changed = true;
    if (!seq) return;
    slot.data.deleted = seq;
    slot.data.deletedBy = info.userId;
    slot.deletion = true;
    if (info.type === 'profile') {
      await self.pictureEffect(ctx, info, target, false);
    }
  },

  async targetEffect(ctx, header, seq) {
    const self = domain.chats;
    const { type, target } = header;
    const info = await self.targetOf(ctx, target);
    if (info?.erased) return;
    const slot = await self.stateFor(ctx, target, info);
    if (!info || info.seq > seq) {
      if (type !== 'delete' || !ctx.foreign || slot.data?.seq) return;
      slot.data ??= { waiting: {}, pin: 0 };
      slot.data.waiting[header.userId] ??= seq;
      slot.changed = true;
      return;
    }
    const { applyEntry } = self.library().states;
    const { changed, positions } = applyEntry(slot.data, header, seq);
    if (!changed) return;
    slot.changed = true;
    const kind = ACTIONS.get(type);
    if (kind === undefined) return;
    const mark = kind === 'erase' ? seq : 0;
    ctx.actions.push({ kind, seqs: positions, mark });
    slot.deletion = true;
    if (info.type !== 'profile') return;
    await self.pictureEffect(ctx, info, target, kind === 'restore');
  },

  // Each author of a list has one row from the first entry on, with the
  // newest `profile`: no walk of the list
  async authorEffect(ctx, userId) {
    const slot = await domain.chats.authorFor(ctx, userId);
    if (slot.data !== null) return;
    slot.data = { ...NO_PROFILE };
    slot.changed = true;
  },

  async profileEffect(ctx, { userId, opId, seen }, seq) {
    const self = domain.chats;
    const slot = await self.authorFor(ctx, userId);
    if (ctx.peers.length) {
      const order = { seen, opId };
      if (!self.library().states.later(order, slot.data?.order)) return;
      slot.data = { opId, seq, order };
      slot.changed = true;
      return;
    }
    if ((slot.data?.seq ?? 0) >= seq) return;
    slot.data = { opId, seq };
    slot.changed = true;
  },

  // A deleted picture goes; a restored one comes back unless a newer one
  // replaced it
  async pictureEffect(ctx, { userId, seq }, opId, isRestore) {
    const self = domain.chats;
    const slot = await self.authorFor(ctx, userId);
    if (ctx.peers.length) {
      const order = slot.data?.order;
      if (order?.opId !== opId) return;
      slot.data = isRestore ? { opId, seq, order } : { ...NO_PROFILE, order };
      slot.changed = true;
      return;
    }
    if (isRestore) {
      await self.profileEffect(ctx, { userId, opId }, seq);
      return;
    }
    if (slot.data?.opId !== opId) return;
    slot.data = { ...NO_PROFILE };
    slot.changed = true;
  },

  async smallest(ctx, key) {
    const { storage, productRecord } = db.globalstorage;
    const query = {
      entity: 'chat-commit',
      scope: ctx.chat.scope,
      limit: KEYS_PAGE,
    };
    let best = key;
    const consider = (item) => {
      if (item.broken || item.numbers !== key.numbers) return;
      if (item.commit < best.commit) best = item;
    };
    for (const item of ctx.commits.values()) consider(item);
    let page = await storage.query(query);
    for (;;) {
      ctx.check?.();
      for (const row of page.items) {
        const { data } = productRecord(row);
        if (!ctx.commits.has(data.commit)) consider(data);
      }
      if (!page.cursor) return best;
      page = await storage.query({ ...query, cursor: page.cursor });
    }
  },

  async directKey(ctx, slot, header, body, seq) {
    const self = domain.chats;
    const last = slot.data;
    if (last?.latest >= seq) return;
    const { commit, broken, envelopes } = body;
    const numbers = envelopes.map((pair) => pair[1]).join();
    const author = header.userId;
    const at = Date.now();
    const reports = { ...last?.reports };
    const key = { commit, author, seq, numbers, at };
    ctx.commits.set(commit, key);
    let best = key;
    if (broken) {
      const previous = await self.commitOf(ctx, broken);
      ctx.commits.set(broken, { ...previous, broken: true });
      reports[author] = at;
    }
    if (last?.numbers === numbers && !last.stale) {
      if (broken === last.commit) best = await self.smallest(ctx, key);
      else if (last.commit < commit) best = last;
    }
    slot.data = { ...best, latest: seq, reports, stale: false };
    slot.changed = true;
  },

  async keyEffect(ctx, header, body, seq) {
    const self = domain.chats;
    const slot = await self.keyFor(ctx);
    if (ctx.peers.length) {
      await self.directKey(ctx, slot, header, body, seq);
      return;
    }
    if (slot.data?.seq >= seq) return;
    const author = header.userId;
    const at = Date.now();
    slot.data = { commit: body.commit, author, seq, at, stale: false };
    slot.changed = true;
    ctx.commits.set(body.commit, { commit: body.commit, seq });
    if (body.broken === '') return;
    const member = await self.memberFor(ctx, author);
    if (member.data === null) return;
    member.data = { ...member.data, broken: at };
    member.changed = true;
  },

  // In the chat's queue, from the walk of a new number
  async staleBefore(scope, at) {
    const { products } = db.globalstorage;
    const key = await domain.chats.keyOf(scope);
    if (key === null || key.stale || key.at >= at) return;
    const data = { ...key, stale: true };
    await products.set('chat-key', scope, scope, data, LOCAL);
  },

  // A key stored before `seq` goes stale
  async staleKey(ctx, seq) {
    const slot = await domain.chats.keyFor(ctx);
    const isOlder = slot.data !== null && slot.data.seq < seq;
    if (!isOlder || slot.data.stale) return;
    slot.data = { ...slot.data, stale: true };
    slot.changed = true;
  },

  // Records of the accounts the entry names; a replay after a crash in the
  // middle finds some written and writes the same
  async rosterEffect(ctx, body, seq) {
    const self = domain.chats;
    const { scope } = ctx.chat;
    for (const { userId, role } of body.add) {
      const slot = await self.memberFor(ctx, userId);
      if (slot.data?.role === role) continue;
      if (slot.data === null) {
        ctx.joined.add(userId);
        ctx.left.delete(userId);
      }
      const since = slot.data?.since ?? seq;
      const account = `${userId} ${scope}`;
      slot.data = { userId, role, at: seq, since, account };
      slot.changed = true;
    }
    for (const userId of body.remove) {
      const slot = await self.memberFor(ctx, userId);
      if (slot.data === null) continue;
      slot.data = null;
      slot.changed = true;
      ctx.left.add(userId);
      ctx.joined.delete(userId);
    }
    const group = await self.groupFor(ctx);
    const { founding } = body;
    group.data = { about: null, ...group.data, roster: seq };
    if (founding) group.data.founding = founding;
    group.changed = true;
    await self.staleKey(ctx, seq);
  },

  async aboutEffect(ctx, op, seq) {
    const group = await domain.chats.groupFor(ctx);
    if (group.data === null) return;
    group.data = { ...group.data, about: { op, seq } };
    group.changed = true;
  },

  // Order: marks in the list, blobs, files, states, keys, groups, then
  // `applied`
  async commit(ctx, applied) {
    const self = domain.chats;
    const { chat, log, check } = ctx;
    const scope = chat.scope;
    const { products } = db.globalstorage;
    for (const { kind, seqs, mark } of ctx.actions) {
      for (const seq of seqs) {
        if (kind === 'erase') await log.erase(seq, { mark });
        else await log.restore(seq);
        check?.();
      }
    }
    const files = [];
    for (const { operation, seq } of ctx.filed) {
      files.push({ operation, content: { seq } });
    }
    if (files.length > 0) {
      await self.filesOf(scope).append(files);
      check?.();
    }
    for (const [target, slot] of ctx.states) {
      if (!slot.changed) continue;
      await self.saveState(ctx, target, slot);
      check?.();
    }
    await self.setAll('chat-commit', scope, ctx.commits, check);
    check?.();
    if (ctx.key?.changed) {
      await products.set('chat-key', scope, scope, ctx.key.data, LOCAL);
      check?.();
    }
    const members = new Map();
    for (const [userId, slot] of ctx.members) {
      if (!slot.changed) continue;
      if (slot.data === null) await self.drop('chat-member', scope, userId);
      else members.set(userId, slot.data);
    }
    await self.setAll('chat-member', scope, members, check);
    check?.();
    const authors = new Map();
    for (const [userId, slot] of ctx.authors) {
      if (slot.changed) authors.set(userId, slot.data);
    }
    await self.setAll(AUTHOR, scope, authors, check);
    check?.();
    if (ctx.group?.changed) {
      await products.set('chat-group', scope, scope, ctx.group.data, LOCAL);
    }
    await domain.personal.commit(ctx);
    check?.();
    await products.set('chat-meta', scope, scope, { applied }, LOCAL);
  },

  // Records of one entity side by side, 64 at once: GlobalStorage commits
  // each, and the commits overlap
  async setAll(entity, scope, entries, check) {
    const { products } = db.globalstorage;
    const all = [...entries];
    for (let i = 0; i < all.length; i += SIDE_BY_SIDE) {
      const part = all.slice(i, i + SIDE_BY_SIDE);
      const sets = part.map(([id, data]) =>
        products.set(entity, scope, id, data, LOCAL),
      );
      await Promise.all(sets);
      check?.();
    }
  },

  async saveState(ctx, target, slot) {
    const self = domain.chats;
    const state = slot.data;
    const scope = ctx.chat.scope;
    const { products } = db.globalstorage;
    if (state.waiting) {
      await products.set('chat-state', scope, target, state, LOCAL);
      return;
    }
    let period = state.period ?? 0;
    if (period === 0) period = await self.periodAt(ctx, state.seq);
    ctx.check?.();
    state.period = period;
    if (state.deleted !== 0 && state.due === 0) {
      let until;
      if (state.deleted < state.seq) {
        const start = await self.periodAt(ctx, state.deleted);
        until = start + HOUR_MS;
      } else {
        until = await ctx.log.restoreUntil(state.seq);
      }
      state.due = (until ?? Date.now()) + config.chats.grace;
      ctx.check?.();
    }
    state.pin = state.pinned && state.deleted === 0 ? state.pinAt : 0;
    await products.set('chat-state', scope, target, state, LOCAL);
    ctx.check?.();
    if (!slot.deletion) return;
    if (!state.deleted || (!state.blobs.length && state.deleted > state.seq)) {
      await self.drop('erase-due', scope, target);
      return;
    }
    const data = { chat: scope, target, due: state.due };
    await products.set('erase-due', scope, target, data, LOCAL);
  },

  async periodAt(ctx, seq) {
    if (ctx.periods.has(seq)) return ctx.periods.get(seq);
    const page = await ctx.log.read({ after: seq - 1, limit: 1 });
    return page.entries[0]?.period ?? 0;
  },

  async drop(entity, scope, id) {
    const { storage, productId } = db.globalstorage;
    const recordId = productId(entity, scope, id);
    return storage.evict(recordId, { entity, scope });
  },

  async metaOf(chat) {
    const { products } = db.globalstorage;
    const options = { entity: 'chat-meta', scope: chat.scope };
    const record = await products.read(chat.scope, options);
    return record?.data.applied ?? 0;
  },

  // In the chat's queue: effects of entries after `applied`
  async settle(chat, log, check) {
    const self = domain.chats;
    const applied = await self.metaOf(chat);
    check?.();
    const head = await log.head();
    check?.();
    if (applied < head.seq) {
      await self.replay(chat, log, applied, head.seq, check);
    }
  },

  async ensure(chat, log) {
    const self = domain.chats;
    const applied = await self.metaOf(chat);
    const head = await log.head();
    if (applied >= head.seq) return;
    await self.serial(chat.scope, () => self.settle(chat, log));
  },

  async replay(chat, log, applied, last, check) {
    const self = domain.chats;
    let after = applied;
    while (after < last) {
      const limit = Math.min(REPLAY_PAGE, last - after);
      const page = await log.read({ after, limit });
      check?.();
      if (page.entries.length === 0) return;
      const ctx = self.context(chat, log);
      ctx.check = check;
      for (const entry of page.entries) {
        ctx.periods.set(entry.seq, entry.period);
        if (entry.content?.deleted) {
          const { operation, seq, period, content } = entry;
          const page = await log.read({ after: content.deleted - 1, limit: 1 });
          check?.();
          const { userId } = self.infoOf(page.entries[0]);
          const { type, seen, deleted } = content;
          const header = {
            opId: operation,
            userId,
            type,
            seen,
            target: '',
            blobs: [],
          };
          await self.effects(ctx, { header }, seq, period, deleted);
          check?.();
          continue;
        }
        const parsed = self.readStored(chat, entry).entry;
        if (parsed === null) continue;
        await self.effects(ctx, parsed, entry.seq, entry.period);
        check?.();
      }
      after = page.entries.at(-1).seq;
      await self.commit(ctx, after);
      check?.();
    }
  },

  // Reading

  async pathTo(log, head, to, found, content = true) {
    if (to < 1 || to > head.seq) return 0;
    const { seq: from, hash } = head;
    let bytes = 0;
    if (!found.has(to) || !content) {
      const path = await log.verify({ from, hash, to, links: true });
      if (!path.valid) {
        const where = `${log.scope} at ${path.seq}: ${path.reason}`;
        throw new Error(`Damaged chat list ${where}`);
      }
      for (const link of path.entries) {
        if (found.has(link.seq)) continue;
        found.set(link.seq, link);
        bytes += bytesOf(link) + 1;
      }
    }
    const link = found.get(to);
    if (!content || whole(link)) return bytes;
    const { entries } = await log.read({ after: to - 1, limit: 1 });
    const entry = entries[0];
    if (entry?.hash !== link.hash) throw new Error('Damaged chat entry');
    found.set(to, entry);
    return bytes + bytesOf(entry) - bytesOf(link);
  },

  async withPaths(log, head, seqs, budget, base = new Map()) {
    let found = base;
    for (const seq of [...new Set(seqs)].sort(byOrder).reverse()) {
      if (whole(found.get(seq))) continue;
      const next = new Map(found);
      const bytes = await domain.chats.pathTo(log, head, seq, next);
      if (bytes > budget) return { found, next: seq + 1 };
      budget -= bytes;
      found = next;
    }
    return { found, next: 0 };
  },

  async newest(chat, log) {
    const page = await log.read({ limit: 1 });
    const shown = page.entries[0]?.content?.shown ?? 0;
    const view = domain.chats.viewOf(chat, page.head, shown);
    return { head: page.head, view };
  },

  async read(client, args) {
    const self = domain.chats;
    try {
      const { before, after, limit = PAGE, known = 0 } = args ?? {};
      const isRange =
        (before === undefined || isSeq(before)) &&
        (after === undefined || isPosition(after)) &&
        (before === undefined || after === undefined);
      if (!isRange || !isLimit(limit) || !isPosition(known)) {
        return fail('chats/invalid');
      }
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      await self.ensure(chat, log);
      const page = await log.read({ before, after, limit });
      const { head } = page;
      const budget = config.chats.pageBytes;
      const shown = await self.shownAt(log, head.seq, page.entries);
      const view = self.viewOf(chat, head, shown);
      const forward = after !== undefined;
      let entries = trimmed(page.entries, forward, budget);
      for (;;) {
        const found = new Map(entries.map((entry) => [entry.seq, entry]));
        for (const to of [entries.at(-1)?.seq ?? 0, known]) {
          if (to < head.seq) await self.pathTo(log, head, to, found, false);
        }
        const states = await self.statesOf(chat, entries);
        const comments = await self.commentsOf(chat, entries);
        const reply = {
          head: view,
          states: states.map(self.publicState),
          comments,
          entries: sortedOf(found),
          extra: [],
        };
        const left = budget - bytesOf(reply);
        if (left >= 0) {
          reply.extra = await self.extraOf(log, head, states, found, left);
          reply.entries = sortedOf(found);
          return reply;
        }
        if (entries.length <= 1) return fail('chats/size');
        const count = Math.floor((entries.length * budget) / (budget - left));
        const keep = Math.max(1, count);
        entries = forward ? entries.slice(0, keep) : entries.slice(-keep);
      }
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // Heads of the comment lists of the posts of a page that have comments
  async commentsOf(chat, entries) {
    const self = domain.chats;
    const isFeed = await self.isFeed(chat);
    if (!isFeed) return [];
    const heads = [];
    for (const entry of entries) {
      const info = entry.erased ? null : self.infoOf(entry);
      if (info?.type !== 'message') continue;
      const comments = self.chatOf(`${chat.scope}/${entry.operation}`);
      if (comments === null) continue;
      const log = self.logOf(comments.scope);
      const { head, view } = await self.newest(comments, log);
      if (head.seq > 0) heads.push(view);
    }
    return heads;
  },

  async shownAt(log, seq, entries) {
    if (seq === 0) return 0;
    const known = entries.find((entry) => entry.seq === seq);
    if (known) return known.content?.shown ?? 0;
    const page = await log.read({ after: seq - 1, limit: 1 });
    return page.entries[0]?.content?.shown ?? 0;
  },

  async statesOf(chat, entries) {
    const self = domain.chats;
    if (chat.kind === 'personal') return [];
    const { isShown } = self.library().entry;
    const { products } = db.globalstorage;
    const isState = (entry) => {
      const info = entry.erased ? null : self.infoOf(entry);
      return info === null || isShown(info.type);
    };
    const reads = entries.filter(isState).map((entry) => {
      const options = { entity: 'chat-state', scope: chat.scope };
      return products.read(entry.operation, options);
    });
    const records = await Promise.all(reads);
    return records
      .filter((record) => record?.data.seq)
      .map((record) => record.data);
  },

  // The entries states name outside the answer, with their skip paths
  async extraOf(log, head, states, found, budget) {
    if (budget <= 0) return [];
    const seqs = states
      .flatMap(domain.chats.library().states.namedOf)
      .filter((seq) => seq > 0 && seq <= head.seq && !whole(found.get(seq)));
    if (seqs.length === 0) return [];
    const paths = await domain.chats.withPaths(log, head, seqs, budget, found);
    const extra = [];
    for (const entry of sortedOf(paths.found)) {
      if (found.has(entry.seq)) found.set(entry.seq, entry);
      else extra.push(entry);
    }
    return extra;
  },

  ids(list) {
    const { isRandomId } = domain.chats.library().ids;
    if (!Array.isArray(list) || list.length === 0) return fail('chats/invalid');
    if (list.length > config.chats.targets) return fail('chats/size');
    return list.every(isRandomId) ? list : fail('chats/invalid');
  },

  // An account that wrote in a list the principal reads; comments are a
  // list of their own
  async authored(principal, scope, userId) {
    const self = domain.chats;
    const chat = self.chatOf(scope);
    if (chat === null || !AUTHORED.includes(chat.kind)) return false;
    await self.ensure(chat, self.logOf(chat.scope));
    const author = await self.authorOf(chat.scope, userId);
    if (author === null) return false;
    const rights = await self.rights(principal, chat);
    return rights.read;
  },

  // The newest `profile` entry of each named author at its position in
  // `profiles`, with the paths to them; `left` did not fit
  async authors(client, args) {
    const self = domain.chats;
    try {
      const { users } = args ?? {};
      const { isUserId } = self.library().ids;
      const isUsers = Array.isArray(users) && users.length > 0;
      if (!isUsers || !users.every(isUserId)) return fail('chats/invalid');
      if (users.length > config.chats.targets) return fail('chats/size');
      const chat = self.chatOf(args.chat);
      const isAsked = chat === null || AUTHORED.includes(chat.kind);
      if (!isAsked) return fail('chats/invalid');
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { log } = open;
      await self.ensure(chat, log);
      const ids = [...new Set(users)];
      const reads = ids.map((id) => self.authorOf(chat.scope, id));
      const rows = await Promise.all(reads);
      const named = rows.map((row, i) => ({ userId: ids[i], row }));
      const known = named.filter(({ row }) => row?.seq > 0);
      const seqs = known.map(({ row }) => row.seq);
      const { head, view } = await self.newest(chat, log);
      const all = known.map(({ userId, row }) => ({ userId, seq: row.seq }));
      const empty = { entries: [], head: view, profiles: all, left: [] };
      const budget = config.chats.pageBytes - bytesOf(empty);
      const { found, next } = await self.withPaths(log, head, seqs, budget);
      const profiles = [];
      const left = [];
      for (const { userId, row } of known) {
        if (row.seq < next) left.push(userId);
        else profiles.push({ userId, seq: row.seq });
      }
      return { entries: sortedOf(found), profiles, left, head: view };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // Entries by opId, and `keys` entries by the commit a sealed entry names
  async find(client, args) {
    const self = domain.chats;
    try {
      const { ops = [], commits = [] } = args ?? {};
      const isCommits = Array.isArray(commits) && commits.every(isCommit);
      if (!isCommits) return fail('chats/invalid');
      if (commits.length > config.chats.targets) return fail('chats/size');
      const isOps = args.ops !== undefined || commits.length === 0;
      const opIds = isOps ? self.ids(ops) : [];
      if (isFailure(opIds)) return opIds;
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      const seqs = [];
      for (const op of new Set(opIds)) {
        const entry = await log.find(op);
        if (entry !== null) seqs.push(entry.seq);
      }
      if (commits.length > 0) await self.ensure(chat, log);
      const { products } = db.globalstorage;
      const options = { entity: 'chat-commit', scope: chat.scope };
      for (const commit of new Set(commits)) {
        const record = await products.read(commit, options);
        if (record !== null) seqs.push(record.data.seq);
      }
      const { head, view } = await self.newest(chat, log);
      const budget =
        config.chats.pageBytes - bytesOf({ entries: [], head: view });
      const { found } = await self.withPaths(log, head, seqs, budget);
      return { entries: sortedOf(found), head: view };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  async state(client, args) {
    const self = domain.chats;
    try {
      const targets = self.ids(args?.targets);
      if (isFailure(targets)) return targets;
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      await self.ensure(chat, log);
      const { products } = db.globalstorage;
      const options = { entity: 'chat-state', scope: chat.scope };
      const states = [];
      for (const target of new Set(targets)) {
        const record = await products.read(target, options);
        if (record?.data.seq) states.push(record.data);
      }
      const { head, view } = await self.newest(chat, log);
      const page = {
        states: states.map(self.publicState),
        extra: [],
        head: view,
      };
      const budget = config.chats.pageBytes - bytesOf(page);
      if (budget < 0) return fail('chats/size');
      page.extra = await self.extraOf(log, head, states, new Map(), budget);
      return page;
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  async keys(client, args) {
    const self = domain.chats;
    try {
      const { after = '', limit = KEYS_PAGE } = args ?? {};
      const isAfter = typeof after === 'string' && after.length <= 64;
      const isLimit = isSeq(limit) && limit <= KEYS_PAGE;
      if (!isAfter || !isLimit) return fail('chats/invalid');
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      await self.ensure(chat, log);
      if (chat.kind === 'direct') {
        const ctx = self.context(chat, log);
        const stored = await self.keyOf(chat.scope);
        const records = await self.pair(ctx);
        if (
          domain.auth.principal(client)?.sessionId !== open.principal.sessionId
        ) {
          return fail('auth/required');
        }
        if (!domain.conversation.active(chat.id) || records.includes(null)) {
          return fail('admission/required');
        }
        const key = stored && publicKey(stored);
        if (
          key &&
          (stored.numbers !== numbersOf(records) || ctx.peers.some(marked))
        ) {
          key.stale = true;
        }
        const all = records.filter((account) => account.userId > after);
        const members = all.slice(0, limit).map(memberKey);
        const next = all.length > limit ? members.at(-1)[0] : '';
        return { key, members, next };
      }
      const { storage, productRecord } = db.globalstorage;
      const where = { userId: { gt: after } };
      const query = { entity: 'chat-member', scope: chat.scope, where };
      const page = { ...query, sort: 'userId', limit: limit + 1 };
      const { items } = await storage.query(page);
      const ids = items.slice(0, limit).map((item) => {
        const { userId } = productRecord(item).data;
        return userId;
      });
      const records = await Promise.all(
        ids.map((userId) => domain.accounts.recordOf(userId)),
      );
      const members = records.filter(Boolean).map(memberKey);
      const next = items.length > limit ? ids.at(-1) : '';
      const stored = await self.keyOf(chat.scope);
      const key = stored === null ? null : publicKey(stored);
      return { key, members, next };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // Pinned messages by the position of their pin, oldest first
  async pins(client, args) {
    const self = domain.chats;
    try {
      const { after = 0 } = args ?? {};
      if (!isPosition(after)) return fail('chats/invalid');
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      await self.ensure(chat, log);
      const { storage, productRecord } = db.globalstorage;
      const limit = config.chats.targets;
      const where = { pin: { gt: after } };
      const query = { entity: 'chat-state', scope: chat.scope, where, limit };
      const { items } = await storage.query({ ...query, sort: 'pin' });
      const { head, view } = await self.newest(chat, log);
      const empty = { head: view, entries: [], states: [], next: head.seq };
      let budget = config.chats.pageBytes - bytesOf(empty);
      let found = new Map();
      const states = [];
      for (const item of items) {
        const state = productRecord(item).data;
        const pair = new Map(found);
        let bytes = bytesOf(self.publicState(state)) + 1;
        for (const seq of [state.seq, state.pinAt]) {
          bytes += await self.pathTo(log, head, seq, pair);
        }
        if (bytes > budget) break;
        budget -= bytes;
        found = pair;
        states.push(state);
      }
      const isMore = states.length < items.length || items.length === limit;
      if (isMore && states.length === 0) return fail('chats/size');
      const next = isMore ? states.at(-1).pin : 0;
      const entries = sortedOf(found);
      const listed = states.map(self.publicState);
      return { states: listed, entries, next, head: view };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  async files(client, args) {
    const self = domain.chats;
    try {
      const { before, limit = PAGE } = args ?? {};
      const isBefore = before === undefined || isSeq(before);
      if (!isBefore || !isLimit(limit)) return fail('chats/invalid');
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      const listed = await self.filesOf(chat.scope).read({ before, limit });
      const { head, view } = await self.newest(chat, log);
      const empty = { head: view, entries: [], next: head.seq };
      let budget = config.chats.pageBytes - bytesOf(empty);
      let found = new Map();
      let next = 0;
      for (const item of listed.entries.toReversed()) {
        const more = new Map(found);
        const bytes = await self.pathTo(log, head, item.content.seq, more);
        if (bytes > budget) break;
        budget -= bytes;
        found = more;
        next = item.seq > 1 ? item.seq : 0;
      }
      return { entries: sortedOf(found), next, head: view };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  async heads(client, args) {
    const self = domain.chats;
    try {
      const { after = '' } = args ?? {};
      if (typeof after !== 'string' || after.length > 256) {
        return fail('chats/invalid');
      }
      const found = await domain.auth.current(client);
      if (isFailure(found)) return found;
      const { principal } = found;
      const limited = self.limit(principal.userId, 1);
      if (limited) return limited;
      const groups = await self.groupsOf(principal, after);
      const page = [...groups.keys()];
      const heads = page.map((scope) =>
        self.headItem(scope, principal, groups.get(scope)),
      );
      const items = (await Promise.all(heads)).filter(Boolean);
      for (const item of items) {
        if (item.role !== null) self.join(client, principal, item.chat);
      }
      const isMore = groups.size === config.chats.heads;
      const next = isMore ? page.at(-1) : null;
      return { items, next };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // Every present device reads; the node lets the account do so
  reads(principal) {
    return domain.admission.permits(principal, 'read');
  },

  // The account's direct chats and groups after a scope, by the index of
  // member records by account
  async groupsOf(principal, after) {
    if (!domain.chats.reads(principal)) return new Map();
    const { storage, productRecord } = db.globalstorage;
    const prefix = `${principal.userId} `;
    const bounds = { gt: `${prefix}${after}`, lt: `${principal.userId}!` };
    const limit = config.chats.heads;
    const where = { account: bounds };
    const query = { entity: 'chat-member', where, sort: 'account', limit };
    const { items } = await storage.query(query);
    const entryOf = (item) => {
      const { data } = productRecord(item);
      return [data.account.slice(prefix.length), data];
    };
    return new Map(items.map(entryOf));
  },

  // `listed` is the member record that `heads` found in the index by
  // account; a head behind the log is read again after it is applied
  async headItem(scope, principal, listed = null) {
    const self = domain.chats;
    const chat = self.chatOf(scope);
    if (chat === null) return null;
    let parts = await self.headParts(chat, principal, listed);
    if (parts !== null && parts.applied < parts.newest.head.seq) {
      await self.ensure(chat, self.logOf(scope));
      parts = await self.headParts(chat, principal, null);
    }
    if (parts === null) return null;
    const { member, known, newest, read, peer } = parts;
    const group = { role: null, since: 0, roster: 0, about: null };
    if (hasRoster(chat)) {
      group.role = member.role;
      group.since = member.since;
      group.roster = known?.roster ?? 0;
      group.about = known?.about ?? null;
    }
    const head = newest.view;
    return { chat: scope, head, read, peer: peer?.seq ?? null, ...group };
  },

  // The reads of a head side by side
  async headParts(chat, principal, listed) {
    const self = domain.chats;
    const { scope } = chat;
    const { userId } = principal;
    const isGroup = hasRoster(chat);
    const peerRead = () => {
      const { low, high } = self.library().ids.peersOf(chat.id);
      return self.readOf(scope, low === userId ? high : low);
    };
    const isLookup = isGroup && listed === null;
    const talks = domain.conversation;
    if (chat.kind === 'direct') await talks.load();
    const isLost = chat.kind === 'direct' && !talks.established(chat.id);
    if (isLost) return null;
    const [member, known, applied, newest, read, peer] = await Promise.all([
      isLookup ? self.memberOf(scope, userId) : listed,
      isGroup ? self.groupOf(scope) : null,
      self.metaOf(chat),
      self.newest(chat, self.logOf(scope)),
      self.readOf(scope, userId),
      chat.kind === 'direct' ? peerRead() : null,
    ]);
    if (isGroup && member === null) return null;
    return { member, known, applied, newest, read, peer };
  },

  // Members of a group by account id
  async members(client, args) {
    const self = domain.chats;
    try {
      const { after = '' } = args ?? {};
      const isAfter = typeof after === 'string' && after.length <= 64;
      if (!isAfter) return fail('chats/invalid');
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      if (!hasRoster(chat)) return fail('chats/invalid');
      await self.ensure(chat, log);
      const { storage, productRecord } = db.globalstorage;
      const where = { userId: { gt: after } };
      const limit = MEMBERS_PAGE;
      const scope = chat.scope;
      const query = { entity: 'chat-member', scope, where, sort: 'userId' };
      const { items } = await storage.query({ ...query, limit });
      const members = items.map((item) => {
        const { userId, role, at, since } = productRecord(item).data;
        return { userId, role, at, since };
      });
      const next = items.length === limit ? members.at(-1).userId : null;
      const { view } = await self.newest(chat, log);
      return { items: members, next, head: view };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // `members` entries along `prior`, newest first from the newest below
  // `before` down to above `after`; `next` is the `before` of the rest, 0
  // when none is left
  async roster(client, args) {
    const self = domain.chats;
    try {
      const { before, after = 0 } = args ?? {};
      const isBefore = before === undefined || isSeq(before);
      if (!isBefore || !isPosition(after)) return fail('chats/invalid');
      const open = await self.opening(client, args, 'read');
      if (isFailure(open)) return open;
      const { chat, log } = open;
      if (!hasRoster(chat)) return fail('chats/invalid');
      await self.ensure(chat, log);
      const { head, view } = await self.newest(chat, log);
      const group = await self.groupOf(chat.scope);
      const newest = group?.roster ?? 0;
      const from = Math.min(newest, (before ?? Infinity) - 1);
      const chain = await self.rosterSeqs(log, from, after);
      if (isFailure(chain)) return chain;
      // The first page carries the newest `about` of a leader, so that a
      // follower without a member record learns the name
      const about = group?.about?.seq ?? 0;
      const isNamed = before === undefined && about > after;
      const seqs = isNamed ? chain.seqs.concat(about) : chain.seqs;
      const empty = {
        head: view,
        entries: [],
        states: [],
        extra: [],
        comments: [],
        next: head.seq,
      };
      const budget = config.chats.pageBytes - bytesOf(empty);
      const paths = await self.withPaths(log, head, seqs, budget);
      const next = paths.next || (chain.next && chain.next + 1);
      const entries = sortedOf(paths.found);
      const page = { entries, head: view, states: [], extra: [] };
      return { ...page, comments: [], next };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  async rosterSeqs(log, from, after) {
    const { readStored } = domain.chats.library().entry;
    const seqs = [];
    let seq = from;
    while (seq > after && seqs.length < ROSTER_PAGE) {
      const page = await log.read({ after: seq - 1, limit: 1 });
      const entry = page.entries[0];
      const parsed = entry?.seq === seq ? readStored(entry).entry : null;
      if (parsed?.header.type !== 'members') return fail('chats/invalid');
      seqs.push(seq);
      seq = parsed.body.prior;
    }
    return { seqs, next: seq > after ? seq : 0 };
  },

  async readOf(scope, userId) {
    const { products } = db.globalstorage;
    const options = { entity: 'chat-read', scope };
    const record = await products.read(userId, options);
    return { seq: record?.data.seq ?? 0, shown: record?.data.shown ?? 0 };
  },

  have(client, args) {
    const self = domain.chats;
    return self.delivery(client, 'chats/have', args, async (access) => {
      const { log, chat, userId, check } = access;
      const { isRandomId, isHex64 } = self.library().ids;
      const { entryDigest } = self.library().entry;
      const valid = (pair) =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        isRandomId(pair[0]) &&
        isHex64(pair[1]);
      if (!args.ops.every(valid)) return fail('chats/invalid');
      const found = new Set();
      for (const [id, digest] of args.ops) {
        const entry = await log.find(id);
        check();
        if (!entry || erased(entry)) continue;
        const parsed = self.readStored(chat, entry).entry;
        if (parsed.header.userId !== userId) continue;
        const stored = await entryDigest(entry.content.op);
        check();
        if (stored === digest) found.add(id);
      }
      return { ops: [...found] };
    });
  },

  mark(client, args) {
    const self = domain.chats;
    return self.delivery(client, 'chats/mark', args, async (access) => {
      const { chat, log, userId, guest, check } = access;
      let { seq } = args;
      if (guest) {
        if (seq !== undefined || !self.library().ids.isRandomId(args.op)) {
          return fail('chats/invalid');
        }
        const target = await log.find(args.op);
        check();
        if (!target) return fail('entry/target');
        seq = target.seq;
      } else if (!isSeq(seq)) {
        return fail('chats/invalid');
      }
      const page = await log.read({ before: seq + 1, limit: 16 });
      check();
      if (page.head.seq < seq) return fail('chats/invalid');
      const kept = page.entries.findLast((entry) => !entry.erased);
      const shown = kept?.content.shown ?? 0;
      const position = await self.advance(
        chat.scope,
        userId,
        seq,
        shown,
        access,
      );
      check();
      return guest ? true : position;
    });
  },

  // Only forward; a concurrent mark wins when it is further
  async advance(scope, userId, seq, shown, { check, signal, chat, guest }) {
    const { products } = db.globalstorage;
    const options = { entity: 'chat-read', scope };
    const attempts = guest ? Infinity : 4;
    for (let attempt = 0; attempt < attempts; attempt++) {
      const record = await products.read(userId, options);
      check();
      const data = record?.data;
      if (data && data.seq >= seq) {
        if (!guest && data.seq === seq) {
          domain.chats.announceMark(chat, userId, seq);
        }
        return { seq: data.seq, shown: data.shown };
      }
      const revision = record?.revision ?? null;
      const written = await products.set(
        'chat-read',
        scope,
        userId,
        { seq, shown },
        { sync: 'local', revision, signal },
      );
      check();
      if (written !== false) {
        domain.chats.announceMark(chat, userId, seq);
        return { seq, shown };
      }
    }
    return domain.chats.readOf(scope, userId);
  },

  // Events

  async subscribe(client) {
    const self = domain.chats;
    try {
      const found = await domain.auth.current(client);
      if (isFailure(found)) return found;
      const { principal } = found;
      const limited = self.limit(principal.userId, 1);
      if (limited) return limited;
      self.subscribers.add(client);
      domain.auth.watch(client);
      return true;
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  follow(client, scope, selected) {
    const { subscribers, followers, follows } = domain.chats;
    if (!subscribers.has(client)) return;
    const mine = follows.get(client) ?? new Set();
    follows.set(client, mine);
    const clients = followers.get(scope) ?? new Set();
    if (selected) {
      mine.add(scope);
      clients.add(client);
      followers.set(scope, clients);
      return;
    }
    mine.delete(scope);
    clients.delete(client);
    if (clients.size === 0) followers.delete(scope);
  },

  // Groups follow the session that read their head or entries here; a new
  // session of the connection starts again
  join(client, principal, scope) {
    const self = domain.chats;
    if (!self.subscribers.has(client)) return;
    let known = self.joined.get(client);
    if (known?.sessionId !== principal.sessionId) {
      for (const old of known?.scopes ?? []) self.follow(client, old, false);
      known = { sessionId: principal.sessionId, scopes: new Set() };
      self.joined.set(client, known);
    }
    known.scopes.add(scope);
    self.follow(client, scope, true);
  },

  leave(client, scope) {
    const self = domain.chats;
    self.joined.get(client)?.scopes.delete(scope);
    self.follow(client, scope, false);
  },

  // After a `members` entry: the added hear the group, the removed are told
  regroup(ctx) {
    const self = domain.chats;
    const { scope } = ctx.chat;
    const data = Object.freeze({ chat: scope });
    for (const userId of ctx.joined) {
      for (const client of domain.auth.sessions.get(userId) ?? []) {
        const principal = domain.auth.principal(client);
        if (principal?.userId === userId) self.join(client, principal, scope);
      }
    }
    for (const userId of ctx.left) {
      for (const client of domain.auth.sessions.get(userId) ?? []) {
        if (!self.subscribers.has(client)) continue;
        self.leave(client, scope);
        emit(client, 'chats/removed', data);
      }
    }
    const changed = [];
    for (const [userId, slot] of ctx.members) {
      if (slot.changed) changed.push(userId);
    }
    if (changed.length === 0) return;
    domain.call.regroup(scope, changed).catch((error) => console.error(error));
  },

  release(client) {
    const self = domain.chats;
    for (const scope of self.follows.get(client) ?? []) {
      self.follow(client, scope, false);
    }
    self.follows.delete(client);
    self.joined.delete(client);
    self.subscribers.delete(client);
  },

  audience(chat) {
    const self = domain.chats;
    if (isListed(chat)) {
      return Array.from(self.followers.get(chat.scope) ?? []);
    }
    const isPersonal = chat.kind === 'personal';
    const peers = isPersonal ? null : self.library().ids.peersOf(chat.id);
    const users = isPersonal ? [chat.id] : [peers.low, peers.high];
    const clients = [];
    for (const userId of users) {
      for (const client of domain.auth.sessions.get(userId) ?? []) {
        if (self.subscribers.has(client)) clients.push(client);
      }
    }
    return clients;
  },

  announce(chat, view) {
    const self = domain.chats;
    const data = Object.freeze(view);
    for (const client of self.audience(chat)) {
      const may = self.mayHear(client, chat);
      const heard = may && emit(client, 'chats/head', data);
      const isAccount = chat.kind === 'direct' || chat.kind === 'personal';
      if (!heard && !isAccount) self.leave(client, chat.scope);
    }
  },

  announceMark(chat, userId, seq) {
    const self = domain.chats;
    const data = Object.freeze({ chat: chat.scope, userId, seq });
    const isDirect = chat.kind === 'direct';
    for (const client of isDirect ? self.audience(chat) : []) {
      if (self.mayHear(client, chat)) emit(client, 'chats/mark', data);
    }
    if (isDirect) return;
    for (const client of domain.auth.sessions.get(userId) ?? []) {
      if (!self.subscribers.has(client)) continue;
      if (self.mayHear(client, chat)) emit(client, 'chats/mark', data);
    }
  },

  // Sweep: blobs of erased entries and staged blobs nobody appended

  async sweep() {
    const self = domain.chats;
    if (self.sweeping || !db.globalstorage.storage) return;
    self.sweeping = true;
    try {
      const now = Date.now();
      await self.freeErased(now);
      await domain.personal.sweep(now);
      await domain.blobs.sweep(now - config.chats.staged);
    } catch (error) {
      console.error(error);
    } finally {
      self.sweeping = false;
    }
  },

  async freeErased(now) {
    const self = domain.chats;
    const { storage, productRecord } = db.globalstorage;
    const where = { due: { lte: now } };
    const limit = SWEEP_PAGE;
    const query = { entity: 'erase-due', where, sort: 'due', limit };
    for (let round = 0; round < SWEEP_ROUNDS; round++) {
      const page = await storage.query(query);
      let isLeft = false;
      for (const item of page.items) {
        const { data } = productRecord(item);
        const left = await self.serial(data.chat, () =>
          self.freeOne(data, now),
        );
        isLeft ||= left === true;
      }
      if (page.items.length < SWEEP_PAGE && !isLeft) return;
    }
  },

  // GlobalStorage erases the content; the blobs wait until it has. All
  // refs of the entry go, a page at a time, again after a crash
  async freeOne({ chat: scope, target }, now) {
    const self = domain.chats;
    const { products } = db.globalstorage;
    const chat = self.chatOf(scope);
    if (chat !== null) await self.settle(chat, self.logOf(scope));
    const options = { entity: 'chat-state', scope };
    const state = (await products.read(target, options))?.data;
    if (!state || state.deleted === 0) {
      await self.drop('erase-due', scope, target);
      return false;
    }
    const log = self.logOf(scope);
    const page = await log.read({ after: state.seq - 1, limit: 1 });
    const entry = page.entries[0];
    if (entry && !erased(entry)) {
      const data = { chat: scope, target, due: now + HOUR_MS };
      await products.set('erase-due', scope, target, data, LOCAL);
      return false;
    }
    domain.video.ended(scope, target);
    const isLeft = await domain.blobs.dropPage(scope, target);
    if (!isLeft) await self.drop('erase-due', scope, target);
    return isLeft;
  },
});
