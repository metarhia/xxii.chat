const SCOPE = 'local:periods';
const CONFIRMATIONS = 'period-confirmation';
const CHECK = 'period-check';
const DAMAGE = 'damage';
const STOPPED = 'stopped';
const DAMAGE_KEPT = 100;
const LOCAL = { sync: 'local' };
const RATE_KEYS = 4096;
const CLOCK_MS = 60000;
const WAITING = ['ENOTFOUND', 'EBUSY'];
const REFUSALS = new Map([
  ['ENOTFOUND', 'periods/unknown'],
  ['EUNTRUSTED', 'periods/untrusted'],
  ['ECONFLICT', 'periods/conflict'],
  ['ECLOCK', 'periods/clock'],
  ['EINVALID', 'periods/admin'],
]);

const fail = (code) => new DomainError(code);
const isFailure = (value) => value instanceof DomainError;
const isSeq = (value) => Number.isSafeInteger(value) && value > 0;
const isTime = (value) => Number.isSafeInteger(value) && value >= 0;

const emit = (client, name, data) => {
  try {
    client.emit(name, data);
  } catch {
    return false;
  }
  return true;
};

const BLANK_PROBLEM = {
  period: -1,
  entity: '',
  scope: '',
  seq: 0,
  id: '',
  reason: '',
};

const blankRun = (started) => ({
  started,
  finished: 0,
  steps: 0,
  valid: false,
  count: 0,
  problems: [],
  error: '',
});

