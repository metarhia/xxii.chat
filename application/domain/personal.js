const PERSONAL = /^personal:([0-9a-f]{64})$/;
const NAME = /^[\w-]{43}$/;
const NAMES = 'personal-name';
const DEAD = 'personal-dead';
const SWEEP = 'personal-sweep';
const LOCAL = { sync: 'local' };
const INDEX_PAGE = 256;
const READ_NAMES = 64;
const SWEEP_PAGE = 64;
const SWEEP_ROUNDS = 64;
const HOUR_MS = 3600000;

const { fail } = lib.shared;

const isFailure = (value) => value instanceof DomainError;
const isName = (value) => typeof value === 'string' && NAME.test(value);

// The personal list of an account: entries `set`, `remove` and
// `checkpoint` in the chat log of `personal:<userId>`. The node keeps the
// index of living `set` entries by name and erases the text of entries
// that are no longer living once a later checkpoint holds them
({
  errors: {
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'admission/required': 'This node does not serve this account',
    'chats/forbidden': 'Not a chat of this account',
    'chats/invalid': 'Invalid request',
    'chats/size': 'Too many texts or ids',
    'chats/rate': 'Too many requests',
  },

  modules: null,

  library() {
    domain.personal.modules ??= {
      list: lib.shared.load('personal-list.js'),
    };
    return domain.personal.modules;
  },

  chatOf(text) {
    const found = typeof text === 'string' ? PERSONAL.exec(text) : null;
    if (found === null) return null;
    return { scope: text, kind: 'personal', mode: 'closed', id: found[1] };
  },

  readEntry(text) {
    return domain.personal.library().list.readPersonalEntry(text);
  },

  readStored(entry) {
    const { seq, period, operation } = entry;
    if (entry.erased) return { seq, period, operation, entry: null };
    const parsed = domain.personal.readEntry(entry.content.op);
    const isSame = parsed.header.opId === operation;
    return { seq, period, operation, entry: isSame ? parsed : null };
  },

  verify(parsed, account) {
    const { verifyPersonalEntry } = domain.personal.library().list;
    return verifyPersonalEntry(parsed, account);
  },

  // PD1: the newest number, and `prev` at the living `set` of the name; a
  // checkpoint at the head it was taken at
  async rule(ctx, item) {
    const self = domain.personal;
    const { header } = item.parsed;
    const account = await domain.accounts.recordOf(header.userId);
    if (header.number !== account.number) return 'entry/key';
    if (header.blobs.length > 0) {
      const staged = await domain.blobs.staged(ctx.chat.scope, header);
      if (!staged) return 'entry/blobs';
    }
    if (header.type === 'checkpoint') {
      return header.prev === ctx.next - 1 ? '' : 'entry/prior';
    }
    const slot = await self.nameFor(ctx, header.name);
    const living = slot.data?.seq ?? 0;
    return header.prev === living ? '' : 'entry/prior';
  },

  stateOf(ctx) {
    ctx.personal ??= { names: new Map(), dead: new Set(), sweep: null };
    return ctx.personal;
  },

  async nameFor(ctx, name) {
    const { names } = domain.personal.stateOf(ctx);
    let slot = names.get(name);
    if (slot === undefined) {
      const { products } = db.globalstorage;
      const options = { entity: NAMES, scope: ctx.chat.scope };
      const record = await products.read(name, options);
      slot = { data: record?.data ?? null, changed: false };
      names.set(name, slot);
    }
    return slot;
  },

  async sweepFor(ctx) {
    const state = domain.personal.stateOf(ctx);
    if (state.sweep === null) {
      const data = await domain.personal.sweepOf(ctx.chat.scope);
      state.sweep = { data, changed: false };
    }
    return state.sweep;
  },

  async sweepOf(scope) {
    const { products } = db.globalstorage;
    const record = await products.read(scope, { entity: SWEEP, scope });
    return record?.data ?? { chat: scope, checkpoint: 0, due: 0 };
  },

  // Idempotent: `prev` names the entry a write replaces, so a replay
  // after a crash gives the same index and the same dead entries
  async effect(ctx, parsed, seq) {
    const self = domain.personal;
    const { header } = parsed;
    const state = self.stateOf(ctx);
    const sweep = await self.sweepFor(ctx);
    if (header.type === 'checkpoint') {
      if (sweep.data.checkpoint >= seq) return;
      if (sweep.data.checkpoint > 0) state.dead.add(sweep.data.checkpoint);
      sweep.data = { ...sweep.data, checkpoint: seq, due: Date.now() };
      sweep.changed = true;
      return;
    }
    if (header.prev > 0) state.dead.add(header.prev);
    if (header.type === 'remove') state.dead.add(seq);
    const slot = await self.nameFor(ctx, header.name);
    const isNewer = (slot.data?.seq ?? 0) < seq;
    if (!isNewer) return;
    const isSet = header.type === 'set';
    slot.data = isSet ? { name: header.name, seq } : null;
    slot.changed = true;
  },

  // Dead entries first, then the index, then the sweep: a crash between
  // them replays the same effects
  async commit(ctx) {
    const self = domain.personal;
    const state = ctx.personal;
    if (!state) return;
    const scope = ctx.chat.scope;
    const { products } = db.globalstorage;
    const dead = new Map();
    for (const seq of state.dead) dead.set(String(seq), { seq });
    await domain.chats.setAll(DEAD, scope, dead);
    const names = new Map();
    for (const [name, slot] of state.names) {
      if (!slot.changed) continue;
      if (slot.data === null) await domain.chats.drop(NAMES, scope, name);
      else names.set(name, slot.data);
    }
    await domain.chats.setAll(NAMES, scope, names);
    const sweep = await self.sweepFor(ctx);
    const { checkpoint, due } = sweep.data;
    const isBehind = [...state.dead].some((seq) => seq < checkpoint);
    if (isBehind && due === 0) {
      sweep.data = { ...sweep.data, due: Date.now() };
      sweep.changed = true;
    }
    if (!sweep.changed) return;
    await products.set(SWEEP, scope, scope, sweep.data, LOCAL);
  },

  // Reading

  async opening(client, args) {
    const found = await domain.auth.current(client);
    if (isFailure(found)) return found;
    const chat = `personal:${found.principal.userId}`;
    return domain.chats.opening(client, { ...args, chat }, 'read');
  },

  // The index by name with the head it was taken at, in the list's queue
  async index(client, args) {
    const self = domain.personal;
    try {
      const { after = '', limit = INDEX_PAGE } = args ?? {};
      const isAfter = after === '' || isName(after);
      const isLimit = Number.isSafeInteger(limit) && limit > 0;
      if (!isAfter || !isLimit || limit > INDEX_PAGE) {
        return fail('chats/invalid');
      }
      const open = await self.opening(client, args);
      if (isFailure(open)) return open;
      const { chat, log } = open;
      const { scope } = chat;
      return await domain.chats.serial(scope, async () => {
        await domain.chats.settle(chat, log);
        const { storage, productRecord } = db.globalstorage;
        const where = { name: { gt: after } };
        const query = { entity: NAMES, scope, where, sort: 'name', limit };
        const { items } = await storage.query(query);
        const names = items.map((item) => {
          const { name, seq } = productRecord(item).data;
          return [name, seq];
        });
        const { view } = await domain.chats.newest(chat, log);
        const { checkpoint } = await self.sweepOf(scope);
        const next = names.length === limit ? names.at(-1)[0] : null;
        return { names, head: view, checkpoint, next };
      });
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // The living entries of names, each with its skip path from the head
  async read(client, args) {
    const self = domain.personal;
    try {
      const { names } = args ?? {};
      const isNames = Array.isArray(names) && names.length > 0;
      if (!isNames || !names.every(isName)) return fail('chats/invalid');
      if (names.length > READ_NAMES) return fail('chats/size');
      const open = await self.opening(client, args);
      if (isFailure(open)) return open;
      const { chat, log } = open;
      await domain.chats.ensure(chat, log);
      const { products } = db.globalstorage;
      const options = { entity: NAMES, scope: chat.scope };
      const seqs = [];
      for (const name of new Set(names)) {
        const record = await products.read(name, options);
        if (record !== null) seqs.push(record.data.seq);
      }
      const { head, view } = await domain.chats.newest(chat, log);
      const empty = JSON.stringify({ entries: [], head: view });
      const budget = config.chats.pageBytes - Buffer.byteLength(empty);
      const paths = await domain.chats.withPaths(log, head, seqs, budget);
      const entries = [...paths.found.values()].sort((a, b) => a.seq - b.seq);
      return { entries, head: view };
    } catch (error) {
      return lib.shared.recover(error, 'chats/invalid');
    }
  },

  // Sweep: the text of dead entries before the newest checkpoint goes
  // after its hour, then the refs of its files

  async sweep(now) {
    const self = domain.personal;
    const { storage, productRecord } = db.globalstorage;
    const where = { due: { gt: 0, lte: now } };
    const query = { entity: SWEEP, where, sort: 'due', limit: SWEEP_PAGE };
    const { items } = await storage.query(query);
    for (const item of items) {
      const { chat: scope } = productRecord(item).data;
      await domain.chats.serial(scope, () => self.erase(scope, now));
    }
  },

  // A marked entry waits for the node to erase it: the sweep comes back in
  // an hour for it and for what did not fit
  async erase(scope, now) {
    const self = domain.personal;
    const { storage, productRecord, products } = db.globalstorage;
    const sweep = await self.sweepOf(scope);
    const { checkpoint } = sweep;
    const log = domain.chats.logOf(scope);
    let after = 0;
    let isLeft = false;
    let isFull = false;
    for (let round = 0; round < SWEEP_ROUNDS; round++) {
      const where = { seq: { gt: after, lt: checkpoint } };
      const limit = SWEEP_PAGE;
      const query = { entity: DEAD, scope, where, sort: 'seq', limit };
      const { items } = await storage.query(query);
      for (const item of items) {
        const { seq } = productRecord(item).data;
        const done = await self.eraseOne(log, scope, seq, checkpoint);
        if (!done) isLeft = true;
        after = seq;
      }
      isFull = items.length === limit;
      if (!isFull) break;
    }
    const due = isLeft || isFull ? now + HOUR_MS : 0;
    await products.set(SWEEP, scope, scope, { ...sweep, due }, LOCAL);
  },

  // False until the node erased the entry
  async eraseOne(log, scope, seq, mark) {
    const page = await log.read({ after: seq - 1, limit: 1 });
    const entry = page.entries[0];
    if (entry && !entry.erased) {
      const result = await log.erase(seq, { mark });
      if (result !== 'erased') return false;
    }
    let isLeft = entry !== undefined;
    while (isLeft) {
      isLeft = await domain.blobs.dropPage(scope, entry.operation);
    }
    if (entry) {
      const userId = scope.slice('personal:'.length);
      await domain.links.forget(userId, entry.operation);
    }
    await domain.chats.drop(DEAD, scope, String(seq));
    return true;
  },
});
