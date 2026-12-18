const ENTITY = 'account-record';
const LEDGER = 'account-entry';
const MARKER = 'account-marker';
const WALK_PAGE = 64;
const SCOPE = 'local:accounts';
const FOREIGN = 'local:foreign-accounts';
const FOREIGN_EVENTS = 'local:foreign-events';
const FOREIGN_PAGE = 16;
const VIEWS = 4;
const LOCAL = { sync: 'local' };
const MAX_APPEND = 16;
const MAX_READ = 256;
const DAY_MS = 24 * 60 * 60 * 1000;
const USER = /^[0-9a-f]{64}$/;
const FREE = ['remove', 'recover'];
const RECOVERS = 8;
const CHALLENGE_MS = 60000;
const CHALLENGE = /^[\w-]{22}$/;
const SIG = /^[\w-]{86}$/;
const ORIGIN_MAX = 2048;

const { fail } = lib.shared;

const isUserId = (value) => typeof value === 'string' && USER.test(value);

const isPosition = (value) => Number.isSafeInteger(value) && value >= 0;

const scopeOf = (userId) => `account:${userId}`;

const stateOf = (record) => {
  const state = { ...record };
  delete state.pace;
  return state;
};

// A stock of events that grows by one a day, counted from the periods of
// the list; `remove` and `recover` take nothing from it, and `recover`
// passes at most 8 times a day
const paceOf = (pace, actions, period) => {
  const { stock: most } = config.accounts;
  const days = Math.floor((period - pace.at) / DAY_MS);
  const stock = Math.min(most, pace.stock + days);
  const at = stock === most ? period : pace.at + days * DAY_MS;
  const used = actions.filter((action) => !FREE.includes(action)).length;
  const day = Math.floor(period / DAY_MS);
  const earlier = pace.day === day ? pace.recovers : 0;
  const recovers = earlier + actions.filter((one) => one === 'recover').length;
  return { stock: stock - used, at, day, recovers };
};

