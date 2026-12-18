const INVITES = 'local:node-invitations';
const INVITE = 'account-founding';
const ENTITY = 'conversation-evidence';
const SCOPE = 'local:node-conversations';
const recordId = (conversation) => {
  const digest = node.crypto.hash('sha256', conversation);
  return `${ENTITY}-${digest}`;
};
const MODULES = [
  ['ids', 'ids.js'],
  ['canonical', 'canonical.js'],
  ['record', 'conversation-record.js'],
];

const { fail } = lib.shared;

const isFailure = (value) => value instanceof DomainError;

const invalid = () => fail('conversation/invalid');
const unavailable = () => fail('guest/unavailable');
const duplicate = () => ({ status: 'duplicate' });
const digestOf = (text) => node.crypto.hash('sha256', text);
const nextTime = (now = Date.now()) =>
  Math.max(now, domain.conversation.clock + 1);

const hasPolicy = (entry, kind) =>
  Object.values(entry?.policies ?? {}).some((item) => item.kind === kind);

const LOCAL = { sync: 'local' };

({
  errors: {
    'guest/unavailable': 'Guest access is unavailable',
    'entry/prior': 'Policy has changed',
    'auth/required': 'Authentication is required',
    'auth/denied': 'Permission denied',
    'auth/revoked': 'Device is revoked',
    'conversation/invalid': 'Conversation record is not valid',
    'conversation/forbidden': 'Record is not from this device',
    'conversation/unknown': 'Conversation is unknown',
    'conversation/exists': 'Conversation already exists',
    'conversation/quota': 'Too many open requests',
    'protected/invalid': 'Invalid request',
    'protected/rate': 'Too many requests',
  },

  modules: null,
  identity: null,
  invitations: new Map(),
  expiry: null,
  table: new Map(),
  byUser: new Map(),
  states: new WeakMap(),
  loading: null,
  tail: Promise.resolve(),
  recheck: null,
  clock: 0,

  lib() {
    domain.conversation.modules ??= Object.fromEntries(
      MODULES.map(([name, file]) => [name, lib.shared.load(file)]),
    );
    return domain.conversation.modules;
  },

  reset() {
    const self = domain.conversation;
    clearTimeout(self.expiry);
    self.expiry = null;
    self.invitations.clear();
    domain.accounts.foreign.clear();
    self.table.clear();
    self.byUser.clear();
    self.loading = null;
    self.clock = 0;
  },

  load() {
    const self = domain.conversation;
    self.loading ??= self.read().catch((error) => {
      self.reset();
      throw error;
    });
    return self.loading;
  },

  entryOf(data) {
    const { conversation, request, local, accept, created, foreign, policies } =
      data;
    const { record } = domain.conversation.lib();
    const ask = record.readRecord(request, 'request');
    const { userId: from, peer: to } = ask;
    if (
      conversation !== ask.conversation ||
      !Number.isSafeInteger(created) ||
      created <= 0 ||
      (foreign && ![from, to].includes(foreign))
    ) {
      throw invalid();
    }
    const digest = digestOf(request);
    const signers = [ask];
    for (const text of [local, accept]) {
      if (!text) continue;
      const body = record.readRecord(text, 'accept');
      const userId = text === local ? from : to;
      signers.push(body);
      if (
        body.conversation !== conversation ||
        body.request !== digest ||
        body.userId !== userId
      ) {
        throw invalid();
      }
    }
    for (const [id, item] of Object.entries(policies ?? {})) {
      const body = record.readRecord(item.text, 'policy');
      if (
        body.userId !== id ||
        body.conversation !== conversation ||
        body.request !== digest ||
        body.kind !== item.kind ||
        body.prior + 1 !== item.revision
      ) {
        throw invalid();
      }
    }
    const blocked = hasPolicy(data, 'block');
    const removed = hasPolicy(data, 'remove');
    return {
      accept: null,
      ...data,
      from,
      to,
      digest,
      ask,
      data,
      previous: data.previous
        ? domain.conversation.entryOf(data.previous)
        : null,
      signers,
      blocked,
      removed,
    };
  },

  async read() {
    const self = domain.conversation;
    const { products } = db.globalstorage;
    const { fingerprint, replica } = await domain.auth.identity();
    self.identity = { fingerprint, replica };
    for await (const { id, data } of products.scan(INVITE, INVITES)) {
      self.invitations.set(id, data);
      self.clock = Math.max(self.clock, data.created);
    }
    for await (const { id, data } of products.scan(ENTITY, SCOPE)) {
      if (id !== recordId(data.conversation)) throw invalid();
      self.index(self.entryOf(data));
      if (data.claim && self.invitations.has(data.claim)) {
        await self.discard(data.claim);
      }
    }
    await domain.accounts.loadForeign();
    await self.expire();
  },

  index(entry) {
    const self = domain.conversation;
    const { conversation, from, to, created, foreign } = entry;
    self.remove(conversation);
    self.table.set(conversation, entry);
    for (const userId of [from, to]) {
      if (userId === foreign) continue;
      const policy = entry.policies?.[userId];
      self.clock = Math.max(self.clock, created, policy?.created ?? 0);
      const set = self.byUser.get(userId) ?? new Set();
      set.add(conversation);
      self.byUser.set(userId, set);
    }
    return entry;
  },

  remove(conversation) {
    const self = domain.conversation;
    const entry = self.table.get(conversation);
    if (entry === undefined) return;
    self.table.delete(conversation);
    for (const userId of [entry.from, entry.to]) {
      const conversations = self.byUser.get(userId);
      conversations?.delete(conversation);
      if (conversations?.size === 0) self.byUser.delete(userId);
    }
  },

  serial(task) {
    const self = domain.conversation;
    const next = self.tail.then(task, task);
    self.tail = next.catch(() => {});
    return next;
  },

  async commit(lease, write) {
    const self = domain.conversation;
    const controller = new AbortController();
    const signal = AbortSignal.any([lease.signal, controller.signal]);
    self.recheck = () => {
      try {
        lease.check();
      } catch {
        controller.abort();
      }
    };
    try {
      lease.check();
      return await write(signal);
    } finally {
      self.recheck = null;
    }
  },

  async update(conversation, entry, lease) {
    const scope = SCOPE;
    const entity = ENTITY;
    const id = recordId(conversation);
    lease.check();
    const { products, storage, productId } = db.globalstorage;
    const target = productId(entity, scope, id);
    const { signal } = lease;
    const session = await storage.edit(target, { entity, scope, signal });
    const options = { signal, sync: 'local', edit: session.session };
    try {
      lease.check();
      if (entry === null) {
        await storage.delete(target, options);
        domain.conversation.remove(conversation);
      } else {
        if (entry.conversation !== conversation) throw invalid();
        await domain.conversation.commit(lease, (signal) =>
          products.set(entity, scope, id, entry.data, { ...options, signal }),
        );
        domain.conversation.index(entry);
      }
      domain.guests.revalidate();
    } catch (error) {
      if (isFailure(error)) throw error;
      throw invalid();
    } finally {
      await session.release().catch(() => {});
    }
  },

  async own(client, task) {
    try {
      const { auth, conversation: self } = domain;
      const principal = await auth.require(client);
      if (isFailure(principal)) return principal;
      self.touch(client, 1);
      const { userId, sessionId } = principal;
      const signal = auth.permissionSignal(client, sessionId);
      const check = () => {
        if (
          signal.aborted ||
          !auth.isSignedIn(client, principal) ||
          !domain.admission.serves(principal)
        ) {
          throw fail('auth/required');
        }
      };
      await self.load();
      return await self.serial(async () => {
        check();
        return task({ principal, userId, signal, check });
      });
    } catch (error) {
      return isFailure(error) ? error : invalid();
    }
  },

  async invite(client, args) {
    const self = domain.conversation;
    return self.own(client, async ({ userId, check, signal }) => {
      const { hash } = args ?? {};
      if (!self.isHash(hash)) throw invalid();
      await self.expire();
      check();
      const known = self.invitations.get(hash);
      if (known?.userId === userId) return { expires: known.expires };
      if (known) throw invalid();
      let count = 0;
      for (const item of self.invitations.values()) {
        if (item.userId === userId) count++;
      }
      if (count >= config.protected.invitations) {
        throw fail('conversation/quota');
      }
      const now = Date.now();
      const created = nextTime(now);
      const expires = now + config.protected.lifetime;
      const data = { userId, created, expires };
      const { products } = db.globalstorage;
      await products.set(INVITE, INVITES, hash, data, { ...LOCAL, signal });
      self.clock = created;
      self.invitations.set(hash, data);
      self.schedule();
      return { expires };
    });
  },

  async withdraw(client, args) {
    const self = domain.conversation;
    return self.own(client, async ({ userId, signal }) => {
      const { hash } = args ?? {};
      if (self.invitations.get(hash)?.userId !== userId) {
        throw fail('conversation/unknown');
      }
      await self.discard(hash, signal);
      await domain.accounts.forgetUnused();
      return true;
    });
  },

  isHash(value) {
    return (
      typeof value === 'string' &&
      value.length === 43 &&
      domain.conversation.lib().canonical.isB64u(value, 32)
    );
  },

  invitation(token, peer, entry) {
    const self = domain.conversation;
    if (!self.isHash(token)) throw unavailable();
    const bytes = Buffer.from(token, 'base64url');
    const hash = node.crypto.hash('sha256', bytes, 'base64url');
    const item = self.invitations.get(hash);
    if (item?.userId !== peer || item.spent || item.expires <= Date.now()) {
      throw unavailable();
    }
    const pair = entry?.previous ?? entry;
    const policy = pair?.policies?.[peer];
    if (
      policy?.kind === 'remove' &&
      item.created <= (policy.created ?? pair.created)
    ) {
      throw unavailable();
    }
    return hash;
  },

  // An invitation holds the foreign list of the last account that brought
  // evidence with it, until a request is introduced with it
  async hold(hash, userId, signal) {
    const self = domain.conversation;
    const item = self.invitations.get(hash);
    const data = { ...item, holder: userId };
    const { products } = db.globalstorage;
    await products.set(INVITE, INVITES, hash, data, { ...LOCAL, signal });
    self.invitations.set(hash, data);
    return item.holder ?? null;
  },

  async discard(hash, signal) {
    const { storage, productId } = db.globalstorage;
    const key = productId(INVITE, INVITES, hash);
    await storage.evict(key, { entity: INVITE, scope: INVITES, signal });
    domain.conversation.invitations.delete(hash);
  },

  schedule() {
    const self = domain.conversation;
    clearTimeout(self.expiry);
    let next = Infinity;
    for (const { expires } of self.invitations.values()) {
      next = Math.min(next, expires);
    }
    if (!Number.isFinite(next)) return;
    self.expiry = setTimeout(
      () => {
        self.serial(self.expire).catch((error) => console.error(error));
      },
      Math.max(1, next - Date.now()),
    );
    self.expiry.unref?.();
  },

  async expire() {
    const self = domain.conversation;
    for (const [hash, item] of self.invitations) {
      if (item.spent || item.expires <= Date.now()) await self.discard(hash);
    }
    self.schedule();
    await domain.accounts.forgetUnused();
  },

  touch(client, count) {
    const { window, rate } = config.protected;
    lib.limiter.touch(domain.conversation.states, client, {
      now: Date.now(),
      window,
      rate,
      count,
      code: 'protected/rate',
    });
  },

  established(conversation) {
    const entry = domain.conversation.table.get(conversation);
    return Boolean(entry?.accept || entry?.previous?.accept);
  },

  current(conversation) {
    const entry = domain.conversation.table.get(conversation);
    if (entry?.blocked || entry?.removed) return entry;
    return entry?.previous ?? entry;
  },

  served({ from, to, foreign }) {
    const { serves } = domain.admission;
    return (
      serves({ userId: from }) === (from !== foreign) &&
      serves({ userId: to }) === (to !== foreign)
    );
  },

  active(conversation) {
    const entry = domain.conversation.current(conversation);
    if (!entry?.accept || entry.blocked || entry.removed) return false;
    if (!domain.conversation.served(entry)) return false;
    if (!entry.foreign) return true;
    const list = domain.accounts.foreign.get(entry.foreign);
    return !!list && !list.fork;
  },

  involves(conversation, userId) {
    return domain.conversation.byUser.get(userId)?.has(conversation) ?? false;
  },

  shares(userId, other) {
    const { byUser } = domain.conversation;
    for (const conversation of byUser.get(userId) ?? []) {
      const entry = domain.conversation.current(conversation);
      if (entry.blocked || entry.removed) continue;
      if (entry.from === other || (entry.to === other && entry.accept)) {
        return true;
      }
    }
    return false;
  },

  peersOf(userId) {
    const { byUser } = domain.conversation;
    const found = new Set();
    for (const conversation of byUser.get(userId) ?? []) {
      const entry = domain.conversation.current(conversation);
      if (entry.blocked || entry.removed) continue;
      found.add(entry.from === userId ? entry.to : entry.from);
    }
    return found;
  },

  here(home) {
    const { replica, fingerprint } = domain.conversation.identity;
    return home.replica === replica && home.fingerprint === fingerprint;
  },

  async checkHome(home, principal) {
    const { originAudience } = domain.auth.library().auth;
    const audience = await originAudience(home.endpoint);
    if (!domain.conversation.here(home) || audience !== principal.audience) {
      throw invalid();
    }
  },

  async signer(text, kind, lease) {
    const self = domain.conversation;
    const body = self.lib().record.readRecord(text, kind);
    const { principal } = lease;
    if (
      body.userId !== principal.userId ||
      body.deviceId !== principal.deviceId
    ) {
      throw fail('conversation/forbidden');
    }
    if (body.home) await self.checkHome(body.home, principal);
    lease.check();
    return body;
  },

  async verify(text, kind, foreign, options = {}) {
    const { record } = domain.conversation.lib();
    const lookup = (id, seq) => domain.accounts.at(id, seq, id === foreign);
    return record.verifyRecord({ text, kind, lookup, ...options });
  },

  async verifyPair(entry, accept, allowRemoved = false) {
    const { verify } = domain.conversation;
    const { foreign, local } = entry;
    const options = { allowRemoved };
    const request = await verify(entry.request, 'request', foreign, options);
    const pair = { request, allowRemoved };
    if (local) await verify(local, 'accept', foreign, { ...pair, local: true });
    await verify(accept, 'accept', foreign, pair);
  },

  async join(conversation, users, lease) {
    const { products } = db.globalstorage;
    const scope = `direct:${conversation}`;
    for (const userId of users) {
      const account = `${userId} ${scope}`;
      const data = { userId, role: 'member', at: 0, since: 0, account };
      lease.check();
      await products.set('chat-member', scope, userId, data, {
        ...LOCAL,
        signal: lease.signal,
      });
    }
  },

  pending(userId, role) {
    let count = 0;
    for (const entry of domain.conversation.table.values()) {
      if (!entry.accept && !entry.removed && entry[role] === userId) count++;
    }
    return count;
  },

  isFull(from, to) {
    const { requests } = config.protected;
    const sent = domain.conversation.pending(from, 'from');
    const waiting = domain.conversation.pending(to, 'to');
    return sent >= requests || waiting >= requests;
  },

  announce(users, conversation, kind) {
    const { notify } = domain.conversation;
    const data = { conversation, kind };
    for (const userId of users) notify(userId, 'protected/conversation', data);
  },

  notify(userId, name, data) {
    const { sessions } = domain.auth;
    const members = sessions.get(userId);
    if (members === undefined) return;
    for (const client of [...members]) {
      const principal = domain.auth.principal(client);
      if (!domain.admission.permits(principal, 'read')) continue;
      try {
        client.emit(name, data);
      } catch {
        members.delete(client);
      }
    }
  },

  async save(data, lease, kind) {
    const self = domain.conversation;
    const { conversation, foreign, claim } = data;
    const entry = self.entryOf(data);
    const { from, to } = entry;
    const users = [from, to].filter((id) => id !== foreign);
    const check = () => {
      lease.check();
      if (kind !== 'accept' && kind !== 'request') return;
      if (!self.served(entry)) throw invalid();
      for (const { userId, deviceId } of entry.signers) {
        const remote = userId === foreign;
        const record = remote
          ? domain.guests.lookup(userId)
          : domain.accounts.records.get(userId);
        if (
          !record ||
          !domain.accounts.library().isFullAt(record, deviceId, Infinity)
        ) {
          throw invalid();
        }
      }
      if (kind === 'request' && claim) {
        const invitation = self.invitations.get(claim);
        if (
          !invitation ||
          invitation.spent ||
          invitation.expires <= Date.now()
        ) {
          throw unavailable();
        }
      }
    };
    const checked = { check, signal: lease.signal };
    if (kind === 'accept') await self.join(conversation, users, checked);
    await self.update(conversation, entry, checked);
    if (kind === 'request' && claim) {
      self.invitations.get(claim).spent = true;
      await self.discard(claim);
      await domain.accounts.forgetUnused();
    }
    lease.check();
    self.announce(users, conversation, kind);
    return { status: 'stored' };
  },

  async checkInvitation(entry, ask, hash) {
    const { sameHome, invitationNonce } = domain.conversation.lib().record;
    if ((entry && !entry.accept) || !domain.conversation.isHash(hash)) {
      throw fail('conversation/exists');
    }
    const nonce = await invitationNonce(hash);
    if (ask.nonce !== nonce) throw fail('conversation/exists');
    if (!entry || entry.removed) return;
    const mine = ask.userId === entry.from;
    const { home, peerHome } = entry.ask;
    if (
      !sameHome(ask.home, mine ? home : peerHome) ||
      !sameHome(ask.peerHome, mine ? peerHome : home)
    ) {
      throw fail('conversation/exists');
    }
  },

  async request(client, args) {
    const self = domain.conversation;
    return self.own(client, async (lease) => {
      const { text, local, token } = args ?? {};
      const ask = await self.signer(text, 'request', lease);
      const { conversation, peer, home, peerHome } = ask;
      const here = self.lib().record.sameHome(home, peerHome);
      if (here && local !== undefined) throw invalid();
      if (
        !here &&
        (self.here(peerHome) ||
          home.endpoint === peerHome.endpoint ||
          domain.admission.serves({ userId: peer }) ||
          !local)
      ) {
        throw invalid();
      }
      const known = self.table.get(conversation);
      if (known?.blocked) throw unavailable();
      if (known?.request === text && known.local === local) {
        if (known.removed) throw fail('conversation/exists');
        return duplicate();
      }
      let claim;
      if (here) {
        if (!domain.admission.serves({ userId: peer })) throw invalid();
        if (known && (!known.removed || !token)) {
          throw fail('conversation/exists');
        }
        if (token !== undefined) claim = self.invitation(token, peer, known);
      }
      if (known || claim) {
        await self.checkInvitation(known, ask, here ? claim : args.hash);
      }
      const seen = await self.verify(text, 'request');
      if (local !== undefined) {
        const answer = await self.verify(local, 'accept', null, {
          request: seen,
          local: true,
        });
        if (answer.deviceId !== lease.principal.deviceId) {
          throw fail('conversation/forbidden');
        }
      }
      return self.storeRequest(seen, lease, here ? null : peer, local, claim);
    });
  },

  async storeRequest(seen, lease, foreign, local, claim) {
    const self = domain.conversation;
    const { conversation, userId, peer, text } = seen;
    if (self.isFull(userId, peer)) throw fail('conversation/quota');
    const fields = { conversation, request: text, created: nextTime() };
    const previous = self.current(conversation);
    if (previous?.accept) fields.previous = previous.data;
    if (foreign) fields.foreign = foreign;
    if (local) fields.local = local;
    if (claim) fields.claim = claim;
    return self.save(fields, lease, 'request');
  },

  async introduce(client, args) {
    const { conversation: self, guests } = domain;
    return guests.receive(client, async (origin, signal) => {
      const { text, token } = args ?? {};
      if (typeof text !== 'string' || Buffer.byteLength(text) > 2048) {
        throw unavailable();
      }
      const { kind, conversation, userId, peer } = JSON.parse(text);
      const entry = self.table.get(conversation);
      if (kind !== 'request' && kind !== 'accept') throw unavailable();
      const check = () => guests.pending(client, peer);
      check();
      if (entry?.blocked) throw unavailable();
      if (kind === 'accept') {
        if (
          entry?.foreign !== userId ||
          entry.to !== userId ||
          !entry.local ||
          entry.ask.home.endpoint !== origin ||
          entry.removed
        ) {
          throw unavailable();
        }
        await self.storeAccept(entry, text, { check, signal });
        return true;
      }
      if (
        entry?.request === text &&
        entry.foreign === userId &&
        entry.ask.peerHome.endpoint === origin &&
        !entry.removed
      ) {
        return true;
      }
      const claim = self.invitation(token, peer, entry);
      const { readRecord, sameHome } = self.lib().record;
      const body = readRecord(text, kind);
      if (entry && !entry.accept) {
        const crossed =
          entry.local &&
          !entry.policies &&
          entry.to === userId &&
          userId < peer &&
          sameHome(entry.ask.home, body.peerHome) &&
          sameHome(entry.ask.peerHome, body.home);
        if (!crossed) throw unavailable();
      }
      const previous = entry?.accept ? entry : entry?.previous;
      await self.checkInvitation(previous, body, claim);
      if (
        !self.here(body.peerHome) ||
        body.peerHome.endpoint !== origin ||
        body.home.endpoint === origin ||
        self.here(body.home) ||
        domain.admission.serves({ userId })
      ) {
        throw unavailable();
      }
      const seen = await self.verify(text, kind, userId);
      await self.storeRequest(seen, { check, signal }, userId, null, claim);
      return true;
    });
  },

  async accept(client, args) {
    const self = domain.conversation;
    return self.own(client, async (lease) => {
      const body = await self.signer(args?.text, 'accept', lease);
      const entry = self.table.get(body.conversation);
      if (entry?.to !== lease.userId || entry.foreign === lease.userId) {
        throw fail('conversation/unknown');
      }
      return self.storeAccept(entry, args.text, lease);
    });
  },

  async storeAccept(entry, text, lease) {
    const self = domain.conversation;
    if (entry.blocked || entry.removed) throw fail('conversation/exists');
    if (entry.accept === text) return duplicate();
    if (entry.accept) throw fail('conversation/exists');
    await self.verifyPair(entry, text);
    const data = { ...entry.data, accept: text };
    delete data.previous;
    return self.save(data, lease, 'accept');
  },

  async admit(client, args) {
    const self = domain.conversation;
    return self.own(client, async (lease) => {
      const { request, accept } = args ?? {};
      const { record } = self.lib();
      const body = record.readRecord(request, 'request');
      const { conversation, userId, peer, home, peerHome } = body;
      if (![userId, peer].includes(lease.userId)) {
        throw fail('conversation/forbidden');
      }
      await self.checkHome(home, lease.principal);
      lease.check();
      const known = self.table.get(conversation);
      if (known?.removed || known?.blocked) throw fail('conversation/exists');
      if (known?.request === request && known.accept === accept) {
        return duplicate();
      }
      if (
        !record.sameHome(home, peerHome) ||
        !domain.admission.serves({ userId }) ||
        !domain.admission.serves({ userId: peer })
      ) {
        throw invalid();
      }
      if (known && (known.request !== request || known.accept)) {
        throw fail('conversation/exists');
      }
      const created = known?.created ?? nextTime();
      const data = { ...known?.data, conversation, request, created };
      delete data.previous;
      await self.verifyPair(data, accept);
      return self.save({ ...data, accept }, lease, 'accept');
    });
  },

  async policy(client, args) {
    const self = domain.conversation;
    return self.own(client, async (lease) => {
      const { text } = args ?? {};
      const body = await self.signer(text, 'policy', lease);
      const { conversation, userId, prior, kind } = body;
      const pending = self.table.get(conversation);
      const entry =
        pending?.previous?.digest === body.request ? pending.previous : pending;
      if (!self.involves(conversation, userId)) {
        throw fail('conversation/unknown');
      }
      const request = { ...entry.ask, digest: entry.digest };
      await self.verify(text, 'policy', null, { request });
      const previous = entry.policies?.[userId];
      if (previous?.text === text) return { revision: previous.revision };
      if (prior !== (previous?.revision ?? 0)) throw fail('entry/prior');
      if (previous?.kind === 'remove') throw fail('conversation/exists');
      if (previous?.kind === 'block' && kind === 'remove') {
        throw fail('conversation/exists');
      }
      const revision = prior + 1;
      const item = { text, kind, revision };
      if (kind === 'remove') item.created = nextTime();
      const policies = { ...entry.policies, [userId]: item };
      await self.save({ ...entry.data, policies }, lease, kind);
      return { revision };
    });
  },

  async drop(client, args) {
    const self = domain.conversation;
    return self.own(client, async (lease) => {
      const { conversation, request } = args ?? {};
      const entry = self.table.get(conversation);
      if (!self.involves(conversation, lease.userId)) {
        throw fail('conversation/unknown');
      }
      if (
        entry.accept ||
        entry.blocked ||
        entry.removed ||
        (request !== undefined && request !== entry.digest)
      ) {
        throw fail('conversation/exists');
      }
      if (entry.claim && self.invitations.get(entry.claim)?.spent) {
        await self.discard(entry.claim);
      }
      await self.update(conversation, entry.previous, lease);
      await domain.accounts.forgetUnused();
      const users = [entry.from, entry.to].filter((id) => id !== entry.foreign);
      lease.check();
      self.announce(users, conversation, 'drop');
      return { status: 'dropped' };
    });
  },

  async list(client, args) {
    try {
      const self = domain.conversation;
      const found = await domain.auth.current(client);
      if (isFailure(found)) return found;
      self.touch(client, 1);
      await self.load();
      if (
        !domain.auth.isSignedIn(client, found.principal) ||
        !domain.admission.permits(found.principal, 'read')
      ) {
        return fail('auth/required');
      }
      const { userId } = found.principal;
      const { after = 0 } = args ?? {};
      if (!Number.isSafeInteger(after) || after < 0) {
        return fail('protected/invalid');
      }
      const mine = self.byUser.get(userId) ?? [];
      const created = (id) => self.table.get(id).created;
      const all = [...mine].sort(
        (left, right) => created(left) - created(right),
      );
      const page = all.slice(after, after + config.protected.conversationPage);
      const itemOf = (entry) => {
        const { conversation, request, accept, local, policies, created } =
          entry;
        const item = { conversation, request, accept, created };
        if (entry.previous) item.previous = itemOf(entry.previous);
        if (local) item.local = local;
        const change = policies?.[userId];
        if (change) {
          item.policy = change.text;
          item.revision = change.revision;
        }
        return item;
      };
      const items = page.map((id) => itemOf(self.table.get(id)));
      return { items, total: all.length };
    } catch (error) {
      return isFailure(error) ? error : fail('conversation/invalid');
    }
  },
});