({
  errors: {
    'auth/required': 'Authentication is required',
    'periods/open': 'No closed period covers this entry yet',
    'periods/rate': 'Too many requests',
    'periods/invalid': 'Invalid request',
    'periods/forbidden': 'Administrators only',
    'periods/disabled': 'This node keeps no period hashes',
    'periods/damaged': 'Stored hashes or entries of this node are damaged',
    'periods/unknown': 'No such record or key version',
    'periods/untrusted': 'The administrator key does not verify it',
    'periods/conflict': 'It names a record this node does not hold',
    'periods/clock': 'The time does not fit the clock of this node',
    'periods/admin': 'The node knows no administrator device',
  },

  rates: new Map(),
  listeners: new Set(),
  admins: new Map(),
  timer: null,
  stopped: true,
  aborter: null,

  chain() {
    return db.globalstorage.storage?.periods ?? null;
  },

  limit(userId) {
    const { rates } = domain.periods;
    const { rate, window } = config.periods;
    const now = Date.now();
    if (rates.size > RATE_KEYS) {
      for (const [key, entry] of rates) {
        if (now - entry.start >= window) rates.delete(key);
      }
    }
    const options = { now, window, rate, count: 1, code: 'periods/rate' };
    try {
      lib.limiter.touch(rates, userId, options);
    } catch (error) {
      return error;
    }
    return null;
  },

  open(client) {
    const self = domain.periods;
    const chain = self.chain();
    if (chain === null) return fail('periods/disabled');
    const principal = domain.auth.principal(client);
    if (principal === null) return fail('auth/required');
    const limited = self.limit(principal.userId);
    if (limited) return limited;
    return { chain, principal };
  },

  administering(client) {
    const open = domain.periods.open(client);
    if (isFailure(open)) return open;
    const isAdmin = open.principal.administrator === true;
    return isAdmin ? open : fail('periods/forbidden');
  },

  // Reading

  state(client) {
    const open = domain.periods.open(client);
    if (isFailure(open)) return open;
    const { node, held, period, closed } = open.chain.state();
    return { node, held, period, closed };
  },

  // The records from `to`, by default the newest, down to `from`, each
  // named by a link of the one before; without `from` the newest alone
  async path(client, args) {
    try {
      const { from, to } = args ?? {};
      const isFrom = from === undefined || isSeq(from);
      const isTo = to === undefined || (isSeq(to) && to >= (from ?? 1));
      if (!isFrom || !isTo) return fail('periods/invalid');
      const open = domain.periods.open(client);
      if (isFailure(open)) return open;
      const { chain } = open;
      if (from === undefined) {
        const head = await chain.head();
        return { records: head === null ? [] : [head] };
      }
      const top = to ?? (await chain.head())?.seq;
      if (!top || top < from) return fail('periods/unknown');
      const path = npm.globalstorage.entryPath(top, from);
      const last = path[config.periods.page - 1] ?? from;
      return { records: await chain.path(last, top) };
    } catch (error) {
      return domain.periods.failure(error, {});
    }
  },

  // What the administrator signed for readers to go on after a node went
  // back
  async restarts(client) {
    try {
      const open = domain.periods.open(client);
      if (isFailure(open)) return open;
      return { restarts: await open.chain.restarts() };
    } catch (error) {
      return domain.periods.failure(error, {});
    }
  },

  // A reader shows a record of this node that it kept: one the node did
  // not make stops the closes until the administrator restarts them
  async notice(client, args) {
    try {
      const open = domain.periods.open(client);
      if (isFailure(open)) return open;
      return await open.chain.notice(args?.record);
    } catch (error) {
      return domain.periods.failure(error, {});
    }
  },

  // Only for an account that may read the chat
  async prove(client, args) {
    try {
      const { seq } = args ?? {};
      if (!isSeq(seq)) return fail('periods/invalid');
      const chat = domain.chats.chatOf(args.chat);
      if (chat === null) return fail('periods/invalid');
      const open = domain.periods.open(client);
      if (isFailure(open)) return open;
      const found = await domain.chats.access(client, chat, 'read');
      if (isFailure(found)) return found;
      const log = domain.chats.logOf(chat.scope);
      const proof = await log.prove(seq).catch((error) => {
        if (WAITING.includes(error?.code)) return null;
        throw error;
      });
      return proof === null ? fail('periods/open') : { proof };
    } catch (error) {
      const { chat, seq } = args ?? {};
      const scope = domain.chats.chatOf(chat)?.scope ?? '';
      const entry = { entity: 'chat-entry', scope, seq };
      return domain.periods.failure(error, entry);
    }
  },

  // Every version of the signing key, oldest first, each with the first
  // record it signs; a record names the version that signed it
  async key(client) {
    try {
      const open = domain.periods.open(client);
      if (isFailure(open)) return open;
      const history = await open.chain.keyHistory();
      return history ?? { node: open.chain.state().node, versions: [] };
    } catch (error) {
      return domain.periods.failure(error, {});
    }
  },

  // Events

  subscribe(client) {
    const open = domain.periods.open(client);
    if (isFailure(open)) return open;
    domain.periods.listeners.add(client);
    domain.auth.watch(client);
    return true;
  },

  release(client) {
    domain.periods.listeners.delete(client);
  },

  // One event for each pass, to connections that asked and may still read
  announce(records) {
    const self = domain.periods;
    const data = Object.freeze({ records: Object.freeze([...records]) });
    for (const client of self.listeners) {
      const principal = domain.auth.principal(client);
      const may = principal !== null && domain.admission.reads(principal);
      if (!may || !emit(client, 'periods/closed', data)) self.release(client);
    }
  },

  held(state) {
    domain.periods.toAdmins('periods/clock', Object.freeze({ ...state }));
  },

  // A reader kept a record of this node that it no longer gives: closes
  // stop until an administrator restarts it, also after a restart
  async rollback(record) {
    console.error('Period record of this node it did not make:', record);
    domain.periods.toAdmins('periods/rollback', Object.freeze({ record }));
    await domain.periods.keepStopped(record).catch((error) => {
      console.error(error);
    });
  },

  async stoppedBy() {
    const { products } = db.globalstorage;
    const options = { entity: CHECK, scope: SCOPE };
    return (await products.read(STOPPED, options))?.data.record ?? null;
  },

  async keepStopped(record) {
    const { products } = db.globalstorage;
    await products.set(CHECK, SCOPE, STOPPED, { record }, LOCAL);
  },

  toAdmins(name, data) {
    for (const client of domain.periods.listeners) {
      const principal = domain.auth.principal(client);
      if (principal?.administrator === true) emit(client, name, data);
    }
  },

  // Administrators

  // The clock, and whether closes stopped after the node went back
  async clock(client) {
    try {
      const open = domain.periods.administering(client);
      if (isFailure(open)) return open;
      const record = await domain.periods.stoppedBy();
      const stopped = record !== null;
      const stoppedEnd = record?.end ?? 0;
      return { ...open.chain.state(), stopped, stoppedEnd };
    } catch (error) {
      return lib.shared.recover(error, 'periods/invalid');
    }
  },

  // The administrator's device names its time; every confirmation is kept
  // in the node's own list
  async confirm(client, args) {
    try {
      const { time } = args ?? {};
      if (!isTime(time)) return fail('periods/invalid');
      const open = domain.periods.administering(client);
      if (isFailure(open)) return open;
      const at = Date.now();
      if (Math.abs(time - at) > CLOCK_MS) return fail('periods/clock');
      const { chain, principal } = open;
      const { userId, deviceId } = principal;
      const from = chain.state().trusted;
      const content = { userId, deviceId, at, from, to: at };
      const operation = node.crypto.randomBytes(16).toString('base64url');
      await domain.periods.confirmationsLog().append([{ operation, content }]);
      return await chain.confirm({ time });
    } catch (error) {
      return domain.periods.refused(error);
    }
  },

  // The administrator's signature of a version of the node's key, made on
  // the device that holds the administrator's key
  async endorse(client, args) {
    try {
      const { version, signature } = args ?? {};
      const isSigned = typeof signature === 'string' && signature.length > 0;
      if (!isSeq(version) || !isSigned) return fail('periods/invalid');
      const open = domain.periods.administering(client);
      if (isFailure(open)) return open;
      const isAdmin = domain.periods.admins.size > 0;
      if (!isAdmin) return fail('periods/admin');
      await open.chain.endorse(version, signature);
      return true;
    } catch (error) {
      return domain.periods.refused(error);
    }
  },

  // The administrator's restart, signed on the device that holds the
  // administrator's key, at a record of the node: closes go on
  async restart(client, args) {
    try {
      const open = domain.periods.administering(client);
      if (isFailure(open)) return open;
      const isAdmin = domain.periods.admins.size > 0;
      if (!isAdmin) return fail('periods/admin');
      await open.chain.restart(args?.restart);
      await domain.periods.keepStopped(null);
      return true;
    } catch (error) {
      return domain.periods.refused(error);
    }
  },

  refused(error) {
    const code = REFUSALS.get(error?.code);
    if (code !== undefined) return fail(code);
    return lib.shared.recover(error, 'periods/invalid');
  },

  confirmationsLog() {
    return db.globalstorage.storage.entryLog(CONFIRMATIONS, SCOPE);
  },

  async confirmations(client, args) {
    try {
      const { before } = args ?? {};
      const isBefore = before === undefined || isSeq(before);
      if (!isBefore) return fail('periods/invalid');
      const open = domain.periods.administering(client);
      if (isFailure(open)) return open;
      const log = domain.periods.confirmationsLog();
      const limit = config.periods.page;
      const page = await log.read({ before, limit });
      const items = page.entries.map((entry) => entry.content).reverse();
      const first = page.entries[0]?.seq ?? 0;
      return { items, next: first > 1 ? first : 0 };
    } catch (error) {
      return lib.shared.recover(error, 'periods/invalid');
    }
  },

  async check(client) {
    try {
      const open = domain.periods.administering(client);
      if (isFailure(open)) return open;
      const { current, last } = await domain.periods.checkOf();
      const damage = await domain.periods.damageOf();
      return { current, last, damage };
    } catch (error) {
      return lib.shared.recover(error, 'periods/invalid');
    }
  },

  // The check of the whole node: steps with a pause between them, the
  // cursor kept, so a restart goes on where it stopped

  // The keys of the present admin devices of the node's administrators,
  // from their account lists: a replaced or removed device leaves at once
  async loadAdmins() {
    for (const userId of config.admission.administrators) {
      domain.periods.adminChanged(await domain.accounts.recordOf(userId));
    }
  },

  adminChanged(record) {
    const { admins } = domain.periods;
    if (record === null) return;
    if (!config.admission.administrators.includes(record.userId)) return;
    const isAdmin = (device) =>
      device.deviceId === record.admin && device.removed === 0;
    const device = record.devices.find(isAdmin);
    if (device === undefined) admins.delete(record.userId);
    else admins.set(record.userId, device.sign);
  },

  adminKeys() {
    const keys = [...domain.periods.admins.values()];
    return keys.map((ed25519) => ({ ed25519 }));
  },

  begin() {
    domain.periods.stopped = false;
    domain.periods.aborter = new AbortController();
    domain.periods.schedule(config.periods.pause);
  },

  end() {
    domain.periods.stopped = true;
    domain.periods.aborter?.abort();
    clearTimeout(domain.periods.timer);
    domain.periods.timer = null;
  },

  schedule(delay) {
    const self = domain.periods;
    clearTimeout(self.timer);
    self.timer = setTimeout(() => self.tick(), delay);
    self.timer.unref?.();
  },

  async tick() {
    const self = domain.periods;
    let delay = config.periods.retry;
    try {
      delay = await self.advance();
    } catch (error) {
      console.error(error);
    }
    if (!self.stopped) self.schedule(delay);
  },

  async checkOf() {
    const { products } = db.globalstorage;
    const options = { entity: CHECK, scope: SCOPE };
    const data = (await products.read(SCOPE, options))?.data;
    return data ?? { cursor: null, current: null, last: null };
  },

  // One step; the delay before the next
  async advance() {
    const self = domain.periods;
    const chain = self.chain();
    if (chain === null) return config.periods.every;
    const record = await self.checkOf();
    if (record.current === null) {
      const since = Date.now() - (record.last?.started ?? 0);
      if (since < config.periods.every) return config.periods.every - since;
      self.newRun(record);
    }
    const step = await self.step(chain, record).catch(async (error) => {
      if (self.stopped) return null;
      console.error(error);
      record.current.error = String(error?.message ?? error);
      await self.save(record);
      return null;
    });
    if (step === null) return config.periods.retry;
    const run = record.current;
    self.collect(run, step);
    record.cursor = step.cursor;
    if (step.cursor === null) {
      run.finished = Date.now();
      run.valid = step.valid;
      record.last = run;
      record.current = null;
    }
    await self.save(record);
    return config.periods.pause;
  },

  newRun(record) {
    record.current = blankRun(Date.now());
    record.cursor = null;
  },

  // About `periods.lists` lists from the cursor; a check the storage no
  // longer knows starts again
  async step(chain, record) {
    const self = domain.periods;
    const limit = config.periods.lists;
    const signal = self.aborter?.signal;
    const { cursor } = record;
    try {
      return await chain.verify({ limit, cursor, signal });
    } catch (error) {
      if (cursor === null || error?.code !== 'ENOTFOUND') throw error;
      self.newRun(record);
      return await chain.verify({ limit, cursor: null, signal });
    }
  },

  // Count and the first problems are of the whole check so far
  collect(run, step) {
    const logged = run.problems.length;
    run.steps++;
    run.count = step.count;
    run.problems = step.problems;
    run.error = '';
    for (const problem of step.problems.slice(logged)) {
      console.error('Period check:', problem);
    }
  },

  // Damage has a code of its own; the cause goes to the log and, once for
  // each place, to the administrators beside the problems of the check
  async failure(error, place) {
    if (error?.code !== 'ECORRUPT') {
      return lib.shared.recover(error, 'periods/invalid');
    }
    console.error(error);
    const problem = { ...BLANK_PROBLEM, ...place, reason: error.message };
    await domain.periods.report(problem).catch((cause) => {
      console.error(cause);
    });
    return fail('periods/damaged');
  },

  async damageOf() {
    const { products } = db.globalstorage;
    const options = { entity: CHECK, scope: SCOPE };
    const data = (await products.read(DAMAGE, options))?.data;
    return data?.items ?? [];
  },

  async report(problem) {
    const items = await domain.periods.damageOf();
    const same = (item) =>
      item.id === problem.id &&
      item.period === problem.period &&
      item.entity === problem.entity &&
      item.scope === problem.scope &&
      item.seq === problem.seq &&
      item.reason === problem.reason;
    if (items.some(same)) return;
    const found = { ...problem, at: Date.now() };
    const kept = [found, ...items].slice(0, DAMAGE_KEPT);
    const { products } = db.globalstorage;
    await products.set(CHECK, SCOPE, DAMAGE, { items: kept }, LOCAL);
  },

  async save(record) {
    const { products } = db.globalstorage;
    await products.set(CHECK, SCOPE, SCOPE, record, LOCAL);
  },
});