({
  errors: {
    'auth/required': 'Authentication is required',
    'admission/required': 'This node does not serve this account',
    'account/invalid': 'Invalid account request',
    'account/fork': 'Conflicting signed account events',
    'account/missing': 'This account is unknown here',
    'account/denied': 'This recovery read is not allowed',
    'auth/origin': 'Origin is not allowed',
    'account/rate': 'Too many account events, the next one at the given time',
    'account/shape': 'Account event is malformed',
    'account/size': 'Account event is too large',
    'account/user': 'Account event names another account',
    'account/issuer': 'Account event is not from the administrator',
    'account/key': 'Account key does not match the devices',
    'account/pop': 'A device did not prove its key',
    'account/device': 'Account event names a wrong device',
    'account/known-device': 'This device was in the account before',
    'account/admin': 'The administrator device is not removed',
    'entry/prior': 'Account event does not follow the head',
  },

  list: null,
  records: new Map(),
  foreign: new Map(),
  markers: new Map(),
  watchers: new Map(),
  watching: new WeakMap(),
  challenges: new WeakMap(),
  limits: new Map(),

  library() {
    const self = domain.accounts;
    self.list ??= lib.shared.load('account-list.js');
    return self.list;
  },

  coded(error) {
    const code = error?.code;
    const isKnown = typeof code === 'string' && code in domain.accounts.errors;
    if (!isKnown) return lib.shared.recover(error, 'account/invalid');
    return error instanceof DomainError ? error : fail(code);
  },

  // A ledger: no entry of an account list is ever erased
  logOf(userId) {
    return db.globalstorage.storage.entryLog(LEDGER, scopeOf(userId));
  },

  serial(userId, task) {
    return domain.chats.serial(scopeOf(userId), task);
  },

  // The record is the state of the list; the node is its only writer, so
  // records of accounts in use stay in memory
  async recordOf(userId) {
    const self = domain.accounts;
    const known = self.records.get(userId);
    if (known !== undefined) return known;
    const { products } = db.globalstorage;
    const found = await products.read(userId, { entity: ENTITY, scope: SCOPE });
    const record = await self.catchUp(userId, found?.data ?? null);
    if (record !== null) self.keep(record);
    return record;
  },

  // Events stored before a crash took the record with them: the record
  // follows the list
  async catchUp(userId, record) {
    const self = domain.accounts;
    const log = self.logOf(userId);
    const head = await log.head();
    let next = record;
    while ((next?.seq ?? 0) < head.seq) {
      const after = next?.seq ?? 0;
      const page = await log.read({ after, limit: MAX_READ });
      const texts = page.entries.map((entry) => entry.content.op);
      const periods = page.entries.map((entry) => entry.period);
      const { state } = await self.replay(next, texts, periods);
      next = { ...state, pace: next?.pace ?? self.founding(periods[0]) };
    }
    if (next !== record) await self.save(next);
    return next;
  },

  founding(period) {
    const day = Math.floor(period / DAY_MS);
    return { stock: config.accounts.stock, at: period, day, recovers: 0 };
  },

  keep(record) {
    const { records } = domain.accounts;
    records.delete(record.userId);
    records.set(record.userId, record);
    if (records.size <= config.auth.users) return;
    records.delete(records.keys().next().value);
  },

  async save(record) {
    const { products } = db.globalstorage;
    await products.set(ENTITY, SCOPE, record.userId, record, LOCAL);
    domain.accounts.keep(record);
  },

  // Events checked one after the other from `record`; `periods` gives the
  // period of each, the same for all while they are not stored yet
  async replay(record, texts, periods) {
    const { startState, applyEvent } = domain.accounts.library();
    let state = record === null ? null : stateOf(record);
    const ids = [];
    for (let i = 0; i < texts.length; i++) {
      const period = periods[i] ?? periods[0];
      const next =
        state === null
          ? await startState(texts[i], period)
          : await applyEvent(state, texts[i], period);
      state = next.state;
      ids.push(next.eventId);
    }
    return { state, ids };
  },

  async at(userId, seq, foreign) {
    const self = domain.accounts;
    const list = foreign ? self.foreign.get(userId) : null;
    if (foreign && (!list || list.fork)) return null;
    const record = foreign ? list.state : await self.recordOf(userId);
    if (!record || seq === undefined || seq === record.seq) return record;
    if (seq > record.seq) return null;
    if (foreign) return self.foreignAt(userId, list, seq);
    const log = self.logOf(userId);
    let state = null;
    while ((state?.seq ?? 0) < seq) {
      const after = state?.seq ?? 0;
      const limit = Math.min(MAX_READ, seq - after);
      const { entries } = await log.read({ after, limit });
      if (!entries.length) return null;
      const texts = entries.map((item) => item.content.op);
      const periods = entries.map((item) => item.period);
      state = (await self.replay(state, texts, periods)).state;
    }
    return state;
  },

  // A foreign list keeps its state at the end; an earlier state is
  // replayed once from the stored events and kept for a while
  async foreignAt(userId, list, seq) {
    list.views ??= new Map();
    const known = list.views.get(seq);
    if (known) return known;
    const events = await domain.accounts.foreignEvents(userId, 1, seq);
    const texts = events.map((entry) => entry.text);
    const periods = events.map((entry) => entry.period);
    const state = await domain.accounts.library().replay(texts, periods);
    const { views } = list;
    views.set(seq, state);
    if (views.size > VIEWS) views.delete(views.keys().next().value);
    return state;
  },

  // Events of a foreign list from `from` to `to`, kept in pages of 16
  async foreignEvents(userId, from, to) {
    const { products } = db.globalstorage;
    const options = { entity: ENTITY, scope: FOREIGN_EVENTS };
    const events = [];
    const first = Math.floor((from - 1) / FOREIGN_PAGE);
    const last = Math.floor((to - 1) / FOREIGN_PAGE);
    for (let index = first; index <= last; index++) {
      const page = await products.read(`${userId}:${index}`, options);
      for (const event of page?.data?.events ?? []) {
        if (event.seq >= from && event.seq <= to) events.push(event);
      }
    }
    return events;
  },

  // Only the pages the new events go to are written
  async storeForeign(userId, events, signal) {
    const { products } = db.globalstorage;
    const options = { entity: ENTITY, scope: FOREIGN_EVENTS };
    const pages = new Map();
    for (const event of events) {
      const index = Math.floor((event.seq - 1) / FOREIGN_PAGE);
      const page = pages.get(index) ?? [];
      pages.set(index, page);
      page.push(event);
    }
    for (const [index, added] of pages) {
      const id = `${userId}:${index}`;
      const isFirst = added[0].seq % FOREIGN_PAGE === 1;
      const page = isFirst ? null : await products.read(id, options);
      const kept = (page?.data?.events ?? []).filter(
        (event) => event.seq < added[0].seq,
      );
      const data = { events: kept.concat(added) };
      await products.set(ENTITY, FOREIGN_EVENTS, id, data, {
        ...LOCAL,
        signal,
      });
    }
  },

  async loadForeign() {
    const self = domain.accounts;
    const { products } = db.globalstorage;
    for await (const { id, data } of products.scan(ENTITY, FOREIGN)) {
      if (!Number.isSafeInteger(data.length)) {
        await self.dropForeign(id);
        continue;
      }
      if (data.state.userId !== id) throw fail('account/user');
      self.foreign.set(id, { ...data, views: new Map() });
    }
  },

  // The record goes first: pages left by a crash are never read again
  async dropForeign(userId) {
    const self = domain.accounts;
    const length = self.foreign.get(userId)?.length ?? 0;
    const { storage, productId } = db.globalstorage;
    const key = productId(ENTITY, FOREIGN, userId);
    await storage.evict(key, { entity: ENTITY, scope: FOREIGN });
    self.foreign.delete(userId);
    const options = { entity: ENTITY, scope: FOREIGN_EVENTS };
    for (let index = 0; index * FOREIGN_PAGE < length; index++) {
      const page = productId(ENTITY, FOREIGN_EVENTS, `${userId}:${index}`);
      await storage.evict(page, options);
    }
  },

  // Foreign lists a pair uses, and those a live invitation holds
  usedLists() {
    const { invitations, table } = domain.conversation;
    const paired = new Set();
    for (const entry of table.values()) {
      if (entry.foreign) paired.add(entry.foreign);
    }
    const held = new Set();
    const now = Date.now();
    for (const item of invitations.values()) {
      const isLive = item.holder && !item.spent && item.expires > now;
      if (isLive) held.add(item.holder);
    }
    return { paired, held };
  },

  // Lists without a pair leave with the invitation that holds them
  async forgetUnused(only = null) {
    const self = domain.accounts;
    const { paired, held } = self.usedLists();
    const ids = only === null ? [...self.foreign.keys()] : [only];
    for (const id of ids) {
      if (!self.foreign.has(id) || paired.has(id) || held.has(id)) continue;
      await self.dropForeign(id);
    }
  },

  waiting() {
    const { paired } = domain.accounts.usedLists();
    let count = 0;
    for (const id of domain.accounts.foreign.keys()) {
      if (!paired.has(id)) count++;
    }
    return count;
  },

  // A list that showed a fork starts again from an invitation made after
  async extend(userId, after, texts, hash, lease) {
    const self = domain.accounts;
    const talks = domain.conversation;
    const unavailable = () => fail('guest/unavailable');
    const found = self.foreign.get(userId) ?? null;
    const invitation = hash === null ? null : talks.invitations.get(hash);
    const renewed =
      found?.fork === true &&
      after === 0 &&
      (invitation?.created ?? 0) > (found.forked ?? 0);
    if (found?.fork && !renewed) throw unavailable();
    const known = renewed ? null : found;
    const length = known?.length ?? 0;
    if (after > length) throw unavailable();
    const { eventIdOf, readEvent } = self.library();
    const overlap = Math.min(texts.length, length - after);
    const stored =
      overlap > 0
        ? await self.foreignEvents(userId, after + 1, after + overlap)
        : [];
    let skip = 0;
    while (skip < overlap) {
      const id = await eventIdOf(texts[skip]);
      if (stored[skip]?.hash !== id) break;
      skip++;
    }
    const start = after + skip;
    if (skip < overlap) {
      const prev = skip > 0 ? stored[skip - 1].hash : null;
      return self.forked(userId, known, texts[skip], start, prev, lease);
    }
    const rest = texts.slice(skip);
    const holds = invitation !== null && invitation?.holder !== userId;
    if (rest.length === 0 && !holds) return true;
    if (found === null && self.waiting() >= config.guests.waiting) {
      throw unavailable();
    }
    const { storage, products } = db.globalstorage;
    const period = storage.periods.period();
    const actions = [];
    for (let i = 0; i < rest.length; i++) {
      if (start + i < config.accounts.events) continue;
      actions.push((await readEvent(rest[i])).record.action);
    }
    const pace = paceOf(known?.pace ?? self.founding(period), actions, period);
    if (pace.recovers > RECOVERS || pace.stock < 0) throw unavailable();
    const checked = await self.replay(known?.state ?? null, rest, [period]);
    if (checked.state?.userId !== userId) throw fail('account/user');
    lease.check();
    const next = rest.map((text, i) => ({
      text,
      period,
      seq: start + i + 1,
      hash: checked.ids[i],
    }));
    const data = {
      state: checked.state,
      pace,
      length: start + rest.length,
      last: next.at(-1) ?? known.last,
      fork: false,
      forked: 0,
    };
    let previous = null;
    await talks.commit(lease, async (signal) => {
      if (renewed) await self.dropForeign(userId);
      if (next.length > 0) {
        await self.storeForeign(userId, next, signal);
        await products.set(ENTITY, FOREIGN, userId, data, {
          ...LOCAL,
          signal,
        });
      }
      if (holds) previous = await talks.hold(hash, userId, signal);
    });
    const views = known?.views ?? new Map();
    if (next.length > 0) self.foreign.set(userId, { ...data, views });
    if (previous !== null && previous !== userId) {
      await self.forgetUnused(previous);
    }
    domain.guests.revalidate();
    lease.check();
    self.notifyForeign(self.foreign.get(userId).state);
    return true;
  },

  // Another event under a kept position proves a fork only when a key the
  // list holds now signed it; anything else is refused and changes nothing
  async forked(userId, known, text, start, prev, lease) {
    const self = domain.accounts;
    const unavailable = () => fail('guest/unavailable');
    if (start === 0) throw unavailable();
    const [before] = prev ? [] : await self.foreignEvents(userId, start, start);
    const hash = prev ?? before?.hash;
    const { verifyIssuer } = self.library();
    const proved = await verifyIssuer(known.state, text, hash).then(
      () => true,
      () => false,
    );
    if (!proved) throw unavailable();
    const { products } = db.globalstorage;
    const data = { ...known, fork: true, forked: Date.now() };
    delete data.views;
    lease.check();
    await domain.conversation.commit(lease, (signal) =>
      products.set(ENTITY, FOREIGN, userId, data, { ...LOCAL, signal }),
    );
    self.foreign.set(userId, { ...data, views: new Map() });
    domain.guests.revalidate();
    self.notifyForeign(data.state);
    throw fail('account/fork');
  },

  foreignOf(principal, userId) {
    if (!domain.admission.permits(principal, 'read')) return null;
    const { conversationIdOf } = domain.conversation.lib().ids;
    if (principal.userId === userId) return null;
    const id = conversationIdOf(principal.userId, userId);
    const entry = domain.conversation.table.get(id);
    if (
      entry?.foreign !== userId ||
      (!entry.accept && !entry.previous?.accept && entry.to === userId)
    ) {
      return null;
    }
    return domain.accounts.foreign.get(userId) ?? null;
  },

  notifyForeign(state) {
    const self = domain.accounts;
    const { userId } = state;
    for (const client of self.watchers.get(userId) ?? []) {
      if (!self.foreignOf(domain.auth.principal(client), userId)) continue;
      try {
        client.emit('account/head', self.headOf(state));
      } catch {
        self.release(client);
      }
    }
  },

  // Founding events of an account that waits for admission: checked in
  // memory, stored only when it is accepted
  async check(texts) {
    try {
      return await domain.accounts.library().replay(texts);
    } catch (error) {
      return domain.accounts.coded(error);
    }
  },

  async found(userId, texts) {
    const self = domain.accounts;
    return self.serial(userId, async () => {
      const known = await self.recordOf(userId);
      if (known === null) await self.write(userId, null, texts);
      return true;
    });
  },

  // Checked first, stored, then checked again with the periods the
  // storage gave when a period ended meanwhile. A new number leaves a
  // marker before the event and walks the lists of the account after it
  async write(userId, record, texts) {
    const self = domain.accounts;
    const period = db.globalstorage.storage.periods.period();
    const pace = await self.paced(record, texts, period);
    const checked = await self.replay(record, texts, [period]);
    if (checked.state.userId !== userId) throw fail('account/user');
    const { number } = checked.state;
    const isRaise = record !== null && number !== record.number;
    const marker = isRaise ? await self.mark(userId, number) : null;
    const items = texts.map((text, i) => ({
      operation: checked.ids[i],
      content: { op: text },
    }));
    const log = self.logOf(userId);
    const head = await log.head();
    const written = log.append(items, { head });
    const { entries } = await written.catch(async (error) => {
      if (marker !== null) await self.unmark(marker);
      throw error;
    });
    const periods = entries.map((entry) => entry.period);
    const isSame = periods.every((value) => value === period);
    const stored = isSame ? checked : await self.replay(record, texts, periods);
    const next = { ...stored.state, pace };
    await self.save(next);
    self.changed(record, next);
    if (marker !== null) self.walk(marker);
    return next;
  },

  async mark(userId, number) {
    const { products } = db.globalstorage;
    const marker = { userId, number, at: Date.now(), after: '' };
    await products.set(MARKER, SCOPE, userId, marker, LOCAL);
    domain.accounts.markers.set(userId, marker);
    return marker;
  },

  // Markers left by a crash: walked when their event is in the list,
  // dropped when it never got there
  async begin() {
    const self = domain.accounts;
    const { products } = db.globalstorage;
    for await (const item of products.scan(MARKER, SCOPE)) {
      const marker = item.data;
      self.markers.set(marker.userId, marker);
      const record = await self.recordOf(marker.userId);
      const isIn = (record?.number ?? -1) >= marker.number;
      if (isIn) self.walk(marker);
      else await self.unmark(marker);
    }
  },

  walk(marker) {
    domain.accounts.walking(marker).catch((error) => console.error(error));
  },

  // Member records of the account, every kind of list, a page at a time:
  // a key stored before the marker goes stale in the chat's queue
  async walking(marker) {
    const self = domain.accounts;
    const { storage, products, productRecord } = db.globalstorage;
    const { userId } = marker;
    for (;;) {
      const low = `${userId} ${marker.after}`;
      const where = { account: { gt: low, lt: `${userId}!` } };
      const query = { entity: 'chat-member', where, sort: 'account' };
      const { items } = await storage.query({ ...query, limit: WALK_PAGE });
      for (const item of items) {
        const { scope } = productRecord(item);
        await domain.chats.serial(scope, () =>
          domain.chats.staleBefore(scope, marker.at),
        );
        marker.after = scope;
      }
      if (items.length < WALK_PAGE) break;
      if (self.markers.get(userId) !== marker) return;
      await products.set(MARKER, SCOPE, userId, marker, LOCAL);
    }
    await self.unmark(marker);
  },

  async unmark(marker) {
    const { markers } = domain.accounts;
    if (markers.get(marker.userId) !== marker) return;
    markers.delete(marker.userId);
    const { storage, productId } = db.globalstorage;
    const recordId = productId(MARKER, SCOPE, marker.userId);
    await storage.evict(recordId, { entity: MARKER, scope: SCOPE });
  },

  async paced(record, texts, period) {
    if (record === null) return domain.accounts.founding(period);
    const { readEvent } = domain.accounts.library();
    const read = await Promise.all(texts.map((text) => readEvent(text)));
    const actions = read.map((item) => item.record.action);
    const pace = paceOf(record.pace, actions, period);
    if (pace.recovers > RECOVERS) {
      const next = new Date((pace.day + 1) * DAY_MS);
      throw fail('account/rate', next.toISOString());
    }
    if (pace.stock >= 0) return pace;
    const next = new Date(pace.at + DAY_MS * -pace.stock);
    throw fail('account/rate', next.toISOString());
  },

  async append(client, args) {
    const self = domain.accounts;
    try {
      const { userId, events } = args ?? {};
      const { EVENT_MAX_BYTES } = self.library();
      const isEvent = (text) =>
        typeof text === 'string' && text.length <= EVENT_MAX_BYTES;
      const isList =
        Array.isArray(events) &&
        events.length > 0 &&
        events.length <= MAX_APPEND &&
        events.every(isEvent);
      if (!isUserId(userId) || !isList) return fail('account/invalid');
      const principal = domain.auth.principal(client);
      const isOwn = principal?.userId === userId;
      const isRecover = isOwn ? false : await self.recovers(events[0]);
      if (!isOwn && !isRecover) return fail('auth/required');
      if (!domain.admission.serves({ userId })) {
        return fail('admission/required');
      }
      const limited = self.limit(client, events.length);
      if (limited) return limited;
      return await self.serial(userId, async () => {
        const record = await self.recordOf(userId);
        if (record === null) return fail('account/missing');
        const state = await self.write(userId, record, events);
        return { head: state.head };
      });
    } catch (error) {
      return self.coded(error);
    }
  },

  // A recovery comes from a device the list does not know yet: the
  // recovery key signs it, so no session is needed
  async recovers(text) {
    try {
      const { record } = await domain.accounts.library().readEvent(text);
      return record.action === 'recover';
    } catch {
      return false;
    }
  },

  limit(client, count) {
    try {
      lib.limiter.touch(domain.accounts.limits, `${client.source ?? ''}`, {
        now: Date.now(),
        window: config.chats.window,
        rate: config.accounts.rate,
        count,
        code: 'account/rate',
      });
      return null;
    } catch (error) {
      return error;
    }
  },

  // Own account, a direct chat with it, a list both are members of, or an
  // author of a list the principal reads
  async relates(principal, userId, scope) {
    if (principal === null) return false;
    if (principal.userId === userId) return true;
    const talks = domain.conversation;
    await talks.load();
    const { conversationIdOf } = domain.chats.library().ids;
    const direct = conversationIdOf(principal.userId, userId);
    const talk = talks.table.get(direct);
    const isAsked = talk?.to === principal.userId;
    if (talks.established(direct) || isAsked) return true;
    if (typeof scope !== 'string' || domain.chats.chatOf(scope) === null) {
      return false;
    }
    const pair = [principal.userId, userId];
    const members = pair.map((id) => domain.chats.memberOf(scope, id));
    const [own, other] = await Promise.all(members);
    if (own !== null && other !== null) return true;
    return domain.chats.authored(principal, scope, userId);
  },

  // A present device of the list reads it while signed in as another
  // account: its id is the hash of the key the session proved
  lists(record, principal) {
    const { deviceId } = principal;
    const isPresent = (device) =>
      device.deviceId === deviceId && device.removed === 0;
    return record.devices.some(isPresent);
  },

  async read(client, args) {
    const self = domain.accounts;
    try {
      const { userId, after = 0, limit = MAX_READ, scope } = args ?? {};
      const isLimit = Number.isSafeInteger(limit) && limit > 0;
      const isArgs = isUserId(userId) && isPosition(after);
      if (!isArgs || !isLimit || limit > MAX_READ) {
        return fail('account/invalid');
      }
      const principal = domain.auth.principal(client);
      if (principal === null) return fail('auth/required');
      await domain.conversation.load();
      if (!domain.auth.isSignedIn(client, principal)) {
        return fail('auth/required');
      }
      const list = self.foreignOf(principal, userId);
      if (list) {
        if (list.fork) return fail('account/fork');
        const to = Math.min(list.length, after + limit);
        const events =
          after < to ? await self.foreignEvents(userId, after + 1, to) : [];
        const { seq, hash, period } = list.last;
        return { record: list.state, events, head: { seq, hash, period } };
      }
      const may = await self.relates(principal, userId, scope);
      const record = await self.recordOf(userId);
      if (record === null) return fail('account/missing');
      const isListed = self.lists(record, principal);
      if (!may && !isListed) return fail('account/missing');
      return await self.page(record, after, limit);
    } catch (error) {
      return lib.shared.recover(error, 'account/invalid');
    }
  },

  async page(record, after, limit) {
    const page = await domain.accounts.logOf(record.userId).read({
      after,
      limit,
    });
    const events = page.entries.map((entry) => ({
      seq: entry.seq,
      period: entry.period,
      hash: entry.hash,
      text: entry.content?.op ?? '',
    }));
    return { record: stateOf(record), events, head: page.head };
  },

  // A device that holds only a recovery code reads the newest list: the
  // node names a challenge, the code signs it with the node's audience
  async challenge(client, args) {
    const self = domain.accounts;
    try {
      const { userId, origin } = args ?? {};
      const isOrigin = typeof origin === 'string' && origin.length > 0;
      if (!isUserId(userId) || !isOrigin || origin.length > ORIGIN_MAX) {
        return fail('account/invalid');
      }
      const { origins } = config.auth;
      if (origins.length > 0 && !origins.includes(origin)) {
        return fail('auth/origin');
      }
      const limited = self.limit(client, 1);
      if (limited) return limited;
      const { auth } = domain.auth.library();
      const audience = await auth.originAudience(origin);
      const challenge = node.crypto.randomBytes(16).toString('base64url');
      const expires = Date.now() + CHALLENGE_MS;
      self.challenges.set(client, { userId, challenge, audience, expires });
      return { challenge, audience, expires };
    } catch (error) {
      return lib.shared.recover(error, 'account/invalid');
    }
  },

  // Every refusal looks the same: no account, another challenge, a late
  // one, a wrong signature or a replaced code
  async recoverRead(client, args) {
    const self = domain.accounts;
    try {
      const { userId, challenge, sig } = args ?? {};
      const { after = 0, limit = MAX_READ } = args ?? {};
      const isLimit = Number.isSafeInteger(limit) && limit > 0;
      const isProof =
        typeof challenge === 'string' &&
        CHALLENGE.test(challenge) &&
        typeof sig === 'string' &&
        SIG.test(sig);
      const isArgs = isUserId(userId) && isPosition(after) && isProof;
      if (!isArgs || !isLimit || limit > MAX_READ) {
        return fail('account/invalid');
      }
      const limited = self.limit(client, 1);
      if (limited) return limited;
      const held = self.challenges.get(client);
      const isHeld =
        held?.userId === userId &&
        held.challenge === challenge &&
        held.expires > Date.now();
      const record = isHeld ? await self.recordOf(userId) : null;
      const isSigned =
        record === null ? false : await self.signs(record, held, sig);
      if (!isSigned) return fail('account/denied');
      return await self.page(record, after, limit);
    } catch (error) {
      return lib.shared.recover(error, 'account/invalid');
    }
  },

  // The body is made by the shared module: its checks take only objects
  // of its own realm
  signs(record, held, sig) {
    const { suite } = domain.auth.library();
    const { parseCanonical, unb64u } = lib.shared.load('canonical.js');
    const { userId, challenge, audience } = held;
    const text = JSON.stringify({ audience, challenge, userId });
    const body = parseCanonical(text);
    const key = unb64u(record.recovery.sign, 32);
    const bytes = unb64u(sig, 64);
    return suite
      .verify(key, 'account-read', body, bytes, ORIGIN_MAX)
      .catch(() => false);
  },

  async subscribe(client, args) {
    const self = domain.accounts;
    const { userId, scope } = args ?? {};
    if (!isUserId(userId)) return fail('account/invalid');
    const principal = domain.auth.principal(client);
    if (principal === null) return fail('auth/required');
    await domain.conversation.load();
    const list = self.foreignOf(principal, userId);
    if (list?.fork) return fail('account/fork');
    let record = list?.state ?? null;
    if (!list) {
      const may = await self.relates(principal, userId, scope);
      if (may) record = await self.recordOf(userId);
    }
    if (record === null) return fail('account/missing');
    const current = domain.auth.principal(client);
    if (current?.sessionId !== principal.sessionId) {
      return fail('auth/required');
    }
    const watchers = self.watchers.get(userId) ?? new Set();
    const isFull = watchers.size >= config.accounts.watchers;
    const own = self.watching.get(client) ?? new Set();
    if (isFull || own.size >= config.accounts.watched) {
      return fail('account/rate');
    }
    self.watchers.set(userId, watchers.add(client));
    self.watching.set(client, own.add(userId));
    domain.auth.watch(client);
    return self.headOf(record);
  },

  headOf(record) {
    const { userId, seq, head, number } = record;
    return { userId, seq, head, number };
  },

  release(client) {
    const self = domain.accounts;
    for (const userId of self.watching.get(client) ?? []) {
      const watchers = self.watchers.get(userId);
      watchers?.delete(client);
      if (watchers?.size === 0) self.watchers.delete(userId);
    }
    self.watching.delete(client);
  },

  // Watchers hear the new head; sessions of removed devices end
  changed(before, after) {
    domain.conversation.recheck?.();
    const self = domain.accounts;
    const data = self.headOf(after);
    for (const client of self.watchers.get(after.userId) ?? []) {
      try {
        client.emit('account/head', data);
      } catch {
        self.release(client);
      }
    }
    const isRemoved = (device) => device.removed !== 0;
    const isRemoval = before !== null && after.devices.some(isRemoved);
    if (isRemoval || before?.admin !== after.admin) {
      domain.auth.revalidate(after);
    }
    domain.periods.adminChanged(after);
  },
});
